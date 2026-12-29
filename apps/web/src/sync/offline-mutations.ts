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
import type { IdbStore } from "@lector/platform-web";
import type { AnnotationsApiClient } from "../annotations/api.js";
import { ApiError } from "../lib/http.js";
import type { PaginatedResult } from "../library/api.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";

export type OfflineMutationStore = Pick<
  IdbStore,
  "getEntity" | "putEntity" | "deleteEntity" | "listEntities" | "writeEntityAndEnqueue"
>;

export interface OfflineApiOptions {
  readonly getStore: () => Promise<OfflineMutationStore | null>;
  readonly onEnqueued?: (() => void) | undefined;
  readonly now?: (() => Date) | undefined;
  readonly generateId?: (() => string) | undefined;
  readonly isOffline?: (() => boolean) | undefined;
}

function defaultGenerateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function defaultIsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Returns true only for offline state or fetch network errors (`TypeError`).
 * HTTP 4xx/5xx `ApiError` responses MUST propagate so validation, CSRF, auth,
 * conflict, and server configuration errors are never swallowed into the outbox.
 */
export function isOfflineOrNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return false;
  }
  if (error instanceof TypeError) {
    return true;
  }
  return defaultIsOffline();
}

function stripNullish(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined && value !== null) {
      out[key] = value;
    }
  }
  return out;
}

function applyNullableField<T extends Record<string, unknown>, K extends string>(
  target: T,
  key: K,
  value: unknown,
): void {
  if (value === undefined) {
    return;
  }
  if (value === null) {
    delete target[key];
    return;
  }
  (target as Record<string, unknown>)[key] = value;
}

function normalizeVocabTerm(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, " ");
}

function matchesAnnotationQuery(
  item: AnnotationRecord,
  query: Partial<AnnotationListQuery>,
): boolean {
  if (query.includeDeleted !== true && item.deletedAt != null) {
    return false;
  }
  if (query.bookId !== undefined && item.bookId !== query.bookId) {
    return false;
  }
  if (query.type !== undefined && item.type !== query.type) {
    return false;
  }
  if (query.anchorState !== undefined && item.anchorState !== query.anchorState) {
    return false;
  }
  const q = query.q?.trim().toLowerCase();
  if (q !== undefined && q !== "") {
    const text = (item.selectedText ?? "").toLowerCase();
    const note = (item.note ?? "").toLowerCase();
    if (!text.includes(q) && !note.includes(q)) {
      return false;
    }
  }
  return true;
}

async function cacheAnnotations(
  store: OfflineMutationStore | null,
  items: readonly AnnotationRecord[],
): Promise<void> {
  if (!store) {
    return;
  }
  for (const item of items) {
    try {
      await store.putEntity({
        entityType: "annotation",
        entityPublicId: item.publicId,
        payload: item,
        updatedAt: item.updatedAt,
        revision: item.revision,
        deletedAt: item.deletedAt ?? null,
      });
    } catch {
      // Cache writes are best-effort.
    }
  }
}

