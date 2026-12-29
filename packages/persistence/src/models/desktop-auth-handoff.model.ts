import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface DesktopAuthHandoffDoc {
  _id: Types.ObjectId;
  codeHash: string;
  userId: Types.ObjectId;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  deviceName?: string;
  expiresAt: Date;
  createdAt: Date;
}

export const desktopAuthHandoffSchema = new Schema<DesktopAuthHandoffDoc>(
  {
    codeHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    redirectUri: { type: String, required: true },
    state: { type: String, required: true },
    codeChallenge: { type: String, required: true },
    deviceName: { type: String, required: false },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, required: true },
  },
  {
    collection: "desktop_auth_handoffs",
    timestamps: false,
  },
);

desktopAuthHandoffSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "ttl_desktop_auth_handoffs_expires_at" },
);

export const DesktopAuthHandoffModel: Model<DesktopAuthHandoffDoc> =
  (mongoose.models.DesktopAuthHandoff as Model<DesktopAuthHandoffDoc> | undefined) ??
  mongoose.model<DesktopAuthHandoffDoc>("DesktopAuthHandoff", desktopAuthHandoffSchema);
