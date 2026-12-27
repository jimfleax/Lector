import type { ExternalIdentityProvider } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ExternalIdentityDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  provider: ExternalIdentityProvider;
  providerSubject: string;
  email?: string;
  emailVerified?: boolean;
  displayName?: string;
  avatarUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const externalIdentitySchema = new Schema<ExternalIdentityDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    provider: { type: String, enum: ["google"], required: true },
    providerSubject: { type: String, required: true, maxlength: 255 },
    email: { type: String, maxlength: 320 },
    emailVerified: { type: Boolean },
    displayName: { type: String, maxlength: 120 },
    avatarUrl: { type: String, maxlength: 2048 },
  },
  {
    collection: "external_identities",
    timestamps: true,
  },
);

externalIdentitySchema.index(
  { provider: 1, providerSubject: 1 },
  { unique: true, name: "uniq_provider_subject" },
);

export const ExternalIdentityModel: Model<ExternalIdentityDoc> =
  (mongoose.models.ExternalIdentity as Model<ExternalIdentityDoc> | undefined) ??
  mongoose.model<ExternalIdentityDoc>("ExternalIdentity", externalIdentitySchema);
