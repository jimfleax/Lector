import { describe, expect, it } from "vitest";
import {
  isValidReviewNote,
  isValidReviewRating,
  normalizeReviewNote,
  REVIEW_MAX_NOTE_LENGTH,
  REVIEW_MAX_RATING,
  REVIEW_MIN_RATING,
} from "./review.js";

describe("review domain", () => {
  it("enforces integer ratings from 1 to 5", () => {
    expect(REVIEW_MIN_RATING).toBe(1);
    expect(REVIEW_MAX_RATING).toBe(5);
    expect(isValidReviewRating(1)).toBe(true);
    expect(isValidReviewRating(5)).toBe(true);
    expect(isValidReviewRating(0)).toBe(false);
    expect(isValidReviewRating(6)).toBe(false);
    expect(isValidReviewRating(3.5)).toBe(false);
    expect(isValidReviewRating(Number.NaN)).toBe(false);
  });

  it("validates and normalizes optional review notes", () => {
    expect(isValidReviewNote(undefined)).toBe(true);
    expect(isValidReviewNote("a".repeat(REVIEW_MAX_NOTE_LENGTH))).toBe(true);
    expect(isValidReviewNote("a".repeat(REVIEW_MAX_NOTE_LENGTH + 1))).toBe(false);
    expect(normalizeReviewNote("   ")).toBeUndefined();
    expect(normalizeReviewNote("  Thoughtful ending  ")).toBe("Thoughtful ending");
  });
});
