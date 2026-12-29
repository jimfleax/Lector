import type { BookPreferences, BookRecord, Collection, ReadingProgress } from "@lector/contracts";
import type { EnqueueOperationInput, OutboxRecord, StoredEntityRecord } from "@lector/platform-web";
import { describe, expect, it, vi } from "vitest";
import { LibraryApiError, type LibraryApiClient } from "../library/api.js";
import { type OfflineMutationStore, createOfflineAdapter } from "./offline-adapter.js";
import { createOfflineLibraryApi } from "./offline-library-api.js";

const BOOK_ID = "11111111-1111-4111-8111-111111111111";
const COL_ID = "22222222-2222-4222-8222-222222222222";
const ISO_NOW = "2026-12-29T10:00:00.000Z";

function createFakeStore(): OfflineMutationStore & {
  readonly entities: Map<string, StoredEntityRecord>;
  readonly outbox: OutboxRecord[];
} {
  const entities = new Map<string, StoredEntityRecord>();
  const outbox: OutboxRecord[] = [];
  let seq = 0;

  return {
    entities,
    outbox,
    async getEntity<TPayload = unknown>(entityType: string, entityPublicId: string) {
      return (
        (entities.get(`${entityType}:${entityPublicId}`) as StoredEntityRecord<TPayload>) ?? null
      );
    },
    async putEntity(record) {
      entities.set(`${record.entityType}:${record.entityPublicId}`, record);
    },
    async deleteEntity(entityType, entityPublicId) {
      entities.delete(`${entityType}:${entityPublicId}`);
    },
    async listEntities<TPayload = unknown>(entityType: string) {
      const out: StoredEntityRecord<TPayload>[] = [];
      for (const rec of entities.values()) {
        if (rec.entityType === entityType) {
          out.push(rec as StoredEntityRecord<TPayload>);
        }
      }
      return out;
    },
    async writeEntityAndEnqueue(entityRecord, op: EnqueueOperationInput) {
      seq += 1;
      entities.set(`${entityRecord.entityType}:${entityRecord.entityPublicId}`, entityRecord);
      const storedOp: OutboxRecord = {
        operationId: op.operationId,
        deviceId: "dev-1",
        sequence: seq,
        entityType: op.entityType,
        entityPublicId: op.entityPublicId,
        operationType: op.operationType,
        ...(op.baseRevision !== undefined ? { baseRevision: op.baseRevision } : {}),
        payload: op.payload,
        createdAt: op.createdAt,
        status: op.status ?? "pending",
        retryCount: op.retryCount ?? 0,
      };
      outbox.push(storedOp);
      return {
        entity: entityRecord,
        operation: storedOp,
        sequence: seq,
      } as never;
    },
  };
}

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Dune",
    authors: ["Frank Herbert"],
    format: "epub",
    sources: [],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function makeStubLibraryApi(): LibraryApiClient {
  return {
    listBooks: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    createBook: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getBook: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    updateBook: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    deleteBook: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getBookPreferences: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    updateBookPreferences: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getProgress: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    upsertProgress: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    listCollections: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    createCollection: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    updateCollection: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    deleteCollection: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    addBookToCollection: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    removeBookFromCollection: vi.fn(async () => {
      throw new TypeError("offline");
    }),
  };
}

