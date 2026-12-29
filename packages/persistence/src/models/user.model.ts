import type { ProgressDisplayMetric, ThemePreference, UserStatus } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface UserPreferencesDoc {
  theme?: ThemePreference;
  language?: string;
  defaultReaderSettings?: Record<string, unknown>;
  privacy?: Record<string, boolean>;
  offlineRetentionDays?: 3 | 7 | 14 | 30;
  progressMetric?: ProgressDisplayMetric;
  readingSpeedWpm?: number;
  driveAutoUpload?: boolean;
}

export interface UserEligibilityDoc {
  adultAttestedAt?: Date;
  alphaPolicyVersion?: string;
}

export interface UserDoc {
  _id: Types.ObjectId;
  publicId: string;
  status: UserStatus;
  displayName?: string;
  email?: string;
  avatarUrl?: string;
  interests: string[];
  preferences: UserPreferencesDoc;
  eligibility: UserEligibilityDoc;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const userPreferencesSchema = new Schema<UserPreferencesDoc>(
  {
    theme: { type: String, enum: ["light", "dark", "system"] },
    language: { type: String, maxlength: 32 },
    defaultReaderSettings: { type: Schema.Types.Mixed },
    privacy: { type: Schema.Types.Mixed },
    offlineRetentionDays: { type: Number, enum: [3, 7, 14, 30] },
    progressMetric: {
      type: String,
      enum: ["percentage", "location", "time-left-in-chapter", "time-left-in-book", "page"],
    },
    readingSpeedWpm: { type: Number, min: 60, max: 900 },
    driveAutoUpload: { type: Boolean, required: false },
  },
  { _id: false },
);

const userEligibilitySchema = new Schema<UserEligibilityDoc>(
  {
    adultAttestedAt: { type: Date },
    alphaPolicyVersion: { type: String, maxlength: 64 },
  },
  { _id: false },
);

export const userSchema = new Schema<UserDoc>(
  {
    publicId: { type: String, required: true, unique: true, index: true },
    status: {
      type: String,
      enum: ["active", "deleting", "deleted", "suspended"],
      required: true,
      default: "active",
    },
    displayName: { type: String, maxlength: 120 },
    email: { type: String, maxlength: 320 },
    avatarUrl: { type: String, maxlength: 2048 },
    interests: { type: [String], required: true, default: [] },
    preferences: { type: userPreferencesSchema, required: true, default: () => ({}) },
    eligibility: { type: userEligibilitySchema, required: true, default: () => ({}) },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "users",
    timestamps: true,
  },
);

export const UserModel: Model<UserDoc> =
  (mongoose.models.User as Model<UserDoc> | undefined) ??
  mongoose.model<UserDoc>("User", userSchema);
