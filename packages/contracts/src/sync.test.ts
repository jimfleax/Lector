import { describe, expect, it } from "vitest";
import * as contracts from "./index.js";
import {
  OfflineBinaryStatusSchema,
  OutboxOperationStatusSchema,
  SYNC_ENTITY_TYPES,
  SYNC_PUSH_MAX_OPERATIONS,
  SyncConflictListEnvelopeSchema,
  SyncConflictResolveEnvelopeSchema,
  SyncConflictResolveRequestSchema,
  SyncConflictSchema,
  SyncCursorWatermarkSchema,
  SyncEntityTypeSchema,
  SyncOperationTypeSchema,
  SyncPullItemSchema,
  SyncPullQuerySchema,
  SyncPullResponseDataSchema,
  SyncPullResponseEnvelopeSchema,
  SyncPushOperationSchema,
  SyncPushRequestSchema,
  SyncPushResponseEnvelopeSchema,
  SyncPushResultItemSchema,
  SyncStatusResponseEnvelopeSchema,
} from "./sync.js";

const REQ_ID = "11111111-1111-4111-8111-111111111111";
const OP_ID = "22222222-2222-4222-8222-222222222222";
const ENTITY_ID = "33333333-3333-4333-8333-333333333333";
const CONFLICT_ID = "44444444-4444-4444-8444-444444444444";
const NOW = "2026-12-27T12:00:00.000Z";

function makePushOp(overrides: Record<string, unknown> = {}) {
  return {
    operationId: OP_ID,
    deviceId: "device-web-1",
    sequence: 1,
    entityType: "annotation",
    entityPublicId: ENTITY_ID,
    operationType: "update",
    baseRevision: 2,
    payload: { note: "Updated highlight note" },
    createdAt: NOW,
    ...overrides,
  };
}

