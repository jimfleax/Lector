import mongoose, { Schema, type Model, type Types } from "mongoose";

export type MigrationStatus = "running" | "applied" | "failed";

export interface MigrationHistoryDoc {
  _id: Types.ObjectId;
  migrationId: string;
  checksum: string;
  startedAt: Date;
  finishedAt?: Date;
  status: MigrationStatus;
  operatorRef: string;
  errorCode?: string;
}

export const migrationHistorySchema = new Schema<MigrationHistoryDoc>(
  {
    migrationId: { type: String, required: true, unique: true, index: true },
    checksum: { type: String, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date },
    status: { type: String, enum: ["running", "applied", "failed"], required: true },
    operatorRef: { type: String, required: true, maxlength: 120 },
    errorCode: { type: String, maxlength: 120 },
  },
  {
    collection: "migration_history",
    timestamps: false,
  },
);

export const MigrationHistoryModel: Model<MigrationHistoryDoc> =
  (mongoose.models.MigrationHistory as Model<MigrationHistoryDoc> | undefined) ??
  mongoose.model<MigrationHistoryDoc>("MigrationHistory", migrationHistorySchema);
