import type {
  OfflineBinaryStatus,
  PublicId,
  SyncConflictResolutionChoice,
  SyncEntityType,
  SyncOperationType,
} from "@lector/domain";
import type { CursorPage } from "./library-ports.js";

export type SyncReceiptStatus = "applied" | "conflict" | "rejected" | "duplicate";

export type SyncConflictEntityType = "annotation" | "vocabulary_entry";

export type SyncConflictStatus = "open" | "resolved";

export interface SyncReceiptRecord {
  readonly ownerId: PublicId;
  readonly operationId: PublicId;
  readonly deviceId: string;
  readonly sequence: number;
  readonly entityType: SyncEntityType;
  readonly entityPublicId: PublicId;
  readonly operationType: SyncOperationType;
  readonly status: SyncReceiptStatus;
  readonly resultRevision?: number | undefined;
  readonly conflictId?: PublicId | undefined;
  readonly errorCode?: string | undefined;
  readonly completedAt: Date;
  readonly expiresAt: Date;
}

export interface SyncConflictRecord {
  readonly conflictId: PublicId;
  readonly ownerId: PublicId;
  readonly entityType: SyncConflictEntityType;
  readonly entityPublicId: PublicId;
  readonly operationId: PublicId;
  readonly deviceId: string;
  readonly baseRevision?: number | null | undefined;
  readonly serverRevision: number;
  readonly serverSnapshot: Readonly<Record<string, unknown>>;
  readonly clientPayload: Readonly<Record<string, unknown>>;
  readonly clientCreatedAt: Date;
  readonly status: SyncConflictStatus;
  readonly resolution?: SyncConflictResolutionChoice | undefined;
  readonly resolvedRevision?: number | undefined;
  readonly resolvedAt?: Date | undefined;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly expiresAt?: Date | undefined;
}

export interface SyncReceiptRepository {
  findByOwnerOperation(ownerId: PublicId, operationId: PublicId): Promise<SyncReceiptRecord | null>;
  /** Must throw ConflictError when (ownerId, operationId) already exists. */
  create(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord>;
  getLatestAppliedAt(ownerId: PublicId): Promise<Date | null>;
  /** Optional atomic reservation before mutating state; must throw ConflictError on duplicate (ownerId, operationId). */
  reserve?(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord>;
  /** Optional atomic finalization of a previously reserved pending receipt. */
  finalize?(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord | null>;
  /** Optional release of a pending reservation after a failed mutation so retries can proceed. */
  releasePending?(ownerId: PublicId, operationId: PublicId): Promise<boolean | void>;
  /** Optional atomic takeover of a stale pending reservation (appliedAt <= staleBefore); returns null if not reclaimable. */
  reclaimStalePending?(
    receipt: SyncReceiptRecord,
    staleBefore: Date,
  ): Promise<SyncReceiptRecord | null>;
}

export interface ListSyncConflictsOptions {
  readonly status?: SyncConflictStatus | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface SyncConflictResolvePatch {
  readonly resolution: SyncConflictResolutionChoice;
  readonly resolvedRevision: number;
  readonly resolvedAt: Date;
  readonly updatedAt: Date;
  readonly expiresAt: Date;
}

export interface SyncConflictRepository {
  create(conflict: SyncConflictRecord): Promise<SyncConflictRecord>;
  findByConflictId(ownerId: PublicId, conflictId: PublicId): Promise<SyncConflictRecord | null>;
  listByOwner(
    ownerId: PublicId,
    options?: ListSyncConflictsOptions,
  ): Promise<CursorPage<SyncConflictRecord>>;
  countOpenByOwner(ownerId: PublicId): Promise<number>;
  markResolved(
    ownerId: PublicId,
    conflictId: PublicId,
    patch: SyncConflictResolvePatch,
  ): Promise<SyncConflictRecord | null>;
}

export interface SyncEntityWatermark {
  readonly ts: string;
  readonly id: string;
}

export interface SyncPullEntityChange {
  readonly entityType: SyncEntityType;
  readonly entityPublicId: PublicId;
  readonly operationType: SyncOperationType;
  readonly revision: number;
  readonly updatedAt: Date;
  readonly deletedAt?: Date | null | undefined;
  readonly data: Readonly<Record<string, unknown>> | null;
}

export interface SyncPullRepository {
  /** Returns up to `limit` records strictly after `watermark` sorted ascending by (updatedAt, entityPublicId). */
  listEntityChangesAfter(
    ownerId: PublicId,
    entityType: SyncEntityType,
    watermark: SyncEntityWatermark | null,
    limit: number,
  ): Promise<readonly SyncPullEntityChange[]>;
}

/** Platform-agnostic local metadata store port (web IndexedDB / Electron SQLite). */
export interface LocalMetadataPort {
  getCursor(): Promise<string | null>;
  setCursor(cursor: string | null): Promise<void>;
  applyPullChanges(
    changes: readonly SyncPullEntityChange[],
    nextCursor: string | null,
  ): Promise<void>;
  getLastSyncAt(): Promise<string | null>;
  getDeviceId(): Promise<string>;
}

export interface OfflineBinaryRecord {
  readonly bookId: PublicId;
  readonly status: OfflineBinaryStatus;
  readonly sizeBytes?: number | undefined;
  readonly sha256?: string | undefined;
  readonly verifiedAt?: string | undefined;
}

/** Platform-agnostic offline book binary store port (web OPFS / Electron filesystem). */
export interface OfflineBinaryPort {
  getStatus(bookId: PublicId): Promise<OfflineBinaryRecord | null>;
  has(bookId: PublicId): Promise<boolean>;
  get(bookId: PublicId): Promise<ArrayBuffer | null>;
  put(bookId: PublicId, data: ArrayBuffer, expectedBytes?: number): Promise<OfflineBinaryRecord>;
  remove(bookId: PublicId): Promise<void>;
  listStatuses(): Promise<readonly OfflineBinaryRecord[]>;
}

/** Platform-agnostic connectivity monitor port. */
export interface ConnectivityPort {
  isOnline(): boolean;
  subscribe(listener: (online: boolean) => void): () => void;
}