describe("createOfflineLibraryApi", () => {
  it("queues book CRUD offline and serves filtered local book lists", async () => {
    const store = createFakeStore();
    const onEnqueued = vi.fn();
    let seq = 0;
    const ids = [
      BOOK_ID,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ];
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[seq++] ?? BOOK_ID,
      isOffline: () => true,
    });

    const api = createOfflineLibraryApi(makeStubLibraryApi(), adapter);

    const created = await api.createBook({
      title: "Foundation",
      authors: ["Isaac Asimov"],
      format: "epub",
      sources: [],
      status: "want_to_read",
    });
    expect(created.publicId).toBe(BOOK_ID);
    expect(store.outbox[0]).toMatchObject({
      entityType: "book",
      entityPublicId: BOOK_ID,
      operationType: "create",
      payload: {
        title: "Foundation",
        authors: ["Isaac Asimov"],
        format: "epub",
        status: "want_to_read",
      },
    });

    const filtered = await api.listBooks({ q: "asimov", status: "want_to_read" });
    expect(filtered.items).toHaveLength(1);

    const updated = await api.updateBook(BOOK_ID, { status: "reading" });
    expect(updated.status).toBe("reading");
    expect(store.outbox[1]).toMatchObject({
      entityType: "book",
      entityPublicId: BOOK_ID,
      operationType: "update",
      payload: { status: "reading" },
    });

    await api.deleteBook(BOOK_ID);
    expect(store.outbox[2]).toMatchObject({
      entityType: "book",
      entityPublicId: BOOK_ID,
      operationType: "delete",
    });
    expect((await api.listBooks()).items).toHaveLength(0);
    expect(onEnqueued).toHaveBeenCalledTimes(3);
  });

  it("maps book_preferences offline writes to server sync payload format and maps sepia to light", async () => {
    const store = createFakeStore();
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-pref-1",
      isOffline: () => true,
    });

    await adapter.cacheEntities("book", [
      { publicId: BOOK_ID, payload: makeBook(), updatedAt: ISO_NOW },
    ]);

    const api = createOfflineLibraryApi(makeStubLibraryApi(), adapter);
    const saved: BookPreferences = await api.updateBookPreferences(BOOK_ID, {
      layout: "scroll",
      fontSize: 20,
      lineHeight: 1.7,
      margin: 32,
      theme: "sepia",
    });

    expect(saved.theme).toBe("sepia");
    expect(saved.layout).toBe("scroll");
    expect(saved.margin).toBe(32);
    expect(store.outbox[0]).toMatchObject({
      entityType: "book_preferences",
      entityPublicId: BOOK_ID,
      operationType: "update",
      payload: {
        format: "epub",
        epubLayout: "scroll",
        fontSize: 20,
        lineHeight: 1.7,
        margins: 32,
        theme: "light",
      },
    });

    const cached = await api.getBookPreferences(BOOK_ID);
    expect(cached.fontSize).toBe(20);
    expect(cached.theme).toBe("sepia");
  });

  it("queues collection, membership, and reading_progress operations matching server contracts", async () => {
    const store = createFakeStore();
    let seq = 0;
    const ids = [
      COL_ID,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    ];
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[seq++] ?? COL_ID,
      isOffline: () => true,
    });

    await adapter.cacheEntities("book", [
      { publicId: BOOK_ID, payload: makeBook(), updatedAt: ISO_NOW },
    ]);

    const api = createOfflineLibraryApi(makeStubLibraryApi(), adapter);

    const col: Collection = await api.createCollection({ name: "Favorites", description: "Best" });
    expect(col.publicId).toBe(COL_ID);
    expect(store.outbox[0]).toMatchObject({
      entityType: "collection",
      entityPublicId: COL_ID,
      operationType: "create",
      payload: { name: "Favorites", description: "Best" },
    });

    await api.addBookToCollection(COL_ID, BOOK_ID);
    expect(store.outbox[1]).toMatchObject({
      entityType: "collection_membership",
      entityPublicId: `${COL_ID}:${BOOK_ID}`,
      operationType: "create",
      payload: { collectionId: COL_ID, bookId: BOOK_ID },
    });

    await api.removeBookFromCollection(COL_ID, BOOK_ID);
    expect(store.outbox[2]).toMatchObject({
      entityType: "collection_membership",
      entityPublicId: `${COL_ID}:${BOOK_ID}`,
      operationType: "delete",
      payload: { collectionId: COL_ID, bookId: BOOK_ID },
    });

    const prog: ReadingProgress = await api.upsertProgress(BOOK_ID, {
      progress: 0.42,
      anchor: { kind: "txt", offset: 100 },
      clientTimestamp: ISO_NOW,
    });
    expect(prog.progress).toBe(0.42);
    expect(store.outbox[3]).toMatchObject({
      entityType: "reading_progress",
      entityPublicId: BOOK_ID,
      operationType: "update",
      payload: {
        progress: 0.42,
        format: "epub",
        location: { kind: "txt", offset: 100 },
      },
    });
  });

  it("propagates HTTP ApiError without queueing", async () => {
    const store = createFakeStore();
    const baseApi = makeStubLibraryApi();
    baseApi.createBook = vi.fn(async () => {
      throw new LibraryApiError(403, "CSRF_REJECTED", "CSRF failed");
    });

    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => BOOK_ID,
      isOffline: () => false,
    });

    const api = createOfflineLibraryApi(baseApi, adapter);
    await expect(
      api.createBook({ title: "X", authors: [], format: "epub", sources: [], status: "reading" }),
    ).rejects.toThrow("CSRF failed");
    expect(store.outbox).toHaveLength(0);
  });
});
