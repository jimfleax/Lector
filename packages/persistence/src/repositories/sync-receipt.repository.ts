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
  readonly appliedAt: Date;
  readonly expiresAt?: Date;
  readonly schemaVersion?: number;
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

  async findLastAppliedAt(ownerId: PublicId): Promise<Date | null> {
    const doc = await SyncReceiptModel.findOne({ ownerId }, { appliedAt: 1 })
      .sort({ appliedAt: -1 })
      .lean<Pick<SyncReceiptDoc, "appliedAt">>()
      .exec();
    return doc === null ? null : new Date(doc.appliedAt.getTime());
  }
}
