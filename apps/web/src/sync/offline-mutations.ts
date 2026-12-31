import type {
  AnnotationListQuery,
  AnnotationRecord,
  CreateAnnotationRequest,
  CreateVocabularyRequest,
  TombstoneDeleteData,
  UpdateAnnotationRequest,
  UpdateVocabularyRequest,
  VocabularyEntry,
  VocabularyListQuery,
} from "@lector/contracts";
import type { AnnotationsApiClient } from "../annotations/api.js";
import type { PaginatedResult } from "../library/api.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";
import {
  type OfflineAdapter,
  type OfflineAdapterOptions,
  type OfflineMutationStore,
  isOfflineOrNetworkError,
  listCachedFiltered,
  mergeNullableFields,
  resolveAdapter,
  toCacheEntries,
} from "./offline-adapter.js";

export { isOfflineOrNetworkError };
export type { OfflineMutationStore };
export type OfflineApiOptions = OfflineAdapterOptions;

function normalizeVocabTerm(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, " ");
}

function matchesAnnotationQuery(
  item: AnnotationRecord,
  query: Partial<AnnotationListQuery>,
): boolean {
  if (query.includeDeleted !== true && item.deletedAt != null) return false;
  if (query.bookId !== undefined && item.bookId !== query.bookId) return false;
  if (query.type !== undefined && item.type !== query.type) return false;
  if (query.anchorState !== undefined && item.anchorState !== query.anchorState) return false;
  const q = query.q?.trim().toLowerCase();
  if (q !== undefined && q !== "") {
    const text = (item.selectedText ?? "").toLowerCase();
    const note = (item.note ?? "").toLowerCase();
    if (!text.includes(q) && !note.includes(q)) return false;
  }
  return true;
}

function matchesVocabularyQuery(
  item: VocabularyEntry,
  query: Partial<VocabularyListQuery>,
): boolean {
  if (query.includeDeleted !== true && item.deletedAt != null) return false;
  if (query.bookId !== undefined && item.bookId !== query.bookId) return false;
  if (query.reviewStatus !== undefined && item.reviewStatus !== query.reviewStatus) return false;
  const q = query.q?.trim().toLowerCase();
  if (q !== undefined && q !== "") {
    const term = item.term.toLowerCase();
    const context = (item.context ?? "").toLowerCase();
    const note = (item.note ?? "").toLowerCase();
    if (!term.includes(q) && !context.includes(q) && !note.includes(q)) return false;
  }
  return true;
}

