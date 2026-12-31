import type { PublicId, SyncEntityType, SyncOperationType } from "@lector/domain";
import {
  SYNC_RECEIPT_DEFAULT_TTL_MS,
  SyncReceiptModel,
  type SyncReceiptDoc,
  type SyncReceiptStatus,
} from "../models/index.js";
import { translatePersistenceError } from "./errors.js";

export interface SyncReceiptRecord {
  readonly ownerId: PublicId;
  readonly operationId: string;
  readonly deviceId: string;
  readonly entityType: SyncEntityType;
  readonly entityPublicId: string;
  readonly operationType: SyncOperationType;
  readonly status: SyncReceiptStatus;
  readonly serverRevision?: number | null;
  readonly conflictId?: string | null;
  readonly reason?: string | null;
  readonly pending?: boolean;
  readonly appliedAt: Date;
  readonly expiresAt: Date;
  readonly schemaVersion: number;
}

export interface CreateSyncReceiptInput {
  readonly ownerId: PublicId;
  readonly operationId: string;
  readonly deviceId: string;
  readonly entityType: SyncEntityType;
  readonly entityPublicId: string;
  readonly operationType: SyncOperationType;
  readonly status: SyncReceiptStatus;
  readonly serverRevision?: number | null;
  readonly conflictId?: string | null;
  readonly reason?: string | null;
  readonly pending?: boolean;
  readonly appliedAt: Date;
  readonly expiresAt?: Date;
  readonly schemaVersion?: number;
}

export interface ReserveSyncReceiptInput {
  readonly ownerId: PublicId;
  readonly operationId: string;
  readonly deviceId: string;
  readonly entityType: SyncEntityType;
  readonly entityPublicId: string;
  readonly operationType: SyncOperationType;
  readonly appliedAt: Date;
  readonly expiresAt?: Date;
  readonly schemaVersion?: number;
}

export interface FinalizeSyncReceiptInput {
  readonly ownerId: PublicId;
  readonly operationId: string;
  readonly status: SyncReceiptStatus;
  readonly serverRevision?: number | null;
  readonly conflictId?: string | null;
  readonly reason?: string | null;
  readonly appliedAt: Date;
  readonly expiresAt?: Date;
}

