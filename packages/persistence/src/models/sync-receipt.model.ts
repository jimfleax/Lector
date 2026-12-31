import {
  SYNC_ENTITY_TYPES,
  SYNC_OPERATION_TYPES,
  type SyncEntityType,
  type SyncOperationType,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export const SYNC_RECEIPT_DEFAULT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export type SyncReceiptStatus = "applied" | "duplicate" | "conflict" | "rejected";

export interface SyncReceiptDoc {
  _id: Types.ObjectId;
  ownerId: string;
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
}

export const syncReceiptSchema = new Schema<SyncReceiptDoc>(
  {
    ownerId: { type: String, required: true, maxlength: 128 },
    operationId: { type: String, required: true, maxlength: 128 },
    deviceId: { type: String, required: true, maxlength: 128 },
    entityType: { type: String, enum: SYNC_ENTITY_TYPES, required: true },
    entityPublicId: { type: String, required: true, maxlength: 256 },
    operationType: { type: String, enum: SYNC_OPERATION_TYPES, required: true },
    status: {
      type: String,
      enum: ["applied", "duplicate", "conflict", "rejected"],
      required: true,
    },
    serverRevision: { type: Number, min: 0, default: null },
    conflictId: { type: String, maxlength: 128, default: null },
    reason: { type: String, maxlength: 256, default: null },
    pending: { type: Boolean, default: false },
    appliedAt: { type: Date, required: true },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + SYNC_RECEIPT_DEFAULT_TTL_MS),
    },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "sync_receipts",
    timestamps: false,
  },
);

syncReceiptSchema.index(
  { ownerId: 1, operationId: 1 },
  { unique: true, name: "uniq_sync_receipts_owner_operation_id" },
);
syncReceiptSchema.index(
  { ownerId: 1, status: 1, appliedAt: -1 },
  { name: "idx_sync_receipts_owner_status_applied" },
);
syncReceiptSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "ttl_sync_receipts_expires_at" },
);

export const SyncReceiptModel: Model<SyncReceiptDoc> =
  (mongoose.models.SyncReceipt as Model<SyncReceiptDoc> | undefined) ??
  mongoose.model<SyncReceiptDoc>("SyncReceipt", syncReceiptSchema);