async function readAnnotationsFromStore(
  store: OfflineMutationStore,
  query: Partial<AnnotationListQuery>,
): Promise<PaginatedResult<AnnotationRecord>> {
  const records = await store.listEntities<AnnotationRecord>("annotation");
  const filtered = records
    .map((rec) => rec.payload)
    .filter(
      (item): item is AnnotationRecord =>
        item !== null &&
        typeof item === "object" &&
        typeof item.publicId === "string" &&
        matchesAnnotationQuery(item, query),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const limit = query.limit ?? 50;
  return {
    items: filtered.slice(0, limit),
    nextCursor: null,
  };
}

export function createOfflineAnnotationsApi(
  baseApi: AnnotationsApiClient,
  options: OfflineApiOptions,
): AnnotationsApiClient {
  const now = options.now ?? (() => new Date());
  const generateId = options.generateId ?? defaultGenerateId;
  const isOffline = options.isOffline ?? defaultIsOffline;

  const listWithFallback = async (
    query: Partial<AnnotationListQuery>,
    remoteCall: () => Promise<PaginatedResult<AnnotationRecord>>,
  ): Promise<PaginatedResult<AnnotationRecord>> => {
    if (isOffline()) {
      const store = await options.getStore();
      if (store) {
        return readAnnotationsFromStore(store, query);
      }
    }
    try {
      const page = await remoteCall();
      void options.getStore().then((store) => cacheAnnotations(store, page.items));
      return page;
    } catch (error) {
      if (!isOfflineOrNetworkError(error)) {
        throw error;
      }
      const store = await options.getStore();
      if (!store) {
        throw error;
      }
      return readAnnotationsFromStore(store, query);
    }
  };

  const enqueueCreate = async (
    publicId: string,
    input: CreateAnnotationRequest,
  ): Promise<AnnotationRecord> => {
    const store = await options.getStore();
    if (!store) {
      throw new TypeError("Offline storage unavailable");
    }
    const nowIso = now().toISOString();
    const record: AnnotationRecord = {
      publicId,
      bookId: input.bookId,
      type: input.type,
      ...(input.selectedText !== undefined ? { selectedText: input.selectedText } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      location: input.location,
      color: input.color ?? (input.type === "highlight" ? "yellow" : "none"),
      anchorState: input.anchorState ?? "resolved",
      ...(input.anchorConfidence !== undefined ? { anchorConfidence: input.anchorConfidence } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    };

    const payload = stripNullish({
      bookId: record.bookId,
      type: record.type,
      selectedText: record.selectedText,
      note: record.note,
      location: record.location,
      color: record.color,
      anchorState: record.anchorState,
      anchorConfidence: record.anchorConfidence,
    });

    await store.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: publicId,
        payload: record,
        updatedAt: nowIso,
        revision: record.revision,
        deletedAt: null,
      },
      {
        operationId: generateId(),
        entityType: "annotation",
        entityPublicId: publicId,
        operationType: "create",
        payload,
        createdAt: nowIso,
      },
    );
    options.onEnqueued?.();
    return record;
  };

  const enqueueUpdate = async (
    annotationId: string,
    input: UpdateAnnotationRequest,
  ): Promise<AnnotationRecord> => {
    const store = await options.getStore();
    if (!store) {
      throw new TypeError("Offline storage unavailable");
    }
    const nowIso = now().toISOString();
    const existingRec = await store.getEntity<AnnotationRecord>("annotation", annotationId);
    const existing = existingRec?.payload;
    const baseRevision = input.baseRevision ?? existing?.revision;
    const nextRevision = (baseRevision ?? 0) + 1;

    const updated: AnnotationRecord = {
      ...(existing ?? {
        publicId: annotationId,
        bookId: annotationId,
        type: "note" as const,
        location: input.location ?? { kind: "txt" as const, offset: 0 },
        color: "none" as const,
        anchorState: "resolved" as const,
        createdAt: nowIso,
        schemaVersion: 1,
      }),
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
      ...(input.anchorState !== undefined ? { anchorState: input.anchorState } : {}),
      updatedAt: nowIso,
      revision: nextRevision,
      deletedAt: existing?.deletedAt ?? null,
    };
    const mutableUpdated = updated as unknown as Record<string, unknown>;
    applyNullableField(mutableUpdated, "selectedText", input.selectedText);
    applyNullableField(mutableUpdated, "note", input.note);
    applyNullableField(mutableUpdated, "anchorConfidence", input.anchorConfidence);

    const payload = stripNullish({
      selectedText: input.selectedText,
      note: input.note,
      location: input.location,
      color: input.color,
      anchorState: input.anchorState,
      anchorConfidence: input.anchorConfidence,
    });

    await store.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: annotationId,
        payload: updated,
        updatedAt: nowIso,
        revision: nextRevision,
        deletedAt: updated.deletedAt ?? null,
      },
      {
        operationId: generateId(),
        entityType: "annotation",
        entityPublicId: annotationId,
        operationType: "update",
        ...(baseRevision !== undefined ? { baseRevision } : {}),
        payload,
        createdAt: nowIso,
      },
    );
    options.onEnqueued?.();
    return updated;
  };

  const enqueueDelete = async (annotationId: string): Promise<TombstoneDeleteData> => {
    const store = await options.getStore();
    if (!store) {
      throw new TypeError("Offline storage unavailable");
    }
    const nowIso = now().toISOString();
    const existingRec = await store.getEntity<AnnotationRecord>("annotation", annotationId);
    const existing = existingRec?.payload;
    const baseRevision = existing?.revision;
    const nextRevision = (baseRevision ?? 0) + 1;

    const tombstoned: AnnotationRecord | Record<string, unknown> = existing
      ? {
          ...existing,
          updatedAt: nowIso,
          deletedAt: nowIso,
          revision: nextRevision,
        }
      : {
          publicId: annotationId,
          updatedAt: nowIso,
          deletedAt: nowIso,
          revision: nextRevision,
        };

    await store.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: annotationId,
        payload: tombstoned,
        updatedAt: nowIso,
        revision: nextRevision,
        deletedAt: nowIso,
      },
      {
        operationId: generateId(),
        entityType: "annotation",
        entityPublicId: annotationId,
        operationType: "delete",
        ...(baseRevision !== undefined ? { baseRevision } : {}),
        payload: {},
        createdAt: nowIso,
      },
    );
    options.onEnqueued?.();
    return {
      deleted: true,
      publicId: annotationId,
      deletedAt: nowIso,
      revision: nextRevision,
    };
  };

  return {
    async listAnnotations(query = {}): Promise<PaginatedResult<AnnotationRecord>> {
      return listWithFallback(query, () => baseApi.listAnnotations(query));
    },

    async listBookAnnotations(
      bookId: string,
      query = {},
    ): Promise<PaginatedResult<AnnotationRecord>> {
      return listWithFallback({ ...query, bookId }, () =>
        baseApi.listBookAnnotations(bookId, query),
      );
    },

    async createAnnotation(input: CreateAnnotationRequest): Promise<AnnotationRecord> {
      const publicId = input.publicId ?? generateId();
      if (isOffline()) {
        return enqueueCreate(publicId, input);
      }
      try {
        const created = await baseApi.createAnnotation({ ...input, publicId });
        void options.getStore().then((store) => cacheAnnotations(store, [created]));
        return created;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        return enqueueCreate(publicId, input);
      }
    },

    async updateAnnotation(
      annotationId: string,
      input: UpdateAnnotationRequest,
    ): Promise<AnnotationRecord> {
      if (isOffline()) {
        return enqueueUpdate(annotationId, input);
      }
      try {
        const updated = await baseApi.updateAnnotation(annotationId, input);
        void options.getStore().then((store) => cacheAnnotations(store, [updated]));
        return updated;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        return enqueueUpdate(annotationId, input);
      }
    },

    async deleteAnnotation(annotationId: string): Promise<TombstoneDeleteData> {
      if (isOffline()) {
        return enqueueDelete(annotationId);
      }
      try {
        const tombstone = await baseApi.deleteAnnotation(annotationId);
        void options.getStore().then((store) => store?.deleteEntity("annotation", annotationId));
        return tombstone;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        return enqueueDelete(annotationId);
      }
    },
  };
}

