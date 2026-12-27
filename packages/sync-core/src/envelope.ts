/**
 * @lector/sync-core — Unified SyncOperation envelope, validation, and state transitions.
 *
 * RULE: Pure module — zero node, framework, database, browser, or app imports.
 */

import {
  isOutboxOperationStatus,
  isSyncEntityType,
  isSyncOperationType,
  type OutboxOperationStatus,
  type PublicId,
  type SyncEntityType,
  type SyncOperationType,
  type ValidationResult,
} from "@lector/domain";

export interface SyncOperation<TPayload = unknown> {
  readonly operationId: PublicId;
  readonly deviceId: string;
  readonly sequence: number;
  readonly entityType: SyncEntityType;
  readonly entityPublicId: PublicId;
  readonly operationType: SyncOperationType;
  readonly baseRevision?: number | null | undefined;
  readonly payload: TPayload;
  readonly createdAt: string;
  readonly status: OutboxOperationStatus;
  readonly retryCount: number;
  readonly lastAttemptAt?: string | undefined;
  readonly nextRetryAt?: string | undefined;
  readonly errorCode?: string | undefined;
}

const ALLOWED_TRANSITIONS: Readonly<
  Record<OutboxOperationStatus, readonly OutboxOperationStatus[]>
> = {
  pending: ["in_flight", "failed_permanent"],
  in_flight: ["pending", "acknowledged", "conflict", "failed_permanent"],
  conflict: ["acknowledged"],
  acknowledged: [],
  failed_permanent: [],
};

export function canTransitionOutboxStatus(
  from: OutboxOperationStatus,
  to: OutboxOperationStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface OutboxStatusPatch {
  readonly retryCount?: number | undefined;
  readonly lastAttemptAt?: string | undefined;
  readonly nextRetryAt?: string | undefined;
  readonly errorCode?: string | undefined;
}

export function transitionOutboxStatus<TPayload>(
  op: SyncOperation<TPayload>,
  nextStatus: OutboxOperationStatus,
  patch: OutboxStatusPatch = {},
): SyncOperation<TPayload> {
  if (!canTransitionOutboxStatus(op.status, nextStatus)) {
    throw new Error(`Invalid outbox status transition: ${op.status} -> ${nextStatus}`);
  }
  return {
    ...op,
    status: nextStatus,
    ...(patch.retryCount !== undefined ? { retryCount: patch.retryCount } : {}),
    ...(patch.lastAttemptAt !== undefined ? { lastAttemptAt: patch.lastAttemptAt } : {}),
    ...(patch.nextRetryAt !== undefined ? { nextRetryAt: patch.nextRetryAt } : {}),
    ...(patch.errorCode !== undefined ? { errorCode: patch.errorCode } : {}),
  };
}

/**
 * Transitions an in-flight operation back to pending for retry while preserving
 * its original `operationId`, `deviceId`, `sequence`, and `payload`.
 */
export function prepareRetryOperation<TPayload>(
  op: SyncOperation<TPayload>,
  nextRetryAt: string,
  errorCode?: string | undefined,
): SyncOperation<TPayload> {
  return transitionOutboxStatus(op, "pending", {
    retryCount: op.retryCount + 1,
    nextRetryAt,
    ...(errorCode !== undefined ? { errorCode } : {}),
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  return Number.isFinite(Date.parse(value));
}

export function validateSyncOperation<TPayload>(
  op: SyncOperation<TPayload>,
): ValidationResult<SyncOperation<TPayload>> {
  if (!isNonEmptyString(op.operationId)) {
    return { ok: false, reason: "operationId must be a non-empty string" };
  }
  if (!isNonEmptyString(op.deviceId)) {
    return { ok: false, reason: "deviceId must be a non-empty string" };
  }
  if (!Number.isInteger(op.sequence) || op.sequence < 1) {
    return { ok: false, reason: "sequence must be an integer >= 1" };
  }
  if (!isSyncEntityType(op.entityType)) {
    return { ok: false, reason: `Unsupported entityType: ${String(op.entityType)}` };
  }
  if (!isNonEmptyString(op.entityPublicId)) {
    return { ok: false, reason: "entityPublicId must be a non-empty string" };
  }
  if (!isSyncOperationType(op.operationType)) {
    return { ok: false, reason: `Unsupported operationType: ${String(op.operationType)}` };
  }
  if (
    op.baseRevision !== undefined &&
    op.baseRevision !== null &&
    (!Number.isInteger(op.baseRevision) || op.baseRevision < 0)
  ) {
    return { ok: false, reason: "baseRevision must be a non-negative integer or null" };
  }
  if (!isValidIsoTimestamp(op.createdAt)) {
    return { ok: false, reason: "createdAt must be a valid ISO-8601 timestamp" };
  }
  if (!isOutboxOperationStatus(op.status)) {
    return { ok: false, reason: `Unsupported status: ${String(op.status)}` };
  }
  if (!Number.isInteger(op.retryCount) || op.retryCount < 0) {
    return { ok: false, reason: "retryCount must be a non-negative integer" };
  }
  if (op.lastAttemptAt !== undefined && !isValidIsoTimestamp(op.lastAttemptAt)) {
    return { ok: false, reason: "lastAttemptAt must be a valid ISO-8601 timestamp" };
  }
  if (op.nextRetryAt !== undefined && !isValidIsoTimestamp(op.nextRetryAt)) {
    return { ok: false, reason: "nextRetryAt must be a valid ISO-8601 timestamp" };
  }
  return { ok: true, value: op };
}
