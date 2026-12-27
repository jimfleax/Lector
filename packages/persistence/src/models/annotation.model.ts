import type { AnchorState, AnnotationType, HighlightColor } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface AnnotationDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  bookId: string;
  type: AnnotationType;
  selectedText?: string;
  note?: string;
  location: Record<string, unknown>;
  color: HighlightColor;
  anchorState: AnchorState;
  anchorConfidence?: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  revision: number;
  schemaVersion: number;
}

export const annotationSchema = new Schema<AnnotationDoc>(
  {
    publicId: { type: String, required: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, required: true, maxlength: 128 },
    type: { type: String, enum: ["highlight", "note", "bookmark"], required: true },
    selectedText: { type: String, maxlength: 2000 },
    note: { type: String, maxlength: 10000 },
    location: { type: Schema.Types.Mixed, required: true, default: {} },
    color: {
      type: String,
      enum: ["yellow", "green", "blue", "pink", "purple", "none"],
      required: true,
      default: "none",
    },
    anchorState: {
      type: String,
      enum: ["resolved", "reanchored", "unresolved"],
      required: true,
      default: "resolved",
    },
    anchorConfidence: { type: Number, min: 0, max: 1 },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    deletedAt: { type: Date, default: null },
    revision: { type: Number, required: true, min: 0, default: 1 },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "annotations",
    timestamps: false,
  },
);

annotationSchema.index(
  { ownerId: 1, publicId: 1 },
  { unique: true, name: "uniq_annotations_owner_public_id" },
);
annotationSchema.index(
  { ownerId: 1, bookId: 1, updatedAt: -1 },
  { name: "idx_annotations_owner_book_updated" },
);
annotationSchema.index(
  { ownerId: 1, updatedAt: -1, publicId: -1 },
  { name: "idx_annotations_owner_updated_public" },
);
annotationSchema.index({ ownerId: 1, revision: 1 }, { name: "idx_annotations_owner_revision" });

export const AnnotationModel: Model<AnnotationDoc> =
  (mongoose.models.Annotation as Model<AnnotationDoc> | undefined) ??
  mongoose.model<AnnotationDoc>("Annotation", annotationSchema);
