import type { BookFormat } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ReadingProgressDoc {
  _id: Types.ObjectId;
  ownerId: string;
  bookId: string;
  format: BookFormat;
  progress: number;
  location?: Record<string, unknown>;
  lastReadAt: Date;
  sourceDeviceId?: string;
  revision: number;
  updatedAt: Date;
  schemaVersion: number;
}

export const readingProgressSchema = new Schema<ReadingProgressDoc>(
  {
    ownerId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, required: true, maxlength: 128 },
    format: { type: String, enum: ["epub", "pdf", "txt", "html"], required: true },
    progress: { type: Number, required: true, min: 0, max: 1 },
    location: { type: Schema.Types.Mixed },
    lastReadAt: { type: Date, required: true },
    sourceDeviceId: { type: String, maxlength: 128 },
    revision: { type: Number, required: true, min: 0 },
    updatedAt: { type: Date, required: true },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "reading_progress",
    timestamps: false,
  },
);

readingProgressSchema.index(
  { ownerId: 1, bookId: 1 },
  { unique: true, name: "uniq_progress_owner_book" },
);
readingProgressSchema.index(
  { ownerId: 1, lastReadAt: -1 },
  { name: "idx_progress_owner_last_read" },
);
readingProgressSchema.index(
  { ownerId: 1, updatedAt: 1, bookId: 1 },
  { name: "idx_progress_owner_updated_book_asc" },
);

export const ReadingProgressModel: Model<ReadingProgressDoc> =
  (mongoose.models.ReadingProgress as Model<ReadingProgressDoc> | undefined) ??
  mongoose.model<ReadingProgressDoc>("ReadingProgress", readingProgressSchema);