function matchesVocabularyQuery(
  item: VocabularyEntry,
  query: Partial<VocabularyListQuery>,
): boolean {
  if (query.includeDeleted !== true && item.deletedAt != null) {
    return false;
  }
  if (query.bookId !== undefined && item.bookId !== query.bookId) {
    return false;
  }
  if (query.reviewStatus !== undefined && item.reviewStatus !== query.reviewStatus) {
    return false;
  }
  const q = query.q?.trim().toLowerCase();
  if (q !== undefined && q !== "") {
    const term = item.term.toLowerCase();
    const context = (item.context ?? "").toLowerCase();
    const note = (item.note ?? "").toLowerCase();
    if (!term.includes(q) && !context.includes(q) && !note.includes(q)) {
      return false;
    }
  }
  return true;
}

async function cacheVocabulary(
  store: OfflineMutationStore | null,
  items: readonly VocabularyEntry[],
): Promise<void> {
  if (!store) {
    return;
  }
  for (const item of items) {
    try {
      await store.putEntity({
        entityType: "vocabulary_entry",
        entityPublicId: item.publicId,
        payload: item,
        updatedAt: item.updatedAt,
        revision: item.revision,
        deletedAt: item.deletedAt ?? null,
      });
    } catch {
      // Cache writes are best-effort.
    }
  }
}

