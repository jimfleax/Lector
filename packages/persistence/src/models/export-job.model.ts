import { EXPORT_JOB_STATES, type ExportJobState } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ExportCountsDoc {
  books: number;
  collections: number;
  progress: number;
  annotations: number;
  vocabulary: number;
  reviews: number;
  goals: number;
  sessions: number;
  aiHistory?: number;
}

export interface ExportJobDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  state: ExportJobState;
  counts: ExportCountsDoc;
  byteSize?: number;
  excludesCommercialBinaries: true;
  includeAiHistory: boolean;
  errorCode?: string;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const exportCountsSchema = new Schema<ExportCountsDoc>(
  {
    books: { type: Number, required: true, min: 0, default: 0 },
    collections: { type: Number, required: true, min: 0, default: 0 },
    progress: { type: Number, required: true, min: 0, default: 0 },
    annotations: { type: Number, required: true, min: 0, default: 0 },
    vocabulary: { type: Number, required: true, min: 0, default: 0 },
    reviews: { type: Number, required: true, min: 0, default: 0 },
    goals: { type: Number, required: true, min: 0, default: 0 },
    sessions: { type: Number, required: true, min: 0, default: 0 },
    aiHistory: { type: Number, min: 0 },
  },
  { _id: false },
);

export const exportJobSchema = new Schema<ExportJobDoc>(
  {
    publicId: { type: String, required: true, unique: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    state: {
      type: String,
      enum: [...EXPORT_JOB_STATES],
      required: true,
      default: "pending",
    },
    counts: { type: exportCountsSchema, required: true },
    byteSize: { type: Number, min: 0 },
    excludesCommercialBinaries: {
      type: Boolean,
      required: true,
      default: true,
      validate: {
        validator: (value: boolean): boolean => value === true,
        message: "excludesCommercialBinaries must be true",
      },
    },
    includeAiHistory: { type: Boolean, required: true, default: false },
    errorCode: { type: String, maxlength: 128 },
    completedAt: { type: Date },
  },
  {
    collection: "export_jobs",
    timestamps: true,
  },
);

exportJobSchema.index({ ownerId: 1, createdAt: -1 }, { name: "idx_export_jobs_owner_created_at" });
exportJobSchema.index(
  { ownerId: 1, publicId: 1 },
  { unique: true, name: "uniq_export_jobs_owner_public_id" },
);

export const ExportJobModel: Model<ExportJobDoc> =
  (mongoose.models.ExportJob as Model<ExportJobDoc> | undefined) ??
  mongoose.model<ExportJobDoc>("ExportJob", exportJobSchema);
