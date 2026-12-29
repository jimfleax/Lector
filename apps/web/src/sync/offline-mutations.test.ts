import type { AnnotationRecord, VocabularyEntry } from "@lector/contracts";
import type {
  EnqueueOperationInput,
  IdbStore,
  OutboxRecord,
  StoredEntityRecord,
} from "@lector/platform-web";
import { SyncCoordinator } from "@lector/sync-core";
import { describe, expect, it, vi } from "vitest";
import { AnnotationsApiError, type AnnotationsApiClient } from "../annotations/api.js";
import { VocabularyApiError, type VocabularyApiClient } from "../vocabulary/api.js";
import {
  type OfflineMutationStore,
  createOfflineAnnotationsApi,
  createOfflineVocabularyApi,
  isOfflineOrNetworkError,
} from "./offline-mutations.js";
import { createIdbCursorAdapter, createIdbOutboxAdapter } from "./useSync.js";

const BOOK_ID = "11111111-1111-4111-8111-111111111111";
const ANN_ID = "22222222-2222-4222-8222-222222222222";
const ANN_ID_2 = "33333333-3333-4333-8333-333333333333";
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

function makeAnnotation(overrides: Partial<AnnotationRecord> = {}): AnnotationRecord {
  return {
    publicId: ANN_ID,
    bookId: BOOK_ID,
    type: "highlight",
    selectedText: "Curiosity drives discovery",
    location: { kind: "txt", offset: 10, startOffset: 10, endOffset: 36 },
    color: "yellow",
    anchorState: "resolved",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("isOfflineOrNetworkError", () => {
  it("distinguishes network failures from HTTP API errors", () => {
    expect(isOfflineOrNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isOfflineOrNetworkError(new AnnotationsApiError(400, "VALIDATION_ERROR", "Bad"))).toBe(
      false,
    );
    expect(isOfflineOrNetworkError(new AnnotationsApiError(401, "UNAUTHENTICATED", "No"))).toBe(
      false,
    );
    expect(isOfflineOrNetworkError(new AnnotationsApiError(403, "CSRF_REJECTED", "CSRF"))).toBe(
      false,
    );
    expect(isOfflineOrNetworkError(new AnnotationsApiError(409, "CONFLICT", "Conflict"))).toBe(
      false,
    );
    expect(
      isOfflineOrNetworkError(new VocabularyApiError(503, "CONFIG_UNAVAILABLE", "No DB")),
    ).toBe(false);
    expect(isOfflineOrNetworkError(new Error("boom"))).toBe(false);
  });
});

describe("createOfflineAnnotationsApi", () => {
  it("caches online reads/writes without queueing outbox operations", async () => {
    const store = createFakeStore();
    const created = makeAnnotation();
    const baseApi: AnnotationsApiClient = {
      listAnnotations: vi.fn(async () => ({ items: [created], nextCursor: null })),
      listBookAnnotations: vi.fn(async () => ({ items: [created], nextCursor: null })),
      createAnnotation: vi.fn(async () => created),
      updateAnnotation: vi.fn(async () => ({ ...created, note: "Updated", revision: 2 })),
      deleteAnnotation: vi.fn(async () => ({
        deleted: true as const,
        publicId: created.publicId,
        deletedAt: ISO_NOW,
        revision: 3,
      })),
    };
    const onEnqueued = vi.fn();

    const api = createOfflineAnnotationsApi(baseApi, {
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ANN_ID,
      isOffline: () => false,
    });

    const result = await api.createAnnotation({
      bookId: BOOK_ID,
      type: "highlight",
      selectedText: "Curiosity drives discovery",
      location: { kind: "txt", offset: 10, startOffset: 10, endOffset: 36 },
      color: "yellow",
    });

    expect(result).toEqual(created);
    expect(baseApi.createAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({ publicId: ANN_ID }),
    );
    expect(store.outbox).toHaveLength(0);
    expect(onEnqueued).not.toHaveBeenCalled();
    expect(await store.getEntity("annotation", ANN_ID)).not.toBeNull();
  });

  it("queues create, update, and delete offline and serves filtered local reads", async () => {
    const store = createFakeStore();
    const baseApi: AnnotationsApiClient = {
      listAnnotations: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      listBookAnnotations: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      createAnnotation: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      updateAnnotation: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      deleteAnnotation: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    };
    const onEnqueued = vi.fn();
    let idCounter = 0;
    const ids = [
      ANN_ID,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ];

    const api = createOfflineAnnotationsApi(baseApi, {
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[idCounter++] ?? ANN_ID_2,
      isOffline: () => true,
    });

    const created = await api.createAnnotation({
      bookId: BOOK_ID,
      type: "highlight",
      selectedText: "Offline quote",
      location: { kind: "txt", offset: 0, startOffset: 0, endOffset: 13 },
      color: "green",
    });

    expect(created.publicId).toBe(ANN_ID);
    expect(created.revision).toBe(1);
    expect(created.color).toBe("green");
    expect(store.outbox).toHaveLength(1);
    expect(store.outbox[0]).toMatchObject({
      entityType: "annotation",
      entityPublicId: ANN_ID,
      operationType: "create",
      payload: {
        bookId: BOOK_ID,
        type: "highlight",
        selectedText: "Offline quote",
        color: "green",
      },
    });
    expect(baseApi.createAnnotation).not.toHaveBeenCalled();

    const listed = await api.listBookAnnotations(BOOK_ID, { q: "offline" });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.publicId).toBe(ANN_ID);

    const updated = await api.updateAnnotation(ANN_ID, {
      note: "Added offline note",
      baseRevision: 1,
    });
    expect(updated.note).toBe("Added offline note");
    expect(updated.revision).toBe(2);
    expect(store.outbox[1]).toMatchObject({
      entityType: "annotation",
      entityPublicId: ANN_ID,
      operationType: "update",
      baseRevision: 1,
      payload: { note: "Added offline note" },
    });

    const tombstone = await api.deleteAnnotation(ANN_ID);
    expect(tombstone.deleted).toBe(true);
    expect(tombstone.publicId).toBe(ANN_ID);
    expect(store.outbox[2]).toMatchObject({
      entityType: "annotation",
      entityPublicId: ANN_ID,
      operationType: "delete",
      baseRevision: 2,
    });

    const afterDelete = await api.listAnnotations();
    expect(afterDelete.items).toHaveLength(0);
    const withDeleted = await api.listAnnotations({ includeDeleted: true });
    expect(withDeleted.items).toHaveLength(1);
    expect(onEnqueued).toHaveBeenCalledTimes(3);
  });

  it("propagates HTTP 4xx/5xx API errors without queueing", async () => {
    const store = createFakeStore();
    const baseApi: AnnotationsApiClient = {
      listAnnotations: vi.fn(async () => ({ items: [], nextCursor: null })),
      listBookAnnotations: vi.fn(async () => ({ items: [], nextCursor: null })),
      createAnnotation: vi.fn(async () => {
        throw new AnnotationsApiError(403, "CSRF_REJECTED", "CSRF failed");
      }),
      updateAnnotation: vi.fn(async () => {
        throw new AnnotationsApiError(409, "CONFLICT", "Conflict");
      }),
      deleteAnnotation: vi.fn(async () => {
        throw new AnnotationsApiError(503, "CONFIG_UNAVAILABLE", "No DB");
      }),
    };
    const onEnqueued = vi.fn();

    const api = createOfflineAnnotationsApi(baseApi, {
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ANN_ID,
      isOffline: () => false,
    });

    await expect(
      api.createAnnotation({
        bookId: BOOK_ID,
        type: "bookmark",
        location: { kind: "txt", offset: 0 },
      }),
    ).rejects.toThrow("CSRF failed");
    await expect(api.updateAnnotation(ANN_ID, { note: "x" })).rejects.toThrow("Conflict");
    await expect(api.deleteAnnotation(ANN_ID)).rejects.toThrow("No DB");

    expect(store.outbox).toHaveLength(0);
    expect(onEnqueued).not.toHaveBeenCalled();
  });
});

function makeVocab(overrides: Partial<VocabularyEntry> = {}): VocabularyEntry {
  return {
    publicId: ANN_ID,
    bookId: BOOK_ID,
    term: "Ephemeral",
    normalizedTerm: "ephemeral",
    context: "An ephemeral moment",
    reviewStatus: "new",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("createOfflineVocabularyApi", () => {
  it("caches online vocabulary writes without queueing outbox operations", async () => {
    const store = createFakeStore();
    const entry = makeVocab();
    const baseApi: VocabularyApiClient = {
      listVocabulary: vi.fn(async () => ({ items: [entry], nextCursor: null })),
      createVocabularyEntry: vi.fn(async () => entry),
      updateVocabularyEntry: vi.fn(async () => ({
        ...entry,
        reviewStatus: "learning" as const,
        revision: 2,
      })),
      deleteVocabularyEntry: vi.fn(async () => ({
        deleted: true as const,
        publicId: entry.publicId,
        deletedAt: ISO_NOW,
        revision: 3,
      })),
    };
    const onEnqueued = vi.fn();

    const api = createOfflineVocabularyApi(baseApi, {
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ANN_ID,
      isOffline: () => false,
    });

    const created = await api.createVocabularyEntry({
      term: "Ephemeral",
      bookId: BOOK_ID,
      context: "An ephemeral moment",
      reviewStatus: "new",
    });

    expect(created).toEqual(entry);
    expect(baseApi.createVocabularyEntry).toHaveBeenCalledWith(
      expect.objectContaining({ publicId: ANN_ID }),
    );
    expect(store.outbox).toHaveLength(0);
    expect(onEnqueued).not.toHaveBeenCalled();
    expect(await store.getEntity("vocabulary_entry", ANN_ID)).not.toBeNull();
  });

  it("queues vocabulary create, update, and delete offline and serves filtered local reads", async () => {
    const store = createFakeStore();
    const baseApi: VocabularyApiClient = {
      listVocabulary: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      createVocabularyEntry: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      updateVocabularyEntry: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      deleteVocabularyEntry: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    };
    const onEnqueued = vi.fn();
    let i = 0;
    const ids = [
      ANN_ID,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ];

    const api = createOfflineVocabularyApi(baseApi, {
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[i++] ?? ANN_ID_2,
      isOffline: () => true,
    });

    const created = await api.createVocabularyEntry({
      term: "  Laconic  ",
      bookId: BOOK_ID,
      context: "A laconic reply",
      reviewStatus: "new",
    });

    expect(created.publicId).toBe(ANN_ID);
    expect(created.term).toBe("Laconic");
    expect(created.normalizedTerm).toBe("laconic");
    expect(store.outbox[0]).toMatchObject({
      entityType: "vocabulary_entry",
      entityPublicId: ANN_ID,
      operationType: "create",
      payload: {
        term: "Laconic",
        bookId: BOOK_ID,
        context: "A laconic reply",
        reviewStatus: "new",
      },
    });

    const filtered = await api.listVocabulary({ q: "laconic", bookId: BOOK_ID });
    expect(filtered.items).toHaveLength(1);

    const updated = await api.updateVocabularyEntry(ANN_ID, {
      reviewStatus: "saved",
      note: "Concise",
      baseRevision: 1,
    });
    expect(updated.reviewStatus).toBe("saved");
    expect(updated.note).toBe("Concise");
    expect(updated.revision).toBe(2);
    expect(store.outbox[1]).toMatchObject({
      entityType: "vocabulary_entry",
      entityPublicId: ANN_ID,
      operationType: "update",
      baseRevision: 1,
      payload: { reviewStatus: "saved", note: "Concise" },
    });

    const tombstone = await api.deleteVocabularyEntry(ANN_ID);
    expect(tombstone.deleted).toBe(true);
    expect(store.outbox[2]).toMatchObject({
      entityType: "vocabulary_entry",
      entityPublicId: ANN_ID,
      operationType: "delete",
      baseRevision: 2,
    });

    expect((await api.listVocabulary()).items).toHaveLength(0);
    expect((await api.listVocabulary({ includeDeleted: true })).items).toHaveLength(1);
    expect(onEnqueued).toHaveBeenCalledTimes(3);
  });

  it("propagates vocabulary HTTP errors without queueing", async () => {
    const store = createFakeStore();
    const baseApi: VocabularyApiClient = {
      listVocabulary: vi.fn(async () => ({ items: [], nextCursor: null })),
      createVocabularyEntry: vi.fn(async () => {
        throw new VocabularyApiError(400, "VALIDATION_ERROR", "Invalid term");
      }),
      updateVocabularyEntry: vi.fn(async () => {
        throw new VocabularyApiError(409, "CONFLICT", "Conflict");
      }),
      deleteVocabularyEntry: vi.fn(async () => {
        throw new VocabularyApiError(401, "UNAUTHENTICATED", "Auth required");
      }),
    };
    const onEnqueued = vi.fn();

    const api = createOfflineVocabularyApi(baseApi, {
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ANN_ID,
      isOffline: () => false,
    });

    await expect(api.createVocabularyEntry({ term: "x", reviewStatus: "new" })).rejects.toThrow(
      "Invalid term",
    );
    await expect(api.updateVocabularyEntry(ANN_ID, { note: "y" })).rejects.toThrow("Conflict");
    await expect(api.deleteVocabularyEntry(ANN_ID)).rejects.toThrow("Auth required");
    expect(store.outbox).toHaveLength(0);
    expect(onEnqueued).not.toHaveBeenCalled();
  });
});

describe("offline outbox to SyncCoordinator integration", () => {
  it("pushes queued annotation and vocabulary writes in order and clears pendingCount on reconnect", async () => {
    const store = createFakeStore();
    let cursor: string | null = null;
    const idbLikeStore = {
      ...store,
      async listOutbox(status?: OutboxRecord["status"]) {
        return status ? store.outbox.filter((op) => op.status === status) : [...store.outbox];
      },
      async updateOutboxOp(operationId: string, patch: Partial<OutboxRecord>) {
        const idx = store.outbox.findIndex((op) => op.operationId === operationId);
        const current = idx >= 0 ? store.outbox[idx] : undefined;
        if (current) {
          store.outbox[idx] = { ...current, ...patch };
        }
      },
      async countPendingOutbox() {
        return store.outbox.filter((op) => op.status === "pending").length;
      },
      async getSyncMeta() {
        return {
          cursor,
          deviceId: "dev-1",
          lastSequence: store.outbox.length,
          lastSyncAt: null,
          schemaVersion: 2,
        };
      },
      async setCursor(nextCursor: string | null) {
        cursor = nextCursor;
      },
    } as unknown as IdbStore;

    let idSeq = 0;
    const ids = [
      "11111111-1111-4111-8111-111111111101",
      "11111111-1111-4111-8111-111111111102",
      "11111111-1111-4111-8111-111111111103",
      "11111111-1111-4111-8111-111111111104",
    ];
    const generateId = () => ids[idSeq++] ?? ANN_ID_2;

    const offlineAnnotationsApi = createOfflineAnnotationsApi(
      {
        listAnnotations: vi.fn(),
        listBookAnnotations: vi.fn(),
        createAnnotation: vi.fn(async () => {
          throw new TypeError("offline");
        }),
        updateAnnotation: vi.fn(),
        deleteAnnotation: vi.fn(),
      },
      {
        getStore: async () => store,
        now: () => new Date(ISO_NOW),
        generateId,
        isOffline: () => true,
      },
    );
    const offlineVocabularyApi = createOfflineVocabularyApi(
      {
        listVocabulary: vi.fn(),
        createVocabularyEntry: vi.fn(async () => {
          throw new TypeError("offline");
        }),
        updateVocabularyEntry: vi.fn(),
        deleteVocabularyEntry: vi.fn(),
      },
      {
        getStore: async () => store,
        now: () => new Date(ISO_NOW),
        generateId,
        isOffline: () => true,
      },
    );

    await offlineAnnotationsApi.createAnnotation({
      bookId: BOOK_ID,
      type: "highlight",
      selectedText: "Persisted while offline",
      location: { kind: "txt", offset: 5, startOffset: 5, endOffset: 28 },
      color: "blue",
    });
    await offlineVocabularyApi.createVocabularyEntry({
      term: "Perspicacious",
      bookId: BOOK_ID,
      reviewStatus: "new",
    });

    expect(await idbLikeStore.countPendingOutbox()).toBe(2);

    const pushedOps: unknown[] = [];
    const onChangesApplied = vi.fn();
    const coordinator = new SyncCoordinator({
      outbox: createIdbOutboxAdapter(idbLikeStore),
      cursorStore: createIdbCursorAdapter(idbLikeStore, onChangesApplied),
      transport: {
        async push(ops) {
          pushedOps.push(...ops);
          return {
            ok: true,
            outcomes: ops.map((op) => ({
              operationId: op.operationId,
              status: "applied" as const,
              resultRevision: 1,
            })),
          };
        },
        async pull() {
          return {
            ok: true,
            changes: [
              {
                entityType: "annotation",
                entityPublicId: ANN_ID_2,
                operationType: "update",
                revision: 2,
                payload: { note: "From another device" },
                updatedAt: ISO_NOW,
              },
            ],
            nextCursor: "cursor-next",
            hasMore: false,
            serverTime: ISO_NOW,
          };
        },
      },
      now: () => new Date(ISO_NOW),
    });

    const cycle = await coordinator.syncOnce();
    expect(cycle).toEqual({ status: "ok", pushed: 2, pulled: 1, hasMore: false });
    expect(pushedOps).toHaveLength(2);
    expect(pushedOps[0]).toMatchObject({
      sequence: 1,
      entityType: "annotation",
      operationType: "create",
      payload: { bookId: BOOK_ID, type: "highlight", color: "blue" },
    });
    expect(pushedOps[1]).toMatchObject({
      sequence: 2,
      entityType: "vocabulary_entry",
      operationType: "create",
      payload: { bookId: BOOK_ID, term: "Perspicacious", reviewStatus: "new" },
    });
    expect(await idbLikeStore.countPendingOutbox()).toBe(0);
    expect(onChangesApplied).toHaveBeenCalledWith(["annotation"]);
  });
});
