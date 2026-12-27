/**
 * @lector/domain — Offline sync entities, status enums, progress winner, and conflict classification.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import { isDeleted } from "./annotations.js";
import type { PublicId } from "./library.js";

/** Closed set of entity types supported by the offline sync protocol. */
export const SYNC_ENTITY_TYPES = [
  "book",
  "book_preferences",
  "collection",
  "collection_membership",
  "reading_progress",
  "annotation",
  "vocabulary_entry",
  "reading_goal",
  "reading_session",
] as const;
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];

export const SYNC_OPERATION_TYPES = ["create", "update", "delete", "checkpoint"] as const;
export type SyncOperationType = (typeof SYNC_OPERATION_TYPES)[number];

export const OUTBOX_OPERATION_STATUSES = [
  "pending",
  "in_flight",
  "acknowledged",
  "conflict",
  "failed_permanent",
] as const;
export type OutboxOperationStatus = (typeof OUTBOX_OPERATION_STATUSES)[number];

export const OFFLINE_BINARY_STATUSES = [
  "downloaded",
  "downloading",
  "partial",
  "evicted",
  "missing",
  "failed",
] as const;
export type OfflineBinaryStatus = (typeof OFFLINE_BINARY_STATUSES)[number];

export const SYNC_CONFLICT_RESOLUTION_CHOICES = [
  "keep_server",
  "keep_device",
  "manual_merge",
] as const;
export type SyncConflictResolutionChoice = (typeof SYNC_CONFLICT_RESOLUTION_CHOICES)[number];

export const MAX_CLIENT_CLOCK_SKEW_MS = 5 * 60 * 1000;

export function isSyncEntityType(value: string): value is SyncEntityType {
  return (SYNC_ENTITY_TYPES as readonly string[]).includes(value);
}

export function isSyncOperationType(value: string): value is SyncOperationType {
  return (SYNC_OPERATION_TYPES as readonly string[]).includes(value);
}

export function isOutboxOperationStatus(value: string): value is OutboxOperationStatus {
  return (OUTBOX_OPERATION_STATUSES as readonly string[]).includes(value);
}

export function isOfflineBinaryStatus(value: string): value is OfflineBinaryStatus {
  return (OFFLINE_BINARY_STATUSES as readonly string[]).includes(value);
}

export function isSyncConflictResolutionChoice(
  value: string,
): value is SyncConflictResolutionChoice {
  return (SYNC_CONFLICT_RESOLUTION_CHOICES as readonly string[]).includes(value);
}

export interface ProgressCandidate {
  readonly bookId: PublicId;
  readonly sourceDeviceId?: string | undefined;
  readonly sequence: number;
  readonly clientUpdatedAt: Date;
  readonly receivedAt: Date;
}

export type ProgressWinner = "existing" | "incoming";

/**
 * Deterministic latest-accepted policy for reading progress.
 * - Same `sourceDeviceId` with older/equal `sequence` is an idempotent no-op.
 * - Cross-device updates prefer later server `receivedAt`.
 * - Ties break by `(min(clientUpdatedAt, serverNow + 5m), sequence, bookId)`.
 */
export function resolveProgressWinner(
  existing: ProgressCandidate | null | undefined,
  incoming: ProgressCandidate,
  serverNow: Date,
): ProgressWinner {
  if (existing === null || existing === undefined) {
    return "incoming";
  }

  if (
    existing.sourceDeviceId !== undefined &&
    incoming.sourceDeviceId !== undefined &&
    existing.sourceDeviceId === incoming.sourceDeviceId
  ) {
    return incoming.sequence > existing.sequence ? "incoming" : "existing";
  }

  const existingReceivedMs = existing.receivedAt.getTime();
  const incomingReceivedMs = incoming.receivedAt.getTime();
  if (Number.isFinite(existingReceivedMs) && Number.isFinite(incomingReceivedMs)) {
    if (incomingReceivedMs > existingReceivedMs) return "incoming";
    if (incomingReceivedMs < existingReceivedMs) return "existing";
  } else if (Number.isFinite(incomingReceivedMs)) {
    return "incoming";
  } else if (Number.isFinite(existingReceivedMs)) {
    return "existing";
  }

  const maxClientMs = Number.isFinite(serverNow.getTime())
    ? serverNow.getTime() + MAX_CLIENT_CLOCK_SKEW_MS
    : Number.POSITIVE_INFINITY;

  const existingClientMs = Number.isFinite(existing.clientUpdatedAt.getTime())
    ? Math.min(existing.clientUpdatedAt.getTime(), maxClientMs)
    : Number.NEGATIVE_INFINITY;
  const incomingClientMs = Number.isFinite(incoming.clientUpdatedAt.getTime())
    ? Math.min(incoming.clientUpdatedAt.getTime(), maxClientMs)
    : Number.NEGATIVE_INFINITY;

  if (incomingClientMs > existingClientMs) return "incoming";
  if (incomingClientMs < existingClientMs) return "existing";

  if (incoming.sequence > existing.sequence) return "incoming";
  if (incoming.sequence < existing.sequence) return "existing";

  return incoming.bookId > existing.bookId ? "incoming" : "existing";
}

export type NoteConflictKind =
  "apply" | "stale_revision" | "tombstone_edit" | "edit_tombstone" | "already_deleted";

export interface NoteConflictInput {
  readonly existingRevision: number | null;
  readonly existingDeletedAt?: Date | null | undefined;
  readonly operationType: SyncOperationType;
  readonly baseRevision?: number | null | undefined;
}

export interface NoteConflictClassification {
  readonly conflict: boolean;
  readonly kind: NoteConflictKind;
}

/**
 * Classifies whether a revisioned note mutation (annotation / vocabulary_entry)
 * can apply cleanly or must be preserved as a conflict.
 */
export function classifyNoteConflict(input: NoteConflictInput): NoteConflictClassification {
  if (input.existingRevision === null) {
    return { conflict: false, kind: "apply" };
  }

  const existingIsDeleted = isDeleted({ deletedAt: input.existingDeletedAt });

  if (input.operationType === "delete") {
    if (existingIsDeleted) {
      return { conflict: false, kind: "already_deleted" };
    }
    if (
      input.baseRevision !== undefined &&
      input.baseRevision !== null &&
      input.baseRevision !== input.existingRevision
    ) {
      return { conflict: true, kind: "edit_tombstone" };
    }
    return { conflict: false, kind: "apply" };
  }

  if (existingIsDeleted) {
    return { conflict: true, kind: "tombstone_edit" };
  }

  if (
    input.baseRevision === undefined ||
    input.baseRevision === null ||
    input.baseRevision !== input.existingRevision
  ) {
    return { conflict: true, kind: "stale_revision" };
  }

  return { conflict: false, kind: "apply" };
}
