import type { VocabReviewStatus } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface VocabularyEntryDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  bookId?: string;
  term: string;
  normalizedTerm: string;
  language?: string;
  context?: string;
  note?: string;
  aiDefinition?: string;
  sourceAnnotationId?: string;
  reviewStatus: VocabReviewStatus;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  revision: number;
  schemaVersion: number;
}

export const vocabularyEntrySchema = new Schema<VocabularyEntryDoc>(
  {
    publicId: { type: String, required: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, maxlength: 128 },
    term: { type: String, required: true, maxlength: 200 },
    normalizedTerm: { type: String, required: true, maxlength: 200 },
    language: { type: String, maxlength: 16 },
    context: { type: String, maxlength: 500 },
    note: { type: String, maxlength: 5000 },
    aiDefinition: { type: String, maxlength: 2000 },
    sourceAnnotationId: { type: String, maxlength: 128 },
    reviewStatus: {
      type: String,
      enum: ["new", "learning", "saved"],
      required: true,
      default: "new",
    },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    deletedAt: { type: Date, default: null },
    revision: { type: Number, required: true, min: 0, default: 1 },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "vocabulary_entries",
    timestamps: false,
  },
);

vocabularyEntrySchema.index(
  { ownerId: 1, publicId: 1 },
  { unique: true, name: "uniq_vocab_owner_public_id" },
);
vocabularyEntrySchema.index(
  { ownerId: 1, normalizedTerm: 1 },
  { name: "idx_vocab_owner_normalized_term" },
);
vocabularyEntrySchema.index(
  { ownerId: 1, createdAt: -1, publicId: -1 },
  { name: "idx_vocab_owner_created_public" },
);
vocabularyEntrySchema.index(
  { ownerId: 1, updatedAt: -1, revision: 1 },
  { name: "idx_vocab_owner_updated_revision" },
);
vocabularyEntrySchema.index(
  { ownerId: 1, updatedAt: 1, publicId: 1 },
  { name: "idx_vocab_owner_updated_public_asc" },
);

export const VocabularyEntryModel: Model<VocabularyEntryDoc> =
  (mongoose.models.VocabularyEntry as Model<VocabularyEntryDoc> | undefined) ??
  mongoose.model<VocabularyEntryDoc>("VocabularyEntry", vocabularyEntrySchema);
