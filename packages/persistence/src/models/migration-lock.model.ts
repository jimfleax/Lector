import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface MigrationLockDoc {
  _id: Types.ObjectId;
  lockId: string;
  ownerId: string;
  acquiredAt: Date;
  expiresAt: Date;
}

export const migrationLockSchema = new Schema<MigrationLockDoc>(
  {
    lockId: { type: String, required: true, unique: true, index: true },
    ownerId: { type: String, required: true },
    acquiredAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: "migration_locks",
    timestamps: false,
  },
);

export const MigrationLockModel: Model<MigrationLockDoc> =
  (mongoose.models.MigrationLock as Model<MigrationLockDoc> | undefined) ??
  mongoose.model<MigrationLockDoc>("MigrationLock", migrationLockSchema);
