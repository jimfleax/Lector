import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";

export const REVIEW_MAX_NOTE_LENGTH = 4000;

/**
 * Private per-user, per-book rating and optional written review (D-51).
 */
export const BookReviewSchema = z
  .object({
    publicId: PublicIdSchema,
    bookId: PublicIdSchema,
    rating: z.number().int().min(1).max(5),
    note: z.string().max(REVIEW_MAX_NOTE_LENGTH).optional(),
    isPrivate: z.literal(true),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    schemaVersion: z.number().int().min(1),
  })
  .strict();

export type BookReview = z.infer<typeof BookReviewSchema>;

export const BookReviewEnvelopeSchema = createDataEnvelopeSchema(BookReviewSchema.nullable());
export type BookReviewEnvelope = z.infer<typeof BookReviewEnvelopeSchema>;

export const UpsertBookReviewRequestSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    note: z.string().max(REVIEW_MAX_NOTE_LENGTH).nullable().optional(),
  })
  .strict();

export type UpsertBookReviewRequest = z.infer<typeof UpsertBookReviewRequestSchema>;
