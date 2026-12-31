import {
  DELETION_JOB_STATES,
  DELETION_STEPS,
  DELETION_STEP_STATUSES,
  type DeletionJobState,
  type DeletionStepName,
  type DeletionStepStatus,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface DeletionStepDoc {
  name: DeletionStepName;
  status: DeletionStepStatus;
  attempts: number;
  lastErrorCode?: string;
  completedAt?: Date;
}

export interface DeletionJobDoc {
  _id: Types.ObjectId;
  publicId: string;
  accountId: string;
  state: DeletionJobState;
  confirmDeleteManagedDriveFiles: boolean;
  steps: DeletionStepDoc[];
  resumeTokenHash?: string;
  resumeTokenExpiresAt?: Date;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const deletionStepSchema = new Schema<DeletionStepDoc>(
  {
    name: {
      type: String,
      enum: [...DELETION_STEPS],
      required: true,
    },
    status: {
      type: String,
      enum: [...DELETION_STEP_STATUSES],
      required: true,
      default: "pending",
    },
    attempts: { type: Number, required: true, min: 0, default: 0 },
    lastErrorCode: { type: String, maxlength: 128 },
    completedAt: { type: Date },
  },
  { _id: false },
);

export const deletionJobSchema = new Schema<DeletionJobDoc>(
  {
    publicId: { type: String, required: true, unique: true, maxlength: 128 },
    accountId: { type: String, required: true, maxlength: 128 },
    state: {
      type: String,
      enum: [...DELETION_JOB_STATES],
      required: true,
      default: "pending",
    },
    confirmDeleteManagedDriveFiles: { type: Boolean, required: true, default: false },
    steps: { type: [deletionStepSchema], required: true, default: [] },
    resumeTokenHash: { type: String, maxlength: 256 },
    resumeTokenExpiresAt: { type: Date },
    completedAt: { type: Date },
  },
  {
    collection: "deletion_jobs",
    timestamps: true,
  },
);

deletionJobSchema.index({ accountId: 1, state: 1 }, { name: "idx_deletion_jobs_account_state" });
deletionJobSchema.index(
  { accountId: 1 },
  {
    unique: true,
    name: "uniq_deletion_jobs_account_active",
    partialFilterExpression: { state: { $in: ["pending", "in_progress"] } },
  },
);
deletionJobSchema.index({ state: 1, updatedAt: 1 }, { name: "idx_deletion_jobs_state_updated_at" });
deletionJobSchema.index(
  { resumeTokenHash: 1 },
  { sparse: true, name: "idx_deletion_jobs_resume_token_hash" },
);

export const DeletionJobModel: Model<DeletionJobDoc> =
  (mongoose.models.DeletionJob as Model<DeletionJobDoc> | undefined) ??
  mongoose.model<DeletionJobDoc>("DeletionJob", deletionJobSchema);
