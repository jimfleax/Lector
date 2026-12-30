import type {
  BookListQuery,
  BookPreferences,
  BookRecord,
  Collection,
  CollectionMembership,
  CreateBookRequest,
  CreateCollectionRequest,
  ReadingProgress,
  UpdateBookPreferencesRequest,
  UpdateBookRequest,
  UpdateCollectionRequest,
  UpsertReadingProgressRequest,
} from "@lector/contracts";
import type { LibraryApiClient, PaginatedResult } from "../library/api.js";
import {
  type OfflineAdapter,
  type OfflineAdapterOptions,
  applyNullableField,
  createOfflineAdapter,
} from "./offline-adapter.js";

function resolveAdapter(adapterOrOptions: OfflineAdapter | OfflineAdapterOptions): OfflineAdapter {
  return "readWithFallback" in adapterOrOptions
    ? adapterOrOptions
    : createOfflineAdapter(adapterOrOptions);
}

function toSyncBookTheme(theme: BookPreferences["theme"]): "light" | "dark" | "system" | undefined {
  if (theme === undefined) return undefined;
  return theme === "sepia" ? "light" : theme;
}

function matchesBookQuery(book: BookRecord, query: Partial<BookListQuery>): boolean {
  if (query.status !== undefined && book.status !== query.status) return false;
  if (query.format !== undefined && book.format !== query.format) return false;
  const q = query.q?.trim().toLowerCase();
  if (q !== undefined && q !== "") {
    const title = book.title.toLowerCase();
    const authors = book.authors.join(" ").toLowerCase();
    if (!title.includes(q) && !authors.includes(q)) return false;
  }
  return true;
}

function toBookCacheEntries(items: readonly BookRecord[]) {
  return items.map((item) => ({
    publicId: item.publicId,
    payload: item,
    updatedAt: item.updatedAt,
    deletedAt: null,
  }));
}

function toCollectionCacheEntries(items: readonly Collection[]) {
  return items.map((item) => ({
    publicId: item.publicId,
    payload: item,
    updatedAt: item.updatedAt,
    deletedAt: null,
  }));
}

