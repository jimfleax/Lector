import { REVIEW_MAX_NOTE_LENGTH, REVIEW_MAX_RATING, REVIEW_MIN_RATING } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ReviewDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  bookId: string;
  rating: number;
  note?: string;
  isPrivate: true;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export const reviewSchema = new Schema<ReviewDoc>(
  {
    publicId: { type: String, required: true, unique: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, required: true, maxlength: 128 },
    rating: {
      type: Number,
      required: true,
      min: REVIEW_MIN_RATING,
      max: REVIEW_MAX_RATING,
      validate: {
        validator: (value: number): boolean => Number.isInteger(value),
        message: "rating must be an integer between 1 and 5",
      },
    },
    note: { type: String, maxlength: REVIEW_MAX_NOTE_LENGTH },
    isPrivate: {
      type: Boolean,
      required: true,
      default: true,
      validate: {
        validator: (value: boolean): boolean => value === true,
        message: "isPrivate must be true",
      },
    },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "reviews",
    timestamps: true,
  },
);

reviewSchema.index({ ownerId: 1, bookId: 1 }, { unique: true, name: "uniq_reviews_owner_book" });

export const ReviewModel: Model<ReviewDoc> =
  (mongoose.models.Review as Model<ReviewDoc> | undefined) ??
  mongoose.model<ReviewDoc>("Review", reviewSchema);
