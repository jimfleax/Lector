import type { DevicePlatform } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface SessionDoc {
  _id: Types.ObjectId;
  publicId: string;
  tokenHash: string;
  userId: Types.ObjectId;
  platform: DevicePlatform;
  sessionVersion: number;
  deviceLabel?: string;
  issuedAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt?: Date;
}

export const sessionSchema = new Schema<SessionDoc>(
  {
    publicId: { type: String, required: true, unique: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    platform: { type: String, enum: ["web", "desktop"], required: true },
    sessionVersion: { type: Number, required: true, default: 1 },
    deviceLabel: { type: String, maxlength: 64 },
    issuedAt: { type: Date, required: true },
    lastUsedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
  },
  {
    collection: "sessions",
    timestamps: false,
  },
);

sessionSchema.index({ userId: 1, expiresAt: 1 }, { name: "idx_sessions_user_expires" });

export const SessionModel: Model<SessionDoc> =
  (mongoose.models.Session as Model<SessionDoc> | undefined) ??
  mongoose.model<SessionDoc>("Session", sessionSchema);
