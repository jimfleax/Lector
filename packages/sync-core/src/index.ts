/**
 * @lector/sync-core
 * Shared offline outbox operation envelope, cursor and conflict types (Phase 4).
 */
import type { PublicId } from "@lector/domain";

export type OutboxOperationStatus = "pending" | "syncing" | "acked" | "conflict";

export interface OutboxOperation<TPayload = unknown> {
  readonly operationId: PublicId;
  readonly entityType: string;
  readonly entityId: PublicId;
  readonly baseRevision: number | null;
  readonly createdAt: string;
  readonly status: OutboxOperationStatus;
  readonly payload: TPayload;
}