export function createOfflineLibraryApi(
  baseApi: LibraryApiClient,
  adapterOrOptions: OfflineAdapter | OfflineAdapterOptions,
): LibraryApiClient {
  const adapter = resolveAdapter(adapterOrOptions);

  return {
    listBooks: (query = {}): Promise<PaginatedResult<BookRecord>> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.listBooks(query),
        onOnlineResult: (page) => adapter.cacheEntities("book", toBookCacheEntries(page.items)),
        readLocal: async (store) => {
          const records = await store.listEntities<BookRecord>("book");
          const items = records
            .filter((rec) => rec.deletedAt == null)
            .map((rec) => rec.payload)
            .filter(
              (item): item is BookRecord =>
                item !== null &&
                typeof item === "object" &&
                typeof item.publicId === "string" &&
                matchesBookQuery(item, query),
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return { items: items.slice(0, query.limit ?? 50), nextCursor: null };
        },
      }),

    getBook: (bookId: string): Promise<BookRecord> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.getBook(bookId),
        onOnlineResult: (book) => adapter.cacheEntities("book", toBookCacheEntries([book])),
        readLocal: async (store) => {
          const rec = await store.getEntity<BookRecord>("book", bookId);
          if (!rec || rec.deletedAt != null) {
            throw new TypeError("This book isn't saved on this device for offline reading.");
          }
          return rec.payload;
        },
      }),

    createBook(input: CreateBookRequest): Promise<BookRecord> {
      const publicId = input.publicId ?? adapter.generateId();
      return adapter.writeWithQueue({
        entityType: "book",
        entityPublicId: publicId,
        operationType: "create",
        remoteCall: () => baseApi.createBook({ ...input, publicId }),
        onOnlineResult: (created) => adapter.cacheEntities("book", toBookCacheEntries([created])),
        buildLocal: ({ nowIso }) => {
          const payload: BookRecord = {
            publicId,
            title: input.title.trim(),
            authors: input.authors ?? [],
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.language !== undefined ? { language: input.language } : {}),
            format: input.format,
            ...(input.originalFileName !== undefined
              ? { originalFileName: input.originalFileName }
              : {}),
            ...(input.fileSizeBytes !== undefined ? { fileSizeBytes: input.fileSizeBytes } : {}),
            ...(input.contentFingerprint !== undefined
              ? { contentFingerprint: input.contentFingerprint }
              : {}),
            ...(input.cover !== undefined ? { cover: input.cover } : {}),
            sources: input.sources ?? [],
            status: input.status ?? "want_to_read",
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            deletedAt: null,
            opPayload: {
              title: payload.title,
              authors: payload.authors,
              format: payload.format,
              status: payload.status,
              contentFingerprint: payload.contentFingerprint,
            },
          };
        },
      });
    },

    updateBook(bookId: string, input: UpdateBookRequest): Promise<BookRecord> {
      return adapter.writeWithQueue({
        entityType: "book",
        entityPublicId: bookId,
        operationType: "update",
        remoteCall: () => baseApi.updateBook(bookId, input),
        onOnlineResult: (updated) => adapter.cacheEntities("book", toBookCacheEntries([updated])),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          const nextRevision = (existing?.revision ?? 0) + 1;
          const payload: BookRecord = {
            ...(prev ?? {
              publicId: bookId,
              title: input.title ?? "Untitled",
              authors: input.authors ?? [],
              format: "epub" as const,
              sources: [],
              status: "want_to_read" as const,
              createdAt: nowIso,
            }),
            ...(input.title !== undefined ? { title: input.title.trim() } : {}),
            ...(input.authors !== undefined ? { authors: input.authors } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            updatedAt: nowIso,
          };
          const mutable = payload as unknown as Record<string, unknown>;
          applyNullableField(mutable, "description", input.description);
          applyNullableField(mutable, "language", input.language);
          applyNullableField(mutable, "cover", input.cover);
          return {
            payload,
            updatedAt: nowIso,
            revision: nextRevision,
            deletedAt: null,
            opPayload: {
              title: input.title,
              authors: input.authors,
              description: input.description,
              language: input.language,
              status: input.status,
            },
          };
        },
      });
    },

    deleteBook(bookId: string): Promise<void> {
      return adapter.deleteWithQueue<void, BookRecord>({
        entityType: "book",
        entityPublicId: bookId,
        remoteCall: () => baseApi.deleteBook(bookId),
        buildLocal: ({ nowIso, existing }) => ({
          payload: { ...(existing?.payload ?? { publicId: bookId }), updatedAt: nowIso },
          updatedAt: nowIso,
          revision: (existing?.revision ?? 0) + 1,
          deletedAt: nowIso,
          result: undefined,
        }),
      });
    },

    getBookPreferences: (bookId: string): Promise<BookPreferences> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.getBookPreferences(bookId),
        onOnlineResult: (prefs) =>
          adapter.cacheEntities("book_preferences", [
            { publicId: bookId, payload: prefs, updatedAt: prefs.updatedAt },
          ]),
        readLocal: async (store) => {
          const rec = await store.getEntity<BookPreferences>("book_preferences", bookId);
          if (!rec) {
            throw new TypeError("Reading settings for this book aren't saved offline yet.");
          }
          return rec.payload;
        },
      }),

    updateBookPreferences(
      bookId: string,
      input: UpdateBookPreferencesRequest,
    ): Promise<BookPreferences> {
      return adapter.writeWithQueue({
        entityType: "book_preferences",
        entityPublicId: bookId,
        operationType: "update",
        remoteCall: () => baseApi.updateBookPreferences(bookId, input),
        onOnlineResult: (prefs) =>
          adapter.cacheEntities("book_preferences", [
            { publicId: bookId, payload: prefs, updatedAt: prefs.updatedAt },
          ]),
        buildLocal: async ({ nowIso, existing, store }) => {
          const bookRec = await store.getEntity<BookRecord>("book", bookId);
          const format = existing?.payload?.format ?? bookRec?.payload?.format ?? "epub";
          const payload: BookPreferences = {
            ...(existing?.payload ?? { bookId, format }),
            bookId,
            format,
            ...(input.layout !== undefined ? { layout: input.layout } : {}),
            ...(input.fontFamily !== undefined ? { fontFamily: input.fontFamily } : {}),
            ...(input.fontSize !== undefined ? { fontSize: input.fontSize } : {}),
            ...(input.lineHeight !== undefined ? { lineHeight: input.lineHeight } : {}),
            ...(input.margin !== undefined ? { margin: input.margin } : {}),
            ...(input.theme !== undefined ? { theme: input.theme } : {}),
            updatedAt: nowIso,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: (existing?.revision ?? 0) + 1,
            opPayload: {
              format: payload.format,
              epubLayout: payload.layout,
              fontFamily: payload.fontFamily,
              fontSize: payload.fontSize,
              lineHeight: payload.lineHeight,
              margins: payload.margin,
              theme: toSyncBookTheme(payload.theme),
            },
          };
        },
      });
    },

    getProgress: (bookId: string): Promise<ReadingProgress | null> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.getProgress(bookId),
        onOnlineResult: (progress) => {
          if (progress !== null) {
            return adapter.cacheEntities("reading_progress", [
              {
                publicId: bookId,
                payload: progress,
                updatedAt: progress.updatedAt,
                revision: progress.revision,
              },
            ]);
          }
          return undefined;
        },
        readLocal: async (store) => {
          const rec = await store.getEntity<ReadingProgress>("reading_progress", bookId);
          return rec?.payload ?? null;
        },
      }),

    upsertProgress(bookId: string, input: UpsertReadingProgressRequest): Promise<ReadingProgress> {
      return adapter.writeWithQueue({
        entityType: "reading_progress",
        entityPublicId: bookId,
        operationType: "update",
        remoteCall: () => baseApi.upsertProgress(bookId, input),
        onOnlineResult: (progress) =>
          adapter.cacheEntities("reading_progress", [
            {
              publicId: bookId,
              payload: progress,
              updatedAt: progress.updatedAt,
              revision: progress.revision,
            },
          ]),
        buildLocal: async ({ nowIso, existing, store }) => {
          const bookRec = await store.getEntity<BookRecord>("book", bookId);
          const format = existing?.payload?.format ?? bookRec?.payload?.format ?? "epub";
          const nextRevision = (existing?.payload?.revision ?? existing?.revision ?? 0) + 1;
          const payload: ReadingProgress = {
            bookId,
            format,
            progress: input.progress,
            ...(input.anchor !== undefined ? { anchor: input.anchor } : {}),
            lastReadAt: input.clientTimestamp || nowIso,
            updatedAt: nowIso,
            revision: nextRevision,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: nextRevision,
            opPayload: {
              progress: payload.progress,
              format: payload.format,
              location: payload.anchor,
            },
          };
        },
      });
    },

    listCollections: (query = {}): Promise<PaginatedResult<Collection>> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.listCollections(query),
        onOnlineResult: (page) =>
          adapter.cacheEntities("collection", toCollectionCacheEntries(page.items)),
        readLocal: async (store) => {
          const records = await store.listEntities<Collection>("collection");
          const items = records
            .filter((rec) => rec.deletedAt == null)
            .map((rec) => rec.payload)
            .filter(
              (item): item is Collection =>
                item !== null && typeof item === "object" && typeof item.publicId === "string",
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return { items: items.slice(0, query.limit ?? 50), nextCursor: null };
        },
      }),

    createCollection(input: CreateCollectionRequest): Promise<Collection> {
      const publicId = input.publicId ?? adapter.generateId();
      return adapter.writeWithQueue({
        entityType: "collection",
        entityPublicId: publicId,
        operationType: "create",
        remoteCall: () => baseApi.createCollection({ ...input, publicId }),
        onOnlineResult: (created) =>
          adapter.cacheEntities("collection", toCollectionCacheEntries([created])),
        buildLocal: ({ nowIso }) => {
          const payload: Collection = {
            publicId,
            name: input.name.trim(),
            ...(input.description !== undefined ? { description: input.description } : {}),
            bookCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            deletedAt: null,
            opPayload: { name: payload.name, description: payload.description },
          };
        },
      });
    },

    updateCollection(collectionId: string, input: UpdateCollectionRequest): Promise<Collection> {
      return adapter.writeWithQueue({
        entityType: "collection",
        entityPublicId: collectionId,
        operationType: "update",
        remoteCall: () => baseApi.updateCollection(collectionId, input),
        onOnlineResult: (updated) =>
          adapter.cacheEntities("collection", toCollectionCacheEntries([updated])),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          const payload: Collection = {
            ...(prev ?? { publicId: collectionId, name: input.name ?? "", createdAt: nowIso }),
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            updatedAt: nowIso,
          };
          applyNullableField(
            payload as unknown as Record<string, unknown>,
            "description",
            input.description,
          );
          return {
            payload,
            updatedAt: nowIso,
            revision: (existing?.revision ?? 0) + 1,
            deletedAt: null,
            opPayload: { name: input.name, description: input.description },
          };
        },
      });
    },

    deleteCollection(collectionId: string): Promise<void> {
      return adapter.deleteWithQueue<void, Collection>({
        entityType: "collection",
        entityPublicId: collectionId,
        remoteCall: () => baseApi.deleteCollection(collectionId),
        buildLocal: ({ nowIso, existing }) => ({
          payload: { ...(existing?.payload ?? { publicId: collectionId }), updatedAt: nowIso },
          updatedAt: nowIso,
          revision: (existing?.revision ?? 0) + 1,
          deletedAt: nowIso,
          result: undefined,
        }),
      });
    },

    addBookToCollection(collectionId: string, bookId: string): Promise<CollectionMembership> {
      const entityPublicId = `${collectionId}:${bookId}`;
      return adapter.writeWithQueue({
        entityType: "collection_membership",
        entityPublicId,
        operationType: "create",
        remoteCall: () => baseApi.addBookToCollection(collectionId, bookId),
        onOnlineResult: (membership) =>
          adapter.cacheEntities("collection_membership", [
            { publicId: entityPublicId, payload: membership, updatedAt: membership.addedAt },
          ]),
        buildLocal: ({ nowIso }) => {
          const payload: CollectionMembership = {
            collectionId,
            bookId,
            addedAt: nowIso,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            deletedAt: null,
            opPayload: { collectionId, bookId },
          };
        },
      });
    },

    removeBookFromCollection(collectionId: string, bookId: string): Promise<void> {
      const entityPublicId = `${collectionId}:${bookId}`;
      return adapter.deleteWithQueue<void, CollectionMembership>({
        entityType: "collection_membership",
        entityPublicId,
        remoteCall: () => baseApi.removeBookFromCollection(collectionId, bookId),
        buildLocal: ({ nowIso }) => ({
          payload: { collectionId, bookId, addedAt: nowIso },
          updatedAt: nowIso,
          revision: 1,
          deletedAt: nowIso,
          opPayload: { collectionId, bookId },
          result: undefined,
        }),
      });
    },
  };
}
