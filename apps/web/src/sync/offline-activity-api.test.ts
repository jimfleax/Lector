import type { ReadingGoal, ReadingSession } from "@lector/contracts";
import type { EnqueueOperationInput, OutboxRecord, StoredEntityRecord } from "@lector/platform-web";
import { describe, expect, it, vi } from "vitest";
import { ActivityApiError, type ActivityApiClient } from "../activity/api.js";
import { type OfflineMutationStore, createOfflineAdapter } from "./offline-adapter.js";
import { createOfflineActivityApi } from "./offline-activity-api.js";

const BOOK_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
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

function makeStubActivityApi(): ActivityApiClient {
  return {
    startReadingSession: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    updateReadingSession: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getReadingActivity: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getReadingGoals: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    upsertReadingGoals: vi.fn(async () => {
      throw new TypeError("offline");
    }),
  };
}

describe("createOfflineActivityApi", () => {
  it("queues reading_session start/update offline and serves cached activity summary", async () => {
    const store = createFakeStore();
    const onEnqueued = vi.fn();
    let seq = 0;
    const ids = [SESSION_ID, "op-1", "op-2"];
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[seq++] ?? "op-x",
      isOffline: () => true,
    });

    const api = createOfflineActivityApi(makeStubActivityApi(), adapter);

    const started: ReadingSession = await api.startReadingSession({
      bookId: BOOK_ID,
      source: "web",
      durationMs: 60_000,
      activeEventCount: 5,
      startProgress: 0.1,
    });

    expect(started.publicId).toBe(SESSION_ID);
    expect(store.outbox[0]).toMatchObject({
      entityType: "reading_session",
      entityPublicId: SESSION_ID,
      operationType: "create",
      payload: {
        bookId: BOOK_ID,
        source: "web",
        durationMs: 60_000,
        activeEventCount: 5,
        startProgress: 0.1,
      },
    });

    const updated = await api.updateReadingSession(SESSION_ID, {
      endedAt: ISO_NOW,
      durationMs: 120_000,
      activeEventCount: 12,
      endProgress: 0.2,
      pagesRead: 4,
    });

    expect(updated.durationMs).toBe(120_000);
    expect(updated.pagesRead).toBe(4);
    expect(store.outbox[1]).toMatchObject({
      entityType: "reading_session",
      entityPublicId: SESSION_ID,
      operationType: "update",
      payload: {
        durationMs: 120_000,
        activeEventCount: 12,
        endProgress: 0.2,
        pagesRead: 4,
      },
    });

    const activity = await api.getReadingActivity({ bookId: BOOK_ID });
    expect(activity.sessions).toHaveLength(1);
    expect(activity.summary.totalDurationMs).toBe(120_000);
    expect(activity.summary.totalPagesRead).toBe(4);
    expect(onEnqueued).toHaveBeenCalledTimes(2);
  });

  it("queues reading_goal upsert offline and serves cached goals", async () => {
    const store = createFakeStore();
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-goal-1",
      isOffline: () => true,
    });

    const api = createOfflineActivityApi(makeStubActivityApi(), adapter);

    const saved: ReadingGoal = await api.upsertReadingGoals({
      dailyTargetMinutes: 30,
      weeklyTargetPages: 150,
      timezone: "UTC",
    });

    expect(saved.dailyTargetMinutes).toBe(30);
    expect(saved.weeklyTargetPages).toBe(150);
    expect(store.outbox[0]).toMatchObject({
      entityType: "reading_goal",
      entityPublicId: "current",
      operationType: "update",
      payload: {
        dailyTargetMinutes: 30,
        weeklyTargetPages: 150,
        timezone: "UTC",
      },
    });

    const readBack = await api.getReadingGoals();
    expect(readBack.dailyTargetMinutes).toBe(30);
    expect(readBack.weeklyTargetPages).toBe(150);
  });

  it("propagates HTTP ApiError without queueing", async () => {
    const store = createFakeStore();
    const baseApi = makeStubActivityApi();
    baseApi.upsertReadingGoals = vi.fn(async () => {
      throw new ActivityApiError(400, "VALIDATION_ERROR", "Invalid goal");
    });

    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-err",
      isOffline: () => false,
    });

    const api = createOfflineActivityApi(baseApi, adapter);
    await expect(api.upsertReadingGoals({ dailyTargetMinutes: 30 })).rejects.toThrow(
      "Invalid goal",
    );
    expect(store.outbox).toHaveLength(0);
  });
});
