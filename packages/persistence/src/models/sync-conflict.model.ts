import {
  SYNC_CONFLICT_RESOLUTION_CHOICES,
  type SyncConflictResolutionChoice,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/** Matches ADR 0012 and SYNC_CONFLICT_RESOLVED_RETENTION_DAYS (180 days) in @lector/application. */
export const SYNC_CONFLICT_RESOLVED_TTL_MS = 180 * 24 * 60 * 60 * 1000;

export type SyncConflictEntityType = "annotation" | "vocabulary_entry";
export type SyncConflictStatus = "open" | "resolved";

export interface SyncConflictDoc {
  _id: Types.ObjectId;
  conflictId: string;
  ownerId: string;
  entityType: SyncConflictEntityType;
  entityPublicId: string;
  status: SyncConflictStatus;
  serverSnapshot: Record<string, unknown>;
  clientPayload: Record<string, unknown>;
  serverRevision: number;
  baseRevision?: number | null;
  deviceId?: string | null;
  createdAt: Date;
  resolvedAt?: Date | null;
  resolution?: SyncConflictResolutionChoice | null;
  /** Unset/null for open conflicts so MongoDB TTL never expires unresolved conflicts. */
  expiresAt?: Date | null;
  schemaVersion: number;
}

export const syncConflictSchema = new Schema<SyncConflictDoc>(
  {
    conflictId: { type: String, required: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    entityType: {
      type: String,
      enum: ["annotation", "vocabulary_entry"],
      required: true,
    },
    entityPublicId: { type: String, required: true, maxlength: 256 },
    status: { type: String, enum: ["open", "resolved"], required: true, default: "open" },
    serverSnapshot: { type: Schema.Types.Mixed, required: true, default: {} },
    clientPayload: { type: Schema.Types.Mixed, required: true, default: {} },
    serverRevision: { type: Number, required: true, min: 0 },
    baseRevision: { type: Number, min: 0, default: null },
    deviceId: { type: String, maxlength: 128, default: null },
    createdAt: { type: Date, required: true },
    resolvedAt: { type: Date, default: null },
    resolution: {
      type: String,
      enum: [...SYNC_CONFLICT_RESOLUTION_CHOICES, null],
      default: null,
    },
    expiresAt: { type: Date, default: null },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "sync_conflicts",
    timestamps: false,
  },
);

syncConflictSchema.index(
  { ownerId: 1, conflictId: 1 },
  { unique: true, name: "uniq_sync_conflicts_owner_conflict_id" },
);
syncConflictSchema.index(
  { ownerId: 1, status: 1, createdAt: -1 },
  { name: "idx_sync_conflicts_owner_status_created" },
);
syncConflictSchema.index(
  { ownerId: 1, entityType: 1, entityPublicId: 1 },
  { name: "idx_sync_conflicts_owner_entity" },
);
syncConflictSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "ttl_sync_conflicts_expires_at" },
);

export const SyncConflictModel: Model<SyncConflictDoc> =
  (mongoose.models.SyncConflict as Model<SyncConflictDoc> | undefined) ??
  mongoose.model<SyncConflictDoc>("SyncConflict", syncConflictSchema);
