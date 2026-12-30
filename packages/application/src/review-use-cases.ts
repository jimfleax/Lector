import {
  type BookReviewRecord,
  isValidReviewNote,
  isValidReviewRating,
  normalizeReviewNote,
  type PublicId,
} from "@lector/domain";
import { NotFoundError, ValidationError } from "./errors.js";
import type { BookRepository } from "./library-ports.js";
import type { Clock, IdGenerator } from "./ports.js";
import type { ReviewRepository } from "./review-ports.js";

export const REVIEW_SCHEMA_VERSION = 1;

export interface GetBookReviewDeps {
  readonly books: BookRepository;
  readonly reviews: ReviewRepository;
}

export interface UpsertBookReviewDeps extends GetBookReviewDeps {
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}

export interface UpsertBookReviewInput {
  readonly rating: number;
  readonly note?: string | undefined;
}

export async function getBookReview(
  deps: GetBookReviewDeps,
  ownerId: PublicId,
  bookId: PublicId,
): Promise<BookReviewRecord | null> {
  const book = await deps.books.findByPublicId(ownerId, bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  return deps.reviews.findByOwnerAndBook(ownerId, bookId);
}

export async function upsertBookReview(
  deps: UpsertBookReviewDeps,
  ownerId: PublicId,
  bookId: PublicId,
  input: UpsertBookReviewInput,
): Promise<BookReviewRecord> {
  const book = await deps.books.findByPublicId(ownerId, bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }

  if (!isValidReviewRating(input.rating)) {
    throw new ValidationError("Please choose a rating from 1 to 5.");
  }
  if (!isValidReviewNote(input.note)) {
    throw new ValidationError("Your review note is too long (maximum 4,000 characters).");
  }

  const normalizedNote = normalizeReviewNote(input.note);
  const existing = await deps.reviews.findByOwnerAndBook(ownerId, bookId);
  const now = deps.clock.now();

  const record: BookReviewRecord = {
    publicId: existing?.publicId ?? deps.idGenerator.generate(),
    ownerId,
    bookId,
    rating: input.rating,
    ...(normalizedNote !== undefined ? { note: normalizedNote } : {}),
    isPrivate: true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    schemaVersion: REVIEW_SCHEMA_VERSION,
  };

  return deps.reviews.upsert(record);
}
