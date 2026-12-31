import { describe, expect, it, vi } from "vitest";
import {
  SyncCoordinator,
  computeRetryBackoffMs,
  prepareRetryOperation,
  transitionOutboxStatus,
  validateSyncOperation,
  type SyncCursorStore,
  type SyncOperation,
  type SyncOutboxStore,
  type SyncTransportPort,
} from "./index.js";

function makeOp(overrides: Partial<SyncOperation> = {}): SyncOperation {
  return {
    operationId: "op-uuid-1",
    deviceId: "dev-1",
    sequence: 1,
    entityType: "annotation",
    entityPublicId: "note-uuid-1",
    operationType: "create",
    baseRevision: null,
    payload: { note: "hello" },
    createdAt: "2026-12-27T12:00:00.000Z",
    status: "pending",
    retryCount: 0,
    ...overrides,
  };
}

class MemoryOutbox implements SyncOutboxStore {
  ops: Map<string, SyncOperation>;
  recoverInFlight?: () => Promise<number>;
  constructor(initial: readonly SyncOperation[] = []) {
    this.ops = new Map(initial.map((op) => [op.operationId, op]));
  }
  async listPending(limit: number): Promise<readonly SyncOperation[]> {
    return Array.from(this.ops.values())
      .filter((op) => op.status === "pending")
      .sort((a, b) => a.sequence - b.sequence)
      .slice(0, limit);
  }
  async updateOperations(ops: readonly SyncOperation[]): Promise<void> {
    for (const op of ops) {
      this.ops.set(op.operationId, op);
    }
  }
  async countPending(): Promise<number> {
    return Array.from(this.ops.values()).filter((op) => op.status === "pending").length;
  }
}

class MemoryCursorStore implements SyncCursorStore {
  cursor: string | null = null;
  applied: unknown[] = [];
  async getCursor(): Promise<string | null> {
    return this.cursor;
  }
  async applyChangesAndSaveCursor(
    changes: readonly unknown[],
    nextCursor: string | null,
  ): Promise<void> {
    this.applied.push(...changes);
    this.cursor = nextCursor;
  }
}

describe("validateSyncOperation", () => {
  it("accepts a valid SyncOperation envelope", () => {
    const op = makeOp();
    expect(validateSyncOperation(op)).toEqual({ ok: true, value: op });
  });

  it("rejects invalid sequence, retryCount, entityType, and createdAt", () => {
    expect(validateSyncOperation(makeOp({ sequence: 0 })).ok).toBe(false);
    expect(validateSyncOperation(makeOp({ retryCount: -1 })).ok).toBe(false);
    expect(
      validateSyncOperation(makeOp({ entityType: "bad" as SyncOperation["entityType"] })).ok,
    ).toBe(false);
    expect(validateSyncOperation(makeOp({ createdAt: "not-a-date" })).ok).toBe(false);
  });
});

describe("transitionOutboxStatus and retry identity", () => {
  it("preserves operationId when preparing a retry", () => {
    const original = makeOp({ operationId: "stable-op-id", status: "in_flight", retryCount: 1 });
    const retried = prepareRetryOperation(original, "2026-12-27T12:00:05.000Z", "NETWORK_ERROR");
    expect(retried.operationId).toBe("stable-op-id");
    expect(retried.status).toBe("pending");
    expect(retried.retryCount).toBe(2);
    expect(retried.nextRetryAt).toBe("2026-12-27T12:00:05.000Z");
    expect(retried.errorCode).toBe("NETWORK_ERROR");
  });

  it("allows valid transitions and rejects invalid terminal transitions", () => {
    const inFlight = transitionOutboxStatus(makeOp(), "in_flight");
    expect(inFlight.status).toBe("in_flight");
    const acked = transitionOutboxStatus(inFlight, "acknowledged");
    expect(acked.status).toBe("acknowledged");
    expect(() => transitionOutboxStatus(acked, "pending")).toThrow();
  });
});

describe("computeRetryBackoffMs", () => {
  it("caps base delay at 60_000ms and applies [0.75..1.25] jitter", () => {
    expect(computeRetryBackoffMs(0, () => 0)).toBe(750);
    expect(computeRetryBackoffMs(0, () => 0.5)).toBe(1000);
    expect(computeRetryBackoffMs(0, () => 1)).toBe(1250);

    // Exponent capped at 6 -> 1000 * 2^6 = 64000 -> capped at 60000
    expect(computeRetryBackoffMs(6, () => 0)).toBe(45_000);
    expect(computeRetryBackoffMs(12, () => 1)).toBe(75_000);
    expect(computeRetryBackoffMs(6, () => 0.5)).toBe(60_000);
  });
});