export function toSyncReceiptRecord(
  doc: Omit<SyncReceiptDoc, "_id"> & { _id?: unknown },
): SyncReceiptRecord {
  const record: {
    ownerId: PublicId;
    operationId: string;
    deviceId: string;
    entityType: SyncEntityType;
    entityPublicId: string;
    operationType: SyncOperationType;
    status: SyncReceiptStatus;
    serverRevision?: number | null;
    conflictId?: string | null;
    reason?: string | null;
    pending?: boolean;
    appliedAt: Date;
    expiresAt: Date;
    schemaVersion: number;
  } = {
    ownerId: doc.ownerId,
    operationId: doc.operationId,
    deviceId: doc.deviceId,
    entityType: doc.entityType,
    entityPublicId: doc.entityPublicId,
    operationType: doc.operationType,
    status: doc.status,
    appliedAt: new Date(doc.appliedAt.getTime()),
    expiresAt: new Date(doc.expiresAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.serverRevision !== undefined) {
    record.serverRevision = doc.serverRevision;
  }
  if (doc.conflictId !== undefined) {
    record.conflictId = doc.conflictId;
  }
  if (doc.reason !== undefined) {
    record.reason = doc.reason;
  }
  if (doc.pending !== undefined) {
    record.pending = doc.pending;
  }
  return record;
}

export class MongoSyncReceiptRepository {
  async findByOperationId(
    ownerId: PublicId,
    operationId: string,
  ): Promise<SyncReceiptRecord | null> {
    const doc = await SyncReceiptModel.findOne({ ownerId, operationId })
      .lean<SyncReceiptDoc>()
      .exec();
    return doc === null ? null : toSyncReceiptRecord(doc);
  }

  async create(input: CreateSyncReceiptInput): Promise<SyncReceiptRecord> {
    const expiresAt =
      input.expiresAt ?? new Date(input.appliedAt.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS);
    const payload: Record<string, unknown> = {
      ownerId: input.ownerId,
      operationId: input.operationId,
      deviceId: input.deviceId,
      entityType: input.entityType,
      entityPublicId: input.entityPublicId,
      operationType: input.operationType,
      status: input.status,
      serverRevision: input.serverRevision ?? null,
      conflictId: input.conflictId ?? null,
      reason: input.reason ?? null,
      pending: input.pending ?? false,
      appliedAt: input.appliedAt,
      expiresAt,
      schemaVersion: input.schemaVersion ?? 1,
    };

    try {
      const created = await SyncReceiptModel.create(payload);
      return toSyncReceiptRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "Sync receipt with this operationId already exists");
    }
  }

  /** Atomically reserves (ownerId, operationId) as pending before mutating state. */
  async reserve(input: ReserveSyncReceiptInput): Promise<SyncReceiptRecord> {
    const expiresAt =
      input.expiresAt ?? new Date(input.appliedAt.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS);
    const payload: Record<string, unknown> = {
      ownerId: input.ownerId,
      operationId: input.operationId,
      deviceId: input.deviceId,
      entityType: input.entityType,
      entityPublicId: input.entityPublicId,
      operationType: input.operationType,
      status: "duplicate",
      serverRevision: null,
      conflictId: null,
      reason: "IN_PROGRESS",
      pending: true,
      appliedAt: input.appliedAt,
      expiresAt,
      schemaVersion: input.schemaVersion ?? 1,
    };

    try {
      const created = await SyncReceiptModel.create(payload);
      return toSyncReceiptRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "Sync receipt with this operationId already exists");
    }
  }

  /** Atomically reclaims a stale pending reservation whose appliedAt is at or before staleBefore. */
  async reclaimStalePending(
    ownerId: PublicId,
    operationId: PublicId,
    staleBefore: Date,
    appliedAt: Date,
    expiresAt: Date,
  ): Promise<SyncReceiptRecord | null> {
    const updated = await SyncReceiptModel.findOneAndUpdate(
      {
        ownerId,
        operationId,
        pending: true,
        appliedAt: { $lte: staleBefore },
      },
      {
        $set: {
          status: "duplicate",
          reason: "IN_PROGRESS",
          pending: true,
          appliedAt,
          expiresAt,
        },
      },
      { returnDocument: "after" },
    )
      .lean<SyncReceiptDoc>()
      .exec();
    return updated === null ? null : toSyncReceiptRecord(updated);
  }

  /** Atomically finalizes a previously reserved pending receipt with its outcome. */
  async finalize(input: FinalizeSyncReceiptInput): Promise<SyncReceiptRecord | null> {
    const expiresAt =
      input.expiresAt ?? new Date(input.appliedAt.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS);
    const updated = await SyncReceiptModel.findOneAndUpdate(
      { ownerId: input.ownerId, operationId: input.operationId, pending: true },
      {
        $set: {
          status: input.status,
          serverRevision: input.serverRevision ?? null,
          conflictId: input.conflictId ?? null,
          reason: input.reason ?? null,
          pending: false,
          appliedAt: input.appliedAt,
          expiresAt,
        },
      },
      { returnDocument: "after" },
    )
      .lean<SyncReceiptDoc>()
      .exec();
    return updated === null ? null : toSyncReceiptRecord(updated);
  }

  /** Deletes a pending reservation so a failed operation can be safely retried. */
  async releasePending(ownerId: PublicId, operationId: string): Promise<boolean> {
    const deleted = await SyncReceiptModel.deleteOne({
      ownerId,
      operationId,
      pending: true,
    }).exec();
    return deleted.deletedCount > 0;
  }

  async findLastAppliedAt(ownerId: PublicId): Promise<Date | null> {
    const doc = await SyncReceiptModel.findOne(
      { ownerId, status: "applied", pending: { $ne: true } },
      { appliedAt: 1 },
    )
      .sort({ appliedAt: -1 })
      .lean<Pick<SyncReceiptDoc, "appliedAt">>()
      .exec();
    return doc === null ? null : new Date(doc.appliedAt.getTime());
  }
}
