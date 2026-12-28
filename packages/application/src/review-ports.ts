import type { BookReviewRecord, PublicId } from "@lector/domain";

/**
 * Repository port for strictly private per-user, per-book reviews and ratings.
 */
export interface ReviewRepository {
  findByOwnerAndBook(ownerId: PublicId, bookId: PublicId): Promise<BookReviewRecord | null>;
  upsert(record: BookReviewRecord): Promise<BookReviewRecord>;
  listByOwner(ownerId: PublicId): Promise<readonly BookReviewRecord[]>;
}
