import {
  DRIVE_CONNECTION_STATUSES,
  DRIVE_PROVIDER_GOOGLE,
  type DriveConnectionStatus,
  type DriveProvider,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface EncryptedTokenEnvelopeDoc {
  alg: "aes-256-gcm";
  keyVersion: number;
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface DriveCredentialDoc {
  _id: Types.ObjectId;
  userId: string;
  provider: DriveProvider;
  encryptedRefreshToken: EncryptedTokenEnvelopeDoc | null;
  grantedScopes: string[];
  status: DriveConnectionStatus;
  lectorFolderId?: string | null;
  lectorBooksFolderId?: string | null;
  connectedAt?: Date | null;
  updatedAt: Date;
  lastUsedAt?: Date | null;
  revocationRequestedAt?: Date | null;
  revocationAttempts: number;
  lastRevocationErrorCode?: string | null;
  lastErrorCode?: string | null;
  schemaVersion: number;
}

const encryptedTokenEnvelopeSchema = new Schema<EncryptedTokenEnvelopeDoc>(
  {
    alg: { type: String, enum: ["aes-256-gcm"], required: true, default: "aes-256-gcm" },
    keyVersion: { type: Number, required: true, min: 1 },
    iv: { type: String, required: true, maxlength: 128 },
    authTag: { type: String, required: true, maxlength: 128 },
    ciphertext: { type: String, required: true, maxlength: 16384 },
  },
  { _id: false },
);

export const driveCredentialSchema = new Schema<DriveCredentialDoc>(
  {
    userId: { type: String, required: true, maxlength: 128 },
    provider: {
      type: String,
      enum: [DRIVE_PROVIDER_GOOGLE],
      required: true,
      default: DRIVE_PROVIDER_GOOGLE,
    },
    encryptedRefreshToken: {
      type: encryptedTokenEnvelopeSchema,
      default: null,
    },
    grantedScopes: { type: [String], required: true, default: [] },
    status: {
      type: String,
      enum: DRIVE_CONNECTION_STATUSES,
      required: true,
      default: "connected",
    },
    lectorFolderId: { type: String, maxlength: 256, default: null },
    lectorBooksFolderId: { type: String, maxlength: 256, default: null },
    connectedAt: { type: Date, default: null },
    updatedAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: null },
    revocationRequestedAt: { type: Date, default: null },
    revocationAttempts: { type: Number, required: true, min: 0, default: 0 },
    lastRevocationErrorCode: { type: String, maxlength: 128, default: null },
    lastErrorCode: { type: String, maxlength: 128, default: null },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "drive_credentials",
    timestamps: false,
  },
);

driveCredentialSchema.index(
  { userId: 1, provider: 1 },
  { unique: true, name: "uniq_drive_credentials_user_provider" },
);
driveCredentialSchema.index(
  { status: 1, revocationRequestedAt: 1 },
  { name: "idx_drive_credentials_status_revocation_requested_at" },
);

export const DriveCredentialModel: Model<DriveCredentialDoc> =
  (mongoose.models.DriveCredential as Model<DriveCredentialDoc> | undefined) ??
  mongoose.model<DriveCredentialDoc>("DriveCredential", driveCredentialSchema);
