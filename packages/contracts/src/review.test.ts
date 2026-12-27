import { describe, expect, it } from "vitest";
import { BookReviewSchema, UpsertBookReviewRequestSchema } from "./review.js";

describe("review contracts", () => {
  it("enforces rating 1..5 integer and max note length", () => {
    expect(UpsertBookReviewRequestSchema.safeParse({ rating: 5, note: "Great!" }).success).toBe(
      true,
    );
    expect(UpsertBookReviewRequestSchema.safeParse({ rating: 0 }).success).toBe(false);
    expect(UpsertBookReviewRequestSchema.safeParse({ rating: 6 }).success).toBe(false);
    expect(UpsertBookReviewRequestSchema.safeParse({ rating: 2.5 }).success).toBe(false);
    expect(
      UpsertBookReviewRequestSchema.safeParse({ rating: 4, note: "a".repeat(4001) }).success,
    ).toBe(false);
    expect(UpsertBookReviewRequestSchema.safeParse({ rating: 4, isPrivate: false }).success).toBe(
      false,
    );
  });

  it("requires isPrivate: true on BookReviewSchema", () => {
    const valid = {
      publicId: "11111111-1111-4111-8111-111111111111",
      bookId: "22222222-2222-4222-8222-222222222222",
      rating: 4,
      note: "Private note",
      isPrivate: true,
      createdAt: "2026-12-28T00:00:00.000Z",
      updatedAt: "2026-12-28T00:00:00.000Z",
      schemaVersion: 1,
    };
    expect(BookReviewSchema.safeParse(valid).success).toBe(true);
    expect(BookReviewSchema.safeParse({ ...valid, isPrivate: false }).success).toBe(false);
  });
});
