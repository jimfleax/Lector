/**
 * @lector/domain — Private per-user, per-book rating and review records.
 *
 * RULE: Pure domain module — zero node, framework, database, or browser imports.
 */

import type { PublicId } from "./library.js";

export const REVIEW_MIN_RATING = 1 as const;
export const REVIEW_MAX_RATING = 5 as const;
export const REVIEW_MAX_NOTE_LENGTH = 4000 as const;

export interface BookReviewRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly bookId: PublicId;
  readonly rating: number;
  readonly note?: string | undefined;
  /** Reviews are strictly private in Lector (D-51). */
  readonly isPrivate: true;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly schemaVersion: number;
}

export function isValidReviewRating(rating: number): boolean {
  return (
    typeof rating === "number" &&
    Number.isInteger(rating) &&
    rating >= REVIEW_MIN_RATING &&
    rating <= REVIEW_MAX_RATING
  );
}

export function isValidReviewNote(note: string | undefined): boolean {
  if (note === undefined) return true;
  return typeof note === "string" && note.length <= REVIEW_MAX_NOTE_LENGTH;
}

export function normalizeReviewNote(note: string | undefined): string | undefined {
  if (note === undefined) return undefined;
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
