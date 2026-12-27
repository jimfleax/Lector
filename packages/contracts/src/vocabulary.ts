import { z } from "zod";
import {
  PublicIdSchema,
  createDataEnvelopeSchema,
  createPaginatedEnvelopeSchema,
} from "./envelope.js";

const BooleanQueryParamSchema = z
  .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
  .default(false);

/** Simple user-toggleable vocabulary review status. SRS/flashcards deferred per D-17. */
export const VocabReviewStatusSchema = z.enum(["new", "learning", "saved"]);
export type VocabReviewStatus = z.infer<typeof VocabReviewStatusSchema>;

/**
 * Public vocabulary entry DTO (D-17, no SRS fields).
 * Never exposes internal _id or ownerId.
 */
export const VocabularyEntrySchema = z
  .object({
    publicId: PublicIdSchema,
    bookId: PublicIdSchema.optional(),
    term: z.string().trim().min(1).max(200),
    normalizedTerm: z.string().min(1).max(200),
    language: z.string().min(1).max(16).optional(),
    context: z.string().max(500).optional(),
    note: z.string().max(5000).optional(),
    aiDefinition: z.string().max(2000).optional(),
    sourceAnnotationId: PublicIdSchema.optional(),
    reviewStatus: VocabReviewStatusSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable().optional(),
    revision: z.number().int().min(1),
    schemaVersion: z.number().int().min(1),
  })
  .strict();

export type VocabularyEntry = z.infer<typeof VocabularyEntrySchema>;

export const VocabularyEnvelopeSchema = createDataEnvelopeSchema(VocabularyEntrySchema);
export type VocabularyEnvelope = z.infer<typeof VocabularyEnvelopeSchema>;

export const VocabularyListEnvelopeSchema = createPaginatedEnvelopeSchema(VocabularyEntrySchema);
export type VocabularyListEnvelope = z.infer<typeof VocabularyListEnvelopeSchema>;

/**
 * Strict POST /api/v1/vocabulary request body.
 */
export const CreateVocabularyRequestSchema = z
  .object({
    publicId: PublicIdSchema.optional(),
    bookId: PublicIdSchema.optional(),
    term: z.string().trim().min(1).max(200),
    language: z.string().trim().min(1).max(16).optional(),
    context: z.string().max(500).optional(),
    note: z.string().max(5000).optional(),
    aiDefinition: z.string().max(2000).optional(),
    sourceAnnotationId: PublicIdSchema.optional(),
    reviewStatus: VocabReviewStatusSchema.default("new"),
  })
  .strict();

export type CreateVocabularyRequest = z.infer<typeof CreateVocabularyRequestSchema>;

/**
 * Strict PATCH /api/v1/vocabulary/:entryId request body.
 */
export const UpdateVocabularyRequestSchema = z
  .object({
    bookId: PublicIdSchema.nullable().optional(),
    term: z.string().trim().min(1).max(200).optional(),
    language: z.string().trim().min(1).max(16).nullable().optional(),
    context: z.string().max(500).nullable().optional(),
    note: z.string().max(5000).nullable().optional(),
    aiDefinition: z.string().max(2000).nullable().optional(),
    sourceAnnotationId: PublicIdSchema.nullable().optional(),
    reviewStatus: VocabReviewStatusSchema.optional(),
    baseRevision: z.number().int().min(1).optional(),
  })
  .strict();

export type UpdateVocabularyRequest = z.infer<typeof UpdateVocabularyRequestSchema>;

export const VocabularyListQuerySchema = z
  .object({
    bookId: PublicIdSchema.optional(),
    reviewStatus: VocabReviewStatusSchema.optional(),
    q: z.string().trim().min(1).max(200).optional(),
    includeDeleted: BooleanQueryParamSchema,
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type VocabularyListQuery = z.infer<typeof VocabularyListQuerySchema>;