async function readVocabularyFromStore(
  store: OfflineMutationStore,
  query: Partial<VocabularyListQuery>,
): Promise<PaginatedResult<VocabularyEntry>> {
  const records = await store.listEntities<VocabularyEntry>("vocabulary_entry");
  const filtered = records
    .map((rec) => rec.payload)
    .filter(
      (item): item is VocabularyEntry =>
        item !== null &&
        typeof item === "object" &&
        typeof item.publicId === "string" &&
        matchesVocabularyQuery(item, query),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const limit = query.limit ?? 50;
  return {
    items: filtered.slice(0, limit),
    nextCursor: null,
  };
}

export function createOfflineVocabularyApi(
  baseApi: VocabularyApiClient,
  options: OfflineApiOptions,
): VocabularyApiClient {
  const now = options.now ?? (() => new Date());
  const generateId = options.generateId ?? defaultGenerateId;
  const isOffline = options.isOffline ?? defaultIsOffline;

  const enqueueCreate = async (
    publicId: string,
    input: CreateVocabularyRequest,
  ): Promise<VocabularyEntry> => {
    const store = await options.getStore();
    if (!store) {
      throw new TypeError("Offline storage unavailable");
    }
    const nowIso = now().toISOString();
    const trimmedTerm = input.term.trim();
    const record: VocabularyEntry = {
      publicId,
      ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
      term: trimmedTerm,
      normalizedTerm: normalizeVocabTerm(trimmedTerm),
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

    const payload = stripNullish({
      bookId: record.bookId,
      term: record.term,
      language: record.language,
      context: record.context,
      note: record.note,
      sourceAnnotationId: record.sourceAnnotationId,
      reviewStatus: record.reviewStatus,
    });

    await store.writeEntityAndEnqueue(
      {
        entityType: "vocabulary_entry",
        entityPublicId: publicId,
        payload: record,
        updatedAt: nowIso,
        revision: record.revision,
        deletedAt: null,
      },
      {
        operationId: generateId(),
        entityType: "vocabulary_entry",
        entityPublicId: publicId,
        operationType: "create",
        payload,
        createdAt: nowIso,
      },
    );
    options.onEnqueued?.();
    return record;
  };

  const enqueueUpdate = async (
    entryId: string,
    input: UpdateVocabularyRequest,
  ): Promise<VocabularyEntry> => {
    const store = await options.getStore();
    if (!store) {
      throw new TypeError("Offline storage unavailable");
    }
    const nowIso = now().toISOString();
    const existingRec = await store.getEntity<VocabularyEntry>("vocabulary_entry", entryId);
    const existing = existingRec?.payload;
    const baseRevision = input.baseRevision ?? existing?.revision;
    const nextRevision = (baseRevision ?? 0) + 1;
    const nextTerm = input.term !== undefined ? input.term.trim() : (existing?.term ?? "");

    const updated: VocabularyEntry = {
      ...(existing ?? {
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
      deletedAt: existing?.deletedAt ?? null,
    };
    const mutableUpdated = updated as unknown as Record<string, unknown>;
    applyNullableField(mutableUpdated, "bookId", input.bookId);
    applyNullableField(mutableUpdated, "language", input.language);
    applyNullableField(mutableUpdated, "context", input.context);
    applyNullableField(mutableUpdated, "note", input.note);
    applyNullableField(mutableUpdated, "aiDefinition", input.aiDefinition);
    applyNullableField(mutableUpdated, "sourceAnnotationId", input.sourceAnnotationId);

    const payload = stripNullish({
      bookId: input.bookId,
      term: input.term !== undefined ? nextTerm : undefined,
      language: input.language,
      context: input.context,
      note: input.note,
      sourceAnnotationId: input.sourceAnnotationId,
      reviewStatus: input.reviewStatus,
    });

    await store.writeEntityAndEnqueue(
      {
        entityType: "vocabulary_entry",
        entityPublicId: entryId,
        payload: updated,
        updatedAt: nowIso,
        revision: nextRevision,
        deletedAt: updated.deletedAt ?? null,
      },
      {
        operationId: generateId(),
        entityType: "vocabulary_entry",
        entityPublicId: entryId,
        operationType: "update",
        ...(baseRevision !== undefined ? { baseRevision } : {}),
        payload,
        createdAt: nowIso,
      },
    );
    options.onEnqueued?.();
    return updated;
  };

  const enqueueDelete = async (entryId: string): Promise<TombstoneDeleteData> => {
    const store = await options.getStore();
    if (!store) {
      throw new TypeError("Offline storage unavailable");
    }
    const nowIso = now().toISOString();
    const existingRec = await store.getEntity<VocabularyEntry>("vocabulary_entry", entryId);
    const existing = existingRec?.payload;
    const baseRevision = existing?.revision;
    const nextRevision = (baseRevision ?? 0) + 1;

    const tombstoned: VocabularyEntry | Record<string, unknown> = existing
      ? {
          ...existing,
          updatedAt: nowIso,
          deletedAt: nowIso,
          revision: nextRevision,
        }
      : {
          publicId: entryId,
          updatedAt: nowIso,
          deletedAt: nowIso,
          revision: nextRevision,
        };

    await store.writeEntityAndEnqueue(
      {
        entityType: "vocabulary_entry",
        entityPublicId: entryId,
        payload: tombstoned,
        updatedAt: nowIso,
        revision: nextRevision,
        deletedAt: nowIso,
      },
      {
        operationId: generateId(),
        entityType: "vocabulary_entry",
        entityPublicId: entryId,
        operationType: "delete",
        ...(baseRevision !== undefined ? { baseRevision } : {}),
        payload: {},
        createdAt: nowIso,
      },
    );
    options.onEnqueued?.();
    return {
      deleted: true,
      publicId: entryId,
      deletedAt: nowIso,
      revision: nextRevision,
    };
  };

  return {
    async listVocabulary(query = {}): Promise<PaginatedResult<VocabularyEntry>> {
      if (isOffline()) {
        const store = await options.getStore();
        if (store) {
          return readVocabularyFromStore(store, query);
        }
      }
      try {
        const page = await baseApi.listVocabulary(query);
        void options.getStore().then((store) => cacheVocabulary(store, page.items));
        return page;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        const store = await options.getStore();
        if (!store) {
          throw error;
        }
        return readVocabularyFromStore(store, query);
      }
    },

    async createVocabularyEntry(input: CreateVocabularyRequest): Promise<VocabularyEntry> {
      const publicId = input.publicId ?? generateId();
      if (isOffline()) {
        return enqueueCreate(publicId, input);
      }
      try {
        const created = await baseApi.createVocabularyEntry({ ...input, publicId });
        void options.getStore().then((store) => cacheVocabulary(store, [created]));
        return created;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        return enqueueCreate(publicId, input);
      }
    },

    async updateVocabularyEntry(
      entryId: string,
      input: UpdateVocabularyRequest,
    ): Promise<VocabularyEntry> {
      if (isOffline()) {
        return enqueueUpdate(entryId, input);
      }
      try {
        const updated = await baseApi.updateVocabularyEntry(entryId, input);
        void options.getStore().then((store) => cacheVocabulary(store, [updated]));
        return updated;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        return enqueueUpdate(entryId, input);
      }
    },

    async deleteVocabularyEntry(entryId: string): Promise<TombstoneDeleteData> {
      if (isOffline()) {
        return enqueueDelete(entryId);
      }
      try {
        const tombstone = await baseApi.deleteVocabularyEntry(entryId);
        void options.getStore().then((store) => store?.deleteEntity("vocabulary_entry", entryId));
        return tombstone;
      } catch (error) {
        if (!isOfflineOrNetworkError(error)) {
          throw error;
        }
        return enqueueDelete(entryId);
      }
    },
  };
}