export function createOfflineAnnotationsApi(
  baseApi: AnnotationsApiClient,
  adapterOrOptions: OfflineAdapter | OfflineAdapterOptions,
): AnnotationsApiClient {
  const adapter = resolveAdapter(adapterOrOptions);

  const listWithFallback = (
    query: Partial<AnnotationListQuery>,
    remoteCall: () => Promise<PaginatedResult<AnnotationRecord>>,
  ) =>
    adapter.readWithFallback({
      remoteCall,
      onOnlineResult: (page) =>
        adapter.cacheEntities(
          "annotation",
          toCacheEntries(page.items, { includeRevision: true, defaultDeletedAt: null }),
        ),
      readLocal: (store) =>
        listCachedFiltered<AnnotationRecord>(store, "annotation", {
          matches: (item) => matchesAnnotationQuery(item, query),
          sortBy: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
          limit: query.limit ?? 50,
        }),
    });

  return {
    listAnnotations: (query = {}) => listWithFallback(query, () => baseApi.listAnnotations(query)),
    listBookAnnotations: (bookId, query = {}) =>
      listWithFallback({ ...query, bookId }, () => baseApi.listBookAnnotations(bookId, query)),

    createAnnotation(input: CreateAnnotationRequest): Promise<AnnotationRecord> {
      const publicId = input.publicId ?? adapter.generateId();
      return adapter.writeWithQueue({
        entityType: "annotation",
        entityPublicId: publicId,
        operationType: "create",
        remoteCall: () => baseApi.createAnnotation({ ...input, publicId }),
        onOnlineResult: (created) =>
          adapter.cacheEntities(
            "annotation",
            toCacheEntries([created], { includeRevision: true, defaultDeletedAt: null }),
          ),
        buildLocal: ({ nowIso }) => {
          const payload: AnnotationRecord = {
            publicId,
            bookId: input.bookId,
            type: input.type,
            ...(input.selectedText !== undefined ? { selectedText: input.selectedText } : {}),
            ...(input.note !== undefined ? { note: input.note } : {}),
            location: input.location,
            color: input.color ?? (input.type === "highlight" ? "yellow" : "none"),
            anchorState: input.anchorState ?? "resolved",
            ...(input.anchorConfidence !== undefined
              ? { anchorConfidence: input.anchorConfidence }
              : {}),
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
            revision: 1,
            schemaVersion: 1,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            deletedAt: null,
            opPayload: {
              bookId: payload.bookId,
              type: payload.type,
              selectedText: payload.selectedText,
              note: payload.note,
              location: payload.location,
              color: payload.color,
              anchorState: payload.anchorState,
              anchorConfidence: payload.anchorConfidence,
            },
          };
        },
      });
    },

    updateAnnotation(
      annotationId: string,
      input: UpdateAnnotationRequest,
    ): Promise<AnnotationRecord> {
      return adapter.writeWithQueue({
        entityType: "annotation",
        entityPublicId: annotationId,
        operationType: "update",
        remoteCall: () => baseApi.updateAnnotation(annotationId, input),
        onOnlineResult: (updated) =>
          adapter.cacheEntities(
            "annotation",
            toCacheEntries([updated], { includeRevision: true, defaultDeletedAt: null }),
          ),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          if (!prev) {
            throw new Error(
              "Can't update this note offline because it isn't saved on this device yet.",
            );
          }
          const baseRevision = input.baseRevision ?? prev.revision;
          const nextRevision = (baseRevision ?? 0) + 1;
          const payload = mergeNullableFields<AnnotationRecord>(
            {
              ...prev,
              ...(input.location !== undefined ? { location: input.location } : {}),
              ...(input.color !== undefined ? { color: input.color } : {}),
              ...(input.anchorState !== undefined ? { anchorState: input.anchorState } : {}),
              updatedAt: nowIso,
              revision: nextRevision,
              deletedAt: prev.deletedAt ?? null,
            },
            {
              selectedText: input.selectedText,
              note: input.note,
              anchorConfidence: input.anchorConfidence,
            },
          );

          return {
            payload,
            updatedAt: nowIso,
            revision: nextRevision,
            deletedAt: payload.deletedAt ?? null,
            baseRevision,
            opPayload: {
              selectedText: input.selectedText,
              note: input.note,
              location: input.location,
              color: input.color,
              anchorState: input.anchorState,
              anchorConfidence: input.anchorConfidence,
            },
          };
        },
      });
    },

    deleteAnnotation(annotationId: string): Promise<TombstoneDeleteData> {
      return adapter.deleteWithQueue<TombstoneDeleteData, AnnotationRecord>({
        entityType: "annotation",
        entityPublicId: annotationId,
        remoteCall: () => baseApi.deleteAnnotation(annotationId),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          const baseRevision = prev?.revision;
          const nextRevision = (baseRevision ?? 0) + 1;
          return {
            payload: prev
              ? { ...prev, updatedAt: nowIso, deletedAt: nowIso, revision: nextRevision }
              : {
                  publicId: annotationId,
                  updatedAt: nowIso,
                  deletedAt: nowIso,
                  revision: nextRevision,
                },
            updatedAt: nowIso,
            revision: nextRevision,
            deletedAt: nowIso,
            baseRevision,
            result: {
              deleted: true,
              publicId: annotationId,
              deletedAt: nowIso,
              revision: nextRevision,
            },
          };
        },
      });
    },
  };
}

