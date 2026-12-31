/**
 * @lector/sync-core — Pure port-injected SyncCoordinator.
 *
 * RULE: Zero direct fetch, IndexedDB, OPFS, Electron, or browser-global calls.
 */

import type { PublicId, SyncEntityType, SyncOperationType } from "@lector/domain";
import { computeRetryBackoffMs } from "./backoff.js";
import { prepareRetryOperation, transitionOutboxStatus, type SyncOperation } from "./envelope.js";

export const DEFAULT_PUSH_BATCH_SIZE = 50;
export const DEFAULT_PULL_LIMIT = 50;

export interface SyncOutboxStore {
  listPending(limit: number): Promise<readonly SyncOperation[]>;
  updateOperations(ops: readonly SyncOperation[]): Promise<void>;
  countPending(): Promise<number>;
  /** Optional crash-recovery hook to reset stranded `in_flight` ops back to `pending`. */
  recoverInFlight?(): Promise<number>;
}

export type SyncPushItemOutcome =
  | {
      readonly operationId: PublicId;
      readonly status: "applied" | "duplicate";
      readonly resultRevision?: number | undefined;
    }
  | {
      readonly operationId: PublicId;
      readonly status: "conflict";
      readonly conflictId: PublicId;
    }
  | {
      readonly operationId: PublicId;
      readonly status: "rejected";
      readonly errorCode?: string | undefined;
    };

export type SyncTransportFailureReason = "auth_expired" | "network" | "server_error";

export type SyncPushResult =
  | {
      readonly ok: true;
      readonly outcomes: readonly SyncPushItemOutcome[];
    }
  | {
      readonly ok: false;
      readonly reason: SyncTransportFailureReason;
      readonly status?: number | undefined;
      readonly errorCode?: string | undefined;
    };

export interface SyncPullChange {
  readonly entityType: SyncEntityType;
  readonly entityPublicId: PublicId;
  readonly operationType: SyncOperationType;
  readonly revision?: number | undefined;
  readonly payload: unknown;
  readonly updatedAt: string;
}

export type SyncPullResult =
  | {
      readonly ok: true;
      readonly changes: readonly SyncPullChange[];
      readonly nextCursor: string | null;
      readonly hasMore: boolean;
      readonly serverTime: string;
    }
  | {
      readonly ok: false;
      readonly reason: SyncTransportFailureReason;
      readonly status?: number | undefined;
      readonly errorCode?: string | undefined;
    };

export interface SyncTransportPort {
  push(operations: readonly SyncOperation[]): Promise<SyncPushResult>;
  pull(cursor: string | null, limit: number): Promise<SyncPullResult>;
}

export interface SyncCursorStore {
  getCursor(): Promise<string | null>;
  applyChangesAndSaveCursor(
    changes: readonly SyncPullChange[],
    nextCursor: string | null,
  ): Promise<void>;
}

export type SyncPausedReason = "auth_expired" | null;

export interface SyncCoordinatorState {
  readonly running: boolean;
  readonly pausedReason: SyncPausedReason;
  readonly lastSyncAt: string | null;
  readonly lastErrorCode: string | null;
}

export type SyncCycleResult =
  | {
      readonly status: "ok";
      readonly pushed: number;
      readonly pulled: number;
      readonly hasMore: boolean;
    }
  | {
      readonly status: "paused";
      readonly reason: "auth_expired";
      readonly pushed: number;
      readonly pulled: number;
    }
  | {
      readonly status: "busy";
      readonly pushed: number;
      readonly pulled: number;
    }
  | {
      readonly status: "retry_scheduled";
      readonly pushed: number;
      readonly pulled: number;
      readonly errorCode: string | null;
    };

export interface SyncCoordinatorOptions {
  readonly outbox: SyncOutboxStore;
  readonly cursorStore: SyncCursorStore;
  readonly transport: SyncTransportPort;
  readonly now?: () => Date;
  readonly random?: () => number;
  readonly pushBatchSize?: number;
  readonly pullLimit?: number;
}

function isAuthExpiredFailure(result: {
  readonly reason: SyncTransportFailureReason;
  readonly status?: number | undefined;
}): boolean {
  return result.reason === "auth_expired" || result.status === 401;
}

function isDueForRetry(op: SyncOperation, nowMs: number): boolean {
  if (op.nextRetryAt === undefined) return true;
  const retryMs = Date.parse(op.nextRetryAt);
  if (!Number.isFinite(retryMs)) return true;
  return retryMs <= nowMs;
}

function clearTransientErrorFields(op: SyncOperation): SyncOperation {
  const { errorCode: _errorCode, nextRetryAt: _nextRetryAt, ...clean } = op;
  return clean;
}

export class SyncCoordinator {
  private readonly outbox: SyncOutboxStore;
  private readonly cursorStore: SyncCursorStore;
  private readonly transport: SyncTransportPort;
  private readonly now: () => Date;
  private readonly random: (() => number) | undefined;
  private readonly pushBatchSize: number;
  private readonly pullLimit: number;

  private running = false;
  private inFlightRecovered = false;
  private pausedReason: SyncPausedReason = null;
  private lastSyncAt: string | null = null;
  private lastErrorCode: string | null = null;

