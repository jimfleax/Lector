import {
  READING_ESTIMATION_METHOD,
  type ReadingEstimationMethod,
  type ReadingSessionSource,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ReadingSessionDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  bookId: string;
  deviceId?: string;
  startedAt: Date;
  endedAt?: Date | null;
  durationMs: number;
  activeEventCount: number;
  idleCapSeconds?: number;
  estimationMethod: ReadingEstimationMethod;
  startProgress?: number;
  endProgress?: number;
  pagesRead?: number;
  source: ReadingSessionSource;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}

export const readingSessionSchema = new Schema<ReadingSessionDoc>(
  {
    publicId: { type: String, required: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, required: true, maxlength: 128 },
    deviceId: { type: String, maxlength: 128 },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, default: null },
    durationMs: { type: Number, required: true, min: 0 },
    activeEventCount: { type: Number, required: true, min: 0 },
    idleCapSeconds: { type: Number, min: 1 },
    estimationMethod: {
      type: String,
      enum: [READING_ESTIMATION_METHOD],
      required: true,
      default: READING_ESTIMATION_METHOD,
    },
    startProgress: { type: Number, min: 0, max: 1 },
    endProgress: { type: Number, min: 0, max: 1 },
    pagesRead: { type: Number, min: 0 },
    source: { type: String, enum: ["web", "desktop"], required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "reading_sessions",
    timestamps: false,
  },
);

readingSessionSchema.index(
  { ownerId: 1, publicId: 1 },
  { unique: true, name: "uniq_sessions_owner_public_id" },
);
readingSessionSchema.index(
  { ownerId: 1, startedAt: -1, publicId: -1 },
  { name: "idx_sessions_owner_started_public" },
);
readingSessionSchema.index(
  { ownerId: 1, bookId: 1, startedAt: -1 },
  { name: "idx_sessions_owner_book_started" },
);
readingSessionSchema.index(
  { ownerId: 1, updatedAt: 1, publicId: 1 },
  { name: "idx_sessions_owner_updated_public_asc" },
);

export const ReadingSessionModel: Model<ReadingSessionDoc> =
  (mongoose.models.ReadingSession as Model<ReadingSessionDoc> | undefined) ??
  mongoose.model<ReadingSessionDoc>("ReadingSession", readingSessionSchema);