export function createOfflineVocabularyApi(
  baseApi: VocabularyApiClient,
  adapterOrOptions: OfflineAdapter | OfflineAdapterOptions,
): VocabularyApiClient {
  const adapter = resolveAdapter(adapterOrOptions);

  return {
    listVocabulary: (query = {}) =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.listVocabulary(query),
        onOnlineResult: (page) =>
          adapter.cacheEntities(
            "vocabulary_entry",
            toCacheEntries(page.items, { includeRevision: true, defaultDeletedAt: null }),
          ),
        readLocal: (store) =>
          listCachedFiltered<VocabularyEntry>(store, "vocabulary_entry", {
            matches: (item) => matchesVocabularyQuery(item, query),
            sortBy: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
            limit: query.limit ?? 50,
          }),
      }),

    createVocabularyEntry(input: CreateVocabularyRequest): Promise<VocabularyEntry> {
      const publicId = input.publicId ?? adapter.generateId();
      return adapter.writeWithQueue({
        entityType: "vocabulary_entry",
        entityPublicId: publicId,
        operationType: "create",
        remoteCall: () => baseApi.createVocabularyEntry({ ...input, publicId }),
        onOnlineResult: (created) =>
          adapter.cacheEntities(
            "vocabulary_entry",
            toCacheEntries([created], { includeRevision: true, defaultDeletedAt: null }),
          ),
        buildLocal: ({ nowIso }) => {
          const term = input.term.trim();
          const payload: VocabularyEntry = {
            publicId,
            ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
            term,
            normalizedTerm: normalizeVocabTerm(term),
            ...(input.language !== undefined ? { language: input.language.trim() } : {}),
            ...(input.context !== undefined ? { context: input.context } : {}),
            ...(input.note !== undefined ? { note: input.note } : {}),
            ...(input.aiDefinition !== undefined ? { aiDefinition: input.aiDefinition } : {}),
            ...(input.sourceAnnotationId !== undefined
              ? { sourceAnnotationId: input.sourceAnnotationId }
              : {}),
            reviewStatus: input.reviewStatus ?? "new",
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
            revision: 1,
            schemaVersion: 1,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            deletedAt: null,
            opPayload: {
              bookId: payload.bookId,
              term: payload.term,
              language: payload.language,
              context: payload.context,
              note: payload.note,
              sourceAnnotationId: payload.sourceAnnotationId,
              reviewStatus: payload.reviewStatus,
            },
          };
        },
      });
    },

    updateVocabularyEntry(
      entryId: string,
      input: UpdateVocabularyRequest,
    ): Promise<VocabularyEntry> {
      return adapter.writeWithQueue({
        entityType: "vocabulary_entry",
        entityPublicId: entryId,
        operationType: "update",
        remoteCall: () => baseApi.updateVocabularyEntry(entryId, input),
        onOnlineResult: (updated) =>
          adapter.cacheEntities(
            "vocabulary_entry",
            toCacheEntries([updated], { includeRevision: true, defaultDeletedAt: null }),
          ),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          const baseRevision = input.baseRevision ?? prev?.revision;
          const nextRevision = (baseRevision ?? 0) + 1;
          const nextTerm = input.term !== undefined ? input.term.trim() : (prev?.term ?? "");
          const payload = mergeNullableFields<VocabularyEntry>(
            {
              ...(prev ?? {
                publicId: entryId,
                term: nextTerm,
                normalizedTerm: normalizeVocabTerm(nextTerm),
                reviewStatus: "new" as const,
                createdAt: nowIso,
                schemaVersion: 1,
              }),
              ...(input.term !== undefined
                ? { term: nextTerm, normalizedTerm: normalizeVocabTerm(nextTerm) }
                : {}),
              ...(input.reviewStatus !== undefined ? { reviewStatus: input.reviewStatus } : {}),
              updatedAt: nowIso,
              revision: nextRevision,
              deletedAt: prev?.deletedAt ?? null,
            },
            {
              bookId: input.bookId,
              language: input.language,
              context: input.context,
              note: input.note,
              aiDefinition: input.aiDefinition,
              sourceAnnotationId: input.sourceAnnotationId,
            },
          );

          return {
            payload,
            updatedAt: nowIso,
            revision: nextRevision,
            deletedAt: payload.deletedAt ?? null,
            baseRevision,
            opPayload: {
              bookId: input.bookId,
              term: input.term !== undefined ? nextTerm : undefined,
              language: input.language,
              context: input.context,
              note: input.note,
              sourceAnnotationId: input.sourceAnnotationId,
              reviewStatus: input.reviewStatus,
            },
          };
        },
      });
    },

    deleteVocabularyEntry(entryId: string): Promise<TombstoneDeleteData> {
      return adapter.deleteWithQueue<TombstoneDeleteData, VocabularyEntry>({
        entityType: "vocabulary_entry",
        entityPublicId: entryId,
        remoteCall: () => baseApi.deleteVocabularyEntry(entryId),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          const baseRevision = prev?.revision;
          const nextRevision = (baseRevision ?? 0) + 1;
          return {
            payload: prev
              ? { ...prev, updatedAt: nowIso, deletedAt: nowIso, revision: nextRevision }
              : { publicId: entryId, updatedAt: nowIso, deletedAt: nowIso, revision: nextRevision },
            updatedAt: nowIso,
            revision: nextRevision,
            deletedAt: nowIso,
            baseRevision,
            result: {
              deleted: true,
              publicId: entryId,
              deletedAt: nowIso,
              revision: nextRevision,
            },
          };
        },
      });
    },
  };
}