  constructor(options: SyncCoordinatorOptions) {
    this.outbox = options.outbox;
    this.cursorStore = options.cursorStore;
    this.transport = options.transport;
    this.now = options.now ?? (() => new Date());
    this.random = options.random;
    this.pushBatchSize = options.pushBatchSize ?? DEFAULT_PUSH_BATCH_SIZE;
    this.pullLimit = options.pullLimit ?? DEFAULT_PULL_LIMIT;
  }

  getState(): SyncCoordinatorState {
    return {
      running: this.running,
      pausedReason: this.pausedReason,
      lastSyncAt: this.lastSyncAt,
      lastErrorCode: this.lastErrorCode,
    };
  }

  pause(reason: "auth_expired"): void {
    this.pausedReason = reason;
  }

  resume(): void {
    this.pausedReason = null;
    this.lastErrorCode = null;
  }

  async syncOnce(): Promise<SyncCycleResult> {
    if (this.running) {
      return { status: "busy", pushed: 0, pulled: 0 };
    }
    if (this.pausedReason !== null) {
      return { status: "paused", reason: this.pausedReason, pushed: 0, pulled: 0 };
    }

    this.running = true;
    try {
      const cycleNow = this.now();
      const nowMs = cycleNow.getTime();
      const nowIso = cycleNow.toISOString();

      if (!this.inFlightRecovered && typeof this.outbox.recoverInFlight === "function") {
        await this.outbox.recoverInFlight();
        this.inFlightRecovered = true;
      }

      let pushed = 0;
      const pendingOps = await this.outbox.listPending(this.pushBatchSize);
      const dueOps = pendingOps.filter((op) => isDueForRetry(op, nowMs));

      if (dueOps.length > 0) {
        const inFlightOps = dueOps.map((op) =>
          transitionOutboxStatus(op, "in_flight", { lastAttemptAt: nowIso }),
        );
        await this.outbox.updateOperations(inFlightOps);

        const pushResult = await this.transport.push(inFlightOps);
        if (!pushResult.ok) {
          if (isAuthExpiredFailure(pushResult)) {
            this.pausedReason = "auth_expired";
            this.lastErrorCode = pushResult.errorCode ?? "UNAUTHENTICATED";
            const restoredOps = inFlightOps.map((op) => transitionOutboxStatus(op, "pending"));
            await this.outbox.updateOperations(restoredOps);
            return { status: "paused", reason: "auth_expired", pushed: 0, pulled: 0 };
          }

          this.lastErrorCode = pushResult.errorCode ?? pushResult.reason;
          const retryOps = inFlightOps.map((op) => {
            const delayMs = computeRetryBackoffMs(op.retryCount, this.random);
            const nextRetryAt = new Date(nowMs + delayMs).toISOString();
            return prepareRetryOperation(op, nextRetryAt, this.lastErrorCode ?? undefined);
          });
          await this.outbox.updateOperations(retryOps);
          return {
            status: "retry_scheduled",
            pushed: 0,
            pulled: 0,
            errorCode: this.lastErrorCode,
          };
        }

        const outcomeById = new Map<PublicId, SyncPushItemOutcome>(
          pushResult.outcomes.map((outcome) => [outcome.operationId, outcome]),
        );

        const updatedOps: SyncOperation[] = [];
        for (const op of inFlightOps) {
          const outcome = outcomeById.get(op.operationId);
          if (outcome === undefined) {
            const delayMs = computeRetryBackoffMs(op.retryCount, this.random);
            const nextRetryAt = new Date(nowMs + delayMs).toISOString();
            updatedOps.push(prepareRetryOperation(op, nextRetryAt, "MISSING_PUSH_OUTCOME"));
            continue;
          }
          if (outcome.status === "applied" || outcome.status === "duplicate") {
            updatedOps.push(clearTransientErrorFields(transitionOutboxStatus(op, "acknowledged")));
            pushed += 1;
          } else if (outcome.status === "conflict") {
            updatedOps.push(clearTransientErrorFields(transitionOutboxStatus(op, "conflict")));
            pushed += 1;
          } else if (outcome.status === "rejected") {
            const baseOp = clearTransientErrorFields(op);
            updatedOps.push(
              transitionOutboxStatus(
                baseOp,
                "failed_permanent",
                outcome.errorCode !== undefined ? { errorCode: outcome.errorCode } : {},
              ),
            );
            pushed += 1;
          }
        }
        await this.outbox.updateOperations(updatedOps);
      }

      const cursor = await this.cursorStore.getCursor();
      const pullResult = await this.transport.pull(cursor, this.pullLimit);
      if (!pullResult.ok) {
        if (isAuthExpiredFailure(pullResult)) {
          this.pausedReason = "auth_expired";
          this.lastErrorCode = pullResult.errorCode ?? "UNAUTHENTICATED";
          return { status: "paused", reason: "auth_expired", pushed, pulled: 0 };
        }
        this.lastErrorCode = pullResult.errorCode ?? pullResult.reason;
        return {
          status: "retry_scheduled",
          pushed,
          pulled: 0,
          errorCode: this.lastErrorCode,
        };
      }

      await this.cursorStore.applyChangesAndSaveCursor(pullResult.changes, pullResult.nextCursor);
      this.lastSyncAt = pullResult.serverTime;
      this.lastErrorCode = null;

      return {
        status: "ok",
        pushed,
        pulled: pullResult.changes.length,
        hasMore: pullResult.hasMore,
      };
    } finally {
      this.running = false;
    }
  }
}