describe("SyncCoordinator", () => {
  it("acknowledges applied/duplicate ops, marks conflicts, and persists cursor after pull", async () => {
    const outbox = new MemoryOutbox([
      makeOp({ operationId: "op-1", sequence: 1 }),
      makeOp({ operationId: "op-2", sequence: 2 }),
      makeOp({ operationId: "op-3", sequence: 3 }),
    ]);
    const cursorStore = new MemoryCursorStore();
    const transport: SyncTransportPort = {
      push: vi.fn(async () => ({
        ok: true as const,
        outcomes: [
          { operationId: "op-1", status: "applied" as const, resultRevision: 1 },
          { operationId: "op-2", status: "duplicate" as const, resultRevision: 1 },
          { operationId: "op-3", status: "conflict" as const, conflictId: "cf-1" },
        ],
      })),
      pull: vi.fn(async () => ({
        ok: true as const,
        changes: [
          {
            entityType: "annotation" as const,
            entityPublicId: "note-uuid-2",
            operationType: "create" as const,
            revision: 1,
            payload: { note: "from-device-2" },
            updatedAt: "2026-12-27T12:00:01.000Z",
          },
        ],
        nextCursor: "cursor-v1",
        hasMore: false,
        serverTime: "2026-12-27T12:00:02.000Z",
      })),
    };

    const coordinator = new SyncCoordinator({
      outbox,
      cursorStore,
      transport,
      now: () => new Date("2026-12-27T12:00:02.000Z"),
    });

    const result = await coordinator.syncOnce();
    expect(result).toEqual({ status: "ok", pushed: 3, pulled: 1, hasMore: false });
    expect(outbox.ops.get("op-1")?.status).toBe("acknowledged");
    expect(outbox.ops.get("op-2")?.status).toBe("acknowledged");
    expect(outbox.ops.get("op-3")?.status).toBe("conflict");
    expect(cursorStore.cursor).toBe("cursor-v1");
    expect(cursorStore.applied).toHaveLength(1);
  });

  it("pauses on 401/auth_expired, resets in_flight -> pending without bumping retryCount, and preserves outbox", async () => {
    const outbox = new MemoryOutbox([makeOp({ operationId: "op-auth-1", retryCount: 0 })]);
    const cursorStore = new MemoryCursorStore();
    const transport: SyncTransportPort = {
      push: vi.fn(async () => ({
        ok: false as const,
        reason: "auth_expired" as const,
        status: 401,
        errorCode: "UNAUTHENTICATED",
      })),
      pull: vi.fn(),
    };

    const coordinator = new SyncCoordinator({
      outbox,
      cursorStore,
      transport,
      now: () => new Date("2026-12-27T12:00:02.000Z"),
    });

    const result = await coordinator.syncOnce();
    expect(result).toEqual({
      status: "paused",
      reason: "auth_expired",
      pushed: 0,
      pulled: 0,
    });
    expect(coordinator.getState().pausedReason).toBe("auth_expired");
    const preserved = outbox.ops.get("op-auth-1");
    expect(preserved?.status).toBe("pending");
    expect(preserved?.retryCount).toBe(0);
    expect(preserved?.operationId).toBe("op-auth-1");
    expect(transport.pull).not.toHaveBeenCalled();

    // Subsequent syncOnce is a no-op while paused
    const skipped = await coordinator.syncOnce();
    expect(skipped.status).toBe("paused");
    expect(transport.push).toHaveBeenCalledTimes(1);

    // Resume clears pausedReason
    coordinator.resume();
    expect(coordinator.getState().pausedReason).toBeNull();
  });

  it("keeps operationId and schedules bounded backoff on transient network error", async () => {
    const outbox = new MemoryOutbox([makeOp({ operationId: "op-retry-1", retryCount: 0 })]);
    const cursorStore = new MemoryCursorStore();
    const transport: SyncTransportPort = {
      push: vi.fn(async () => ({
        ok: false as const,
        reason: "network" as const,
        errorCode: "NETWORK_ERROR",
      })),
      pull: vi.fn(),
    };

    const coordinator = new SyncCoordinator({
      outbox,
      cursorStore,
      transport,
      now: () => new Date("2026-12-27T12:00:00.000Z"),
      random: () => 0.5,
    });

    const result = await coordinator.syncOnce();
    expect(result.status).toBe("retry_scheduled");
    const updated = outbox.ops.get("op-retry-1");
    expect(updated?.operationId).toBe("op-retry-1");
    expect(updated?.status).toBe("pending");
    expect(updated?.retryCount).toBe(1);
    expect(updated?.nextRetryAt).toBe("2026-12-27T12:00:01.000Z");
  });

  it("C2C-15: clears stale errorCode/nextRetryAt on acknowledged and conflict outcomes and calls recoverInFlight once", async () => {
    const outbox = new MemoryOutbox([
      makeOp({
        operationId: "op-ack",
        sequence: 1,
        errorCode: "NETWORK_ERROR",
        nextRetryAt: "2026-12-27T11:59:00.000Z",
      }),
      makeOp({
        operationId: "op-conflict",
        sequence: 2,
        errorCode: "TIMEOUT",
        nextRetryAt: "2026-12-27T11:59:00.000Z",
      }),
    ]);
    const recoverInFlight = vi.fn(async () => 1);
    outbox.recoverInFlight = recoverInFlight;

    const cursorStore = new MemoryCursorStore();
    const transport: SyncTransportPort = {
      push: vi.fn(async () => ({
        ok: true as const,
        outcomes: [
          { operationId: "op-ack", status: "applied" as const, resultRevision: 2 },
          { operationId: "op-conflict", status: "conflict" as const, conflictId: "cf-9" },
        ],
      })),
      pull: vi.fn(async () => ({
        ok: true as const,
        changes: [],
        nextCursor: null,
        hasMore: false,
        serverTime: "2026-12-27T12:00:02.000Z",
      })),
    };

    const coordinator = new SyncCoordinator({
      outbox,
      cursorStore,
      transport,
      now: () => new Date("2026-12-27T12:00:02.000Z"),
    });

    await coordinator.syncOnce();
    await coordinator.syncOnce();

    expect(recoverInFlight).toHaveBeenCalledTimes(1);
    const acked = outbox.ops.get("op-ack");
    expect(acked?.status).toBe("acknowledged");
    expect(acked?.errorCode).toBeUndefined();
    expect(acked?.nextRetryAt).toBeUndefined();
    const conflicted = outbox.ops.get("op-conflict");
    expect(conflicted?.status).toBe("conflict");
    expect(conflicted?.errorCode).toBeUndefined();
    expect(conflicted?.nextRetryAt).toBeUndefined();
  });
});