describe("sync contracts", () => {
  it("exports no ack schema (Gate 0 A2)", () => {
    const exportedKeys = Object.keys(contracts);
    expect(exportedKeys.some((key) => /SyncAck/i.test(key))).toBe(false);
  });

  describe("closed enums", () => {
    it("accepts the 9 defined sync entity types and rejects unknown values", () => {
      expect(SYNC_ENTITY_TYPES).toEqual([
        "book",
        "book_preferences",
        "collection",
        "collection_membership",
        "reading_progress",
        "annotation",
        "vocabulary_entry",
        "reading_goal",
        "reading_session",
      ]);

      for (const entityType of SYNC_ENTITY_TYPES) {
        expect(SyncEntityTypeSchema.parse(entityType)).toBe(entityType);
      }
      expect(SyncEntityTypeSchema.safeParse("user_settings").success).toBe(false);
    });

    it("validates operation, outbox, and offline binary statuses", () => {
      for (const op of ["create", "update", "delete", "checkpoint"]) {
        expect(SyncOperationTypeSchema.parse(op)).toBe(op);
      }
      expect(SyncOperationTypeSchema.safeParse("upsert").success).toBe(false);

      for (const status of [
        "pending",
        "in_flight",
        "acknowledged",
        "conflict",
        "failed_permanent",
      ]) {
        expect(OutboxOperationStatusSchema.parse(status)).toBe(status);
      }
      expect(OutboxOperationStatusSchema.safeParse("syncing").success).toBe(false);
      expect(OutboxOperationStatusSchema.safeParse("acked").success).toBe(false);

      for (const binStatus of [
        "downloaded",
        "downloading",
        "partial",
        "evicted",
        "missing",
        "failed",
      ]) {
        expect(OfflineBinaryStatusSchema.parse(binStatus)).toBe(binStatus);
      }
      expect(OfflineBinaryStatusSchema.safeParse("corrupted").success).toBe(false);
    });
  });

  describe("push schemas", () => {
    it("accepts a valid strict push operation including sequence 0 and composite entityPublicId", () => {
      const parsed = SyncPushOperationSchema.parse(
        makePushOp({
          entityType: "collection_membership",
          entityPublicId: `${ENTITY_ID}:${OP_ID}`,
          sequence: 0,
        }),
      );
      expect(parsed.sequence).toBe(0);
      expect(parsed.entityPublicId).toBe(`${ENTITY_ID}:${OP_ID}`);
    });

    it("rejects unknown fields, non-UUID operationId, negative sequence, blank deviceId, bad timestamp", () => {
      expect(SyncPushOperationSchema.safeParse(makePushOp({ extra: true })).success).toBe(false);
      expect(
        SyncPushOperationSchema.safeParse(makePushOp({ operationId: "not-a-uuid" })).success,
      ).toBe(false);
      expect(SyncPushOperationSchema.safeParse(makePushOp({ sequence: -1 })).success).toBe(false);
      expect(SyncPushOperationSchema.safeParse(makePushOp({ deviceId: "   " })).success).toBe(
        false,
      );
      expect(
        SyncPushOperationSchema.safeParse(makePushOp({ createdAt: "2026-12-27" })).success,
      ).toBe(false);
    });

    it("rejects oversized payload", () => {
      const oversized = "x".repeat(130 * 1024);
      expect(
        SyncPushOperationSchema.safeParse(makePushOp({ payload: { note: oversized } })).success,
      ).toBe(false);
    });

    it("enforces push batch limits (min 1, max 50)", () => {
      expect(SYNC_PUSH_MAX_OPERATIONS).toBe(50);
      expect(SyncPushRequestSchema.safeParse({ operations: [] }).success).toBe(false);

      const fifty = Array.from({ length: 50 }, (_, idx) => makePushOp({ sequence: idx }));
      expect(SyncPushRequestSchema.safeParse({ operations: fifty }).success).toBe(true);

      const fiftyOne = Array.from({ length: 51 }, (_, idx) => makePushOp({ sequence: idx }));
      expect(SyncPushRequestSchema.safeParse({ operations: fiftyOne }).success).toBe(false);
    });

    it("validates push result items and response envelope", () => {
      const applied = SyncPushResultItemSchema.parse({
        operationId: OP_ID,
        status: "applied",
        serverRevision: 3,
      });
      expect(applied.status).toBe("applied");

      const conflict = SyncPushResultItemSchema.parse({
        operationId: OP_ID,
        status: "conflict",
        serverRevision: 4,
        conflictId: CONFLICT_ID,
        reason: "baseRevision mismatch",
      });
      expect(conflict.conflictId).toBe(CONFLICT_ID);

      expect(
        SyncPushResultItemSchema.safeParse({
          operationId: OP_ID,
          status: "failed_permanent",
        }).success,
      ).toBe(false);

      const env = SyncPushResponseEnvelopeSchema.parse({
        data: {
          results: [applied, conflict],
          serverTime: NOW,
        },
        meta: { requestId: REQ_ID },
      });
      expect(env.data.results).toHaveLength(2);
    });
  });

  describe("cursor watermark & pull schemas", () => {
    it("validates versioned watermark cursor and rejects unknown entity keys or wrong version", () => {
      const parsed = SyncCursorWatermarkSchema.parse({
        v: 1,
        watermarks: {
          annotation: { ts: NOW, id: ENTITY_ID },
          reading_progress: { ts: NOW, id: ENTITY_ID },
        },
      });
      expect(parsed.v).toBe(1);
      expect(parsed.watermarks.annotation?.id).toBe(ENTITY_ID);

      expect(
        SyncCursorWatermarkSchema.safeParse({
          v: 2,
          watermarks: {},
        }).success,
      ).toBe(false);

      expect(
        SyncCursorWatermarkSchema.safeParse({
          v: 1,
          watermarks: {
            unknown_entity: { ts: NOW, id: ENTITY_ID },
          },
        }).success,
      ).toBe(false);
    });

    it("applies pull query defaults and enforces limit 1..100", () => {
      expect(SyncPullQuerySchema.parse({})).toEqual({ limit: 50 });
      expect(SyncPullQuerySchema.parse({ cursor: "abc", limit: "100" })).toEqual({
        cursor: "abc",
        limit: 100,
      });
      expect(SyncPullQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
      expect(SyncPullQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
      expect(SyncPullQuerySchema.safeParse({ cursor: "" }).success).toBe(false);
    });

    it("validates pull items, response data, and envelope", () => {
      const item = SyncPullItemSchema.parse({
        entityType: "annotation",
        entityPublicId: ENTITY_ID,
        operationType: "delete",
        revision: 5,
        updatedAt: NOW,
        deletedAt: NOW,
        data: null,
      });
      expect(item.operationType).toBe("delete");

      const data = SyncPullResponseDataSchema.parse({
        items: [item],
        nextCursor: "eyJ2IjoxLCJ3YXRlcm1hcmtzIjp7fX0",
        hasMore: false,
        serverTime: NOW,
      });
      expect(data.hasMore).toBe(false);

      const env = SyncPullResponseEnvelopeSchema.parse({
        data,
        meta: { requestId: REQ_ID },
      });
      expect(env.data.items).toHaveLength(1);
    });
  });

  describe("conflict & status schemas", () => {
    const baseConflict = {
      conflictId: CONFLICT_ID,
      entityType: "annotation",
      entityPublicId: ENTITY_ID,
      status: "open",
      serverSnapshot: { note: "server version" },
      clientPayload: { note: "device version" },
      serverRevision: 4,
      baseRevision: 2,
      deviceId: "device-web-1",
      createdAt: NOW,
    };

    it("validates open and resolved conflict objects", () => {
      expect(SyncConflictSchema.parse(baseConflict).status).toBe("open");
      expect(
        SyncConflictSchema.parse({
          ...baseConflict,
          status: "resolved",
          resolvedAt: NOW,
          resolution: "manual_merge",
        }).resolution,
      ).toBe("manual_merge");
      expect(SyncConflictSchema.safeParse({ ...baseConflict, entityType: "book" }).success).toBe(
        false,
      );
    });

    it("validates conflict resolve request and requires mergedPayload for manual_merge", () => {
      expect(
        SyncConflictResolveRequestSchema.parse({
          choice: "keep_server",
          expectedServerRevision: 4,
        }).choice,
      ).toBe("keep_server");

      expect(
        SyncConflictResolveRequestSchema.safeParse({
          choice: "manual_merge",
          expectedServerRevision: 4,
        }).success,
      ).toBe(false);

      expect(
        SyncConflictResolveRequestSchema.parse({
          choice: "manual_merge",
          expectedServerRevision: 4,
          mergedPayload: { note: "combined version" },
        }).mergedPayload,
      ).toEqual({ note: "combined version" });
    });

    it("validates conflict list, resolve, and status response envelopes", () => {
      const listEnv = SyncConflictListEnvelopeSchema.parse({
        data: [baseConflict],
        meta: { requestId: REQ_ID, nextCursor: null },
      });
      expect(listEnv.data).toHaveLength(1);

      const resolveEnv = SyncConflictResolveEnvelopeSchema.parse({
        data: {
          ...baseConflict,
          status: "resolved",
          resolvedAt: NOW,
          resolution: "keep_device",
        },
        meta: { requestId: REQ_ID },
      });
      expect(resolveEnv.data.status).toBe("resolved");

      const statusEnv = SyncStatusResponseEnvelopeSchema.parse({
        data: {
          serverTime: NOW,
          openConflictCount: 1,
          lastAppliedAt: NOW,
          serverSchemaVersion: 1,
        },
        meta: { requestId: REQ_ID },
      });
      expect(statusEnv.data.openConflictCount).toBe(1);
    });
  });
});
