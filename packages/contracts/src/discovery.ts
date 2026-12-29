import { z } from "zod";
import { createDataEnvelopeSchema } from "./envelope.js";

export const DiscoveryInterestCategorySchema = z.enum(["fiction", "nonfiction", "literary"]);
export type DiscoveryInterestCategory = z.infer<typeof DiscoveryInterestCategorySchema>;

export const DiscoveryInterestSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(100),
    category: DiscoveryInterestCategorySchema,
  })
  .strict();

export type DiscoveryInterest = z.infer<typeof DiscoveryInterestSchema>;

const HttpsSourceUrlSchema = z
  .string()
  .url()
  .max(2048)
  .refine((url) => url.startsWith("https://"), {
    message: "sourceUrl must use https://",
  });

export const DiscoverySuggestionSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(300),
    authors: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
    summary: z.string().trim().min(1).max(1000),
    language: z.string().trim().min(2).max(16),
    format: z.string().trim().min(1).max(32),
    interestIds: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
    publicDomain: z.boolean(),
    sourceUrl: HttpsSourceUrlSchema.optional(),
    coverUrl: HttpsSourceUrlSchema.optional(),
  })
  .strict();

export type DiscoverySuggestion = z.infer<typeof DiscoverySuggestionSchema>;

export const DiscoveryCatalogSchema = z
  .object({
    version: z.string().trim().min(1).max(64),
    updatedAt: z.string().datetime(),
    interests: z.array(DiscoveryInterestSchema).min(1).max(100),
    suggestions: z.array(DiscoverySuggestionSchema).max(500),
  })
  .strict();

export type DiscoveryCatalog = z.infer<typeof DiscoveryCatalogSchema>;

export const InterestsDataSchema = z
  .object({
    selectedInterestIds: z.array(z.string().trim().min(1).max(64)).max(50),
    taxonomy: z.array(DiscoveryInterestSchema),
  })
  .strict();

export type InterestsData = z.infer<typeof InterestsDataSchema>;

export const InterestsEnvelopeSchema = createDataEnvelopeSchema(InterestsDataSchema);
export type InterestsEnvelope = z.infer<typeof InterestsEnvelopeSchema>;

export const UpdateInterestsRequestSchema = z
  .object({
    interests: z.array(z.string().trim().min(1).max(64)).max(50),
  })
  .strict();

export type UpdateInterestsRequest = z.infer<typeof UpdateInterestsRequestSchema>;

export const DiscoverySuggestionsQuerySchema = z
  .object({
    interests: z.string().trim().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(15),
  })
  .strict();

export type DiscoverySuggestionsQuery = z.infer<typeof DiscoverySuggestionsQuerySchema>;

export const DiscoverySuggestionsDataSchema = z
  .object({
    catalogVersion: z.string().trim().min(1).max(64),
    selectedInterestIds: z.array(z.string().trim().min(1).max(64)).max(50),
    suggestions: z.array(DiscoverySuggestionSchema),
  })
  .strict();

export type DiscoverySuggestionsData = z.infer<typeof DiscoverySuggestionsDataSchema>;

export const DiscoverySuggestionsEnvelopeSchema = createDataEnvelopeSchema(
  DiscoverySuggestionsDataSchema,
);
export type DiscoverySuggestionsEnvelope = z.infer<typeof DiscoverySuggestionsEnvelopeSchema>;

export const ReadingQuoteSourceSchema = z.enum(["api_ninjas", "fallback"]);
export type ReadingQuoteSource = z.infer<typeof ReadingQuoteSourceSchema>;

export const ReadingQuoteSchema = z
  .object({
    quote: z.string().trim().min(1).max(600),
    author: z.string().trim().min(1).max(160),
    work: z.string().trim().min(1).max(240).optional(),
    categories: z.array(z.string().trim().min(1).max(64)).max(12),
    source: ReadingQuoteSourceSchema,
    dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    cachedAt: z.string().datetime(),
  })
  .strict();

export type ReadingQuote = z.infer<typeof ReadingQuoteSchema>;

export const ReadingQuoteQuerySchema = z
  .object({
    refresh: z
      .enum(["1", "true", "0", "false"])
      .optional()
      .transform((val) => val === "1" || val === "true"),
  })
  .strict();

export type ReadingQuoteQuery = z.infer<typeof ReadingQuoteQuerySchema>;

export const ReadingQuoteEnvelopeSchema = createDataEnvelopeSchema(ReadingQuoteSchema);
export type ReadingQuoteEnvelope = z.infer<typeof ReadingQuoteEnvelopeSchema>;
