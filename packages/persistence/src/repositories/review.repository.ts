import type { BookReviewRecord, PublicId } from "@lector/domain";
import { ReviewModel, type ReviewDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";

const DEFAULT_REVIEW_LIST_LIMIT = 500;
const MAX_REVIEW_LIST_LIMIT = 1000;

function normalizeReviewLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_REVIEW_LIST_LIMIT;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_REVIEW_LIST_LIMIT);
}

export function toReviewRecord(
  doc: Omit<ReviewDoc, "_id"> & { _id?: unknown; __v?: unknown },
): BookReviewRecord {
  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    bookId: PublicId;
    rating: number;
    note?: string;
    isPrivate: true;
    createdAt: Date;
    updatedAt: Date;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    bookId: doc.bookId,
    rating: doc.rating,
    isPrivate: true,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.note !== undefined) {
    record.note = doc.note;
  }
  return record;
}

export class MongoReviewRepository {
  async findByOwnerAndBook(ownerId: PublicId, bookId: PublicId): Promise<BookReviewRecord | null> {
    const doc = await ReviewModel.findOne({ ownerId, bookId }).lean<ReviewDoc>().exec();
    return doc === null ? null : toReviewRecord(doc);
  }

  async upsert(review: BookReviewRecord): Promise<BookReviewRecord> {
    const setFields: Record<string, unknown> = {
      rating: review.rating,
      isPrivate: true,
      schemaVersion: review.schemaVersion,
      updatedAt: review.updatedAt,
    };
    const update: Record<string, unknown> = {
      $set: setFields,
      $setOnInsert: {
        publicId: review.publicId,
        ownerId: review.ownerId,
        bookId: review.bookId,
        createdAt: review.createdAt,
      },
    };
    if (review.note !== undefined) {
      setFields.note = review.note;
    } else {
      update.$unset = { note: 1 };
    }

    try {
      const updated = await ReviewModel.findOneAndUpdate(
        { ownerId: review.ownerId, bookId: review.bookId },
        update,
        {
          upsert: true,
          returnDocument: "after",
          runValidators: true,
        },
      )
        .lean<ReviewDoc>()
        .exec();
      if (updated === null) {
        throw new Error("Failed to upsert review");
      }
      return toReviewRecord(updated);
    } catch (error) {
      translatePersistenceError(error, "Review conflict for owner and book");
    }
  }

  async listByOwner(ownerId: PublicId, limit?: number): Promise<readonly BookReviewRecord[]> {
    const docs = await ReviewModel.find({ ownerId })
      .sort({ updatedAt: -1 })
      .limit(normalizeReviewLimit(limit))
      .lean<ReviewDoc[]>()
      .exec();
    return docs.map((doc) => toReviewRecord(doc));
  }
}
