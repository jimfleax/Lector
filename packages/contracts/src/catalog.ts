import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";
import { BookFormatSchema, BookRecordSchema } from "./library.js";

export const CATALOG_ERROR_CODES = [
  "CATALOG_INVALID_FILTER",
  "CATALOG_RIGHTS_RESTRICTED",
  "CATALOG_HOST_BLOCKED",
  "CATALOG_ITEM_NOT_FOUND",
  "CATALOG_IMPORT_CONFLICT",
  "CATALOG_FILE_TOO_LARGE",
  "CATALOG_FORMAT_UNSUPPORTED",
  "CATALOG_RATE_LIMITED",
  "CATALOG_UPSTREAM_UNAVAILABLE",
  "CATALOG_UPSTREAM_TIMEOUT",
] as const;

export type CatalogErrorCode = (typeof CATALOG_ERROR_CODES)[number];

export const CatalogSourceSchema = z.enum([
  "gutenberg",
  "doab",
  "openlibrary_ia",
  "wikisource",
  "arxiv",
]);
export type CatalogSource = z.infer<typeof CatalogSourceSchema>;

export const CatalogLicenseStatusSchema = z.enum(["public_domain", "open_access"]);
export type CatalogLicenseStatus = z.infer<typeof CatalogLicenseStatusSchema>;

export const CatalogDeliveryModeSchema = z.enum(["stream", "manifest"]);
export type CatalogDeliveryMode = z.infer<typeof CatalogDeliveryModeSchema>;

export const CatalogSourceStatusValueSchema = z.enum([
  "ok",
  "cached",
  "timeout",
  "rate_limited",
  "unavailable",
  "skipped",
]);
export type CatalogSourceStatusValue = z.infer<typeof CatalogSourceStatusValueSchema>;

export const BookSourceTypeSchema = z.enum(["upload", "drive_picker", "open_catalog"]);
export type BookSourceType = z.infer<typeof BookSourceTypeSchema>;

const HttpsUrlSchema = z
  .string()
  .url()
  .max(2048)
  .refine((url) => url.startsWith("https://"), {
    message: "URL must use https://",
  });

const Sha256HexSchema = z.string().regex(/^[a-fA-F0-9]{64}$/, {
  message: "sha256 must be a 64-character hex digest",
});

export const CatalogProvenanceSchema = z
  .object({
    catalogId: z.string().trim().min(1).max(200),
    source: CatalogSourceSchema,
    externalId: z.string().trim().min(1).max(200),
    assetId: z.string().trim().min(1).max(200),
    licenseStatus: CatalogLicenseStatusSchema,
    attributionUrl: HttpsUrlSchema,
    originalFilename: z.string().trim().min(1).max(255),
    sha256: Sha256HexSchema,
    importedAt: z.string().datetime(),
  })
  .strict();
export type CatalogProvenance = z.infer<typeof CatalogProvenanceSchema>;

export const CatalogAssetDtoSchema = z
  .object({
    assetId: z.string().trim().min(1).max(200),
    format: BookFormatSchema,
    mimeType: z.string().trim().min(1).max(128),
    estimatedSizeBytes: z.number().int().nonnegative().max(1_000_000_000).optional(),
    deliveryMode: CatalogDeliveryModeSchema,
    directCorsAllowed: z.boolean(),
    requiresGeneration: z.boolean(),
    licenseLabel: z.string().trim().min(1).max(128),
    verifiedAt: z.string().datetime(),
  })
  .strict();
export type CatalogAssetDto = z.infer<typeof CatalogAssetDtoSchema>;

export const CatalogAlternateSourceSchema = z
  .object({
    catalogId: z.string().trim().min(1).max(200),
    source: CatalogSourceSchema,
  })
  .strict();
export type CatalogAlternateSource = z.infer<typeof CatalogAlternateSourceSchema>;

export const CatalogBookDtoSchema = z
  .object({
    catalogId: z.string().trim().min(1).max(200),
    source: CatalogSourceSchema,
    externalId: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(500),
    authors: z.array(z.string().trim().min(1).max(200)).max(50),
    languages: z.array(z.string().trim().min(2).max(16)).max(10),
    subjects: z.array(z.string().trim().min(1).max(120)).max(50),
    description: z.string().max(10000).optional(),
    publicationYear: z.number().int().min(-3000).max(2100).optional(),
    coverUrl: HttpsUrlSchema.optional(),
    licenseStatus: CatalogLicenseStatusSchema,
    attributionUrl: HttpsUrlSchema,
    attributionNotice: z.string().max(500).optional(),
    assets: z.array(CatalogAssetDtoSchema).max(20),
    alternateSources: z.array(CatalogAlternateSourceSchema).max(20).optional(),
    alreadyInLibrary: z.boolean().optional(),
    libraryBookPublicId: PublicIdSchema.optional(),
  })
  .strict();
export type CatalogBookDto = z.infer<typeof CatalogBookDtoSchema>;

export const CatalogSourceStatusSchema = z
  .object({
    source: CatalogSourceSchema,
    status: CatalogSourceStatusValueSchema,
    itemCount: z.number().int().nonnegative(),
    retryAfterSec: z.number().int().nonnegative().optional(),
  })
  .strict();
export type CatalogSourceStatus = z.infer<typeof CatalogSourceStatusSchema>;

export const CatalogPageSchema = z
  .object({
    limit: z.number().int().min(1).max(50),
    nextCursor: z.string().min(1).max(1024).nullable().optional(),
  })
  .strict();
export type CatalogPage = z.infer<typeof CatalogPageSchema>;

const CURRENT_MAX_YEAR = new Date().getUTCFullYear() + 1;

export const CatalogSuggestionsSortSchema = z.enum(["relevance", "popular", "newest", "random"]);
export type CatalogSuggestionsSort = z.infer<typeof CatalogSuggestionsSortSchema>;

export const CatalogSuggestionsQuerySchema = z
  .object({
    topics: z.string().trim().max(512).optional(),
    languages: z.string().trim().max(64).optional(),
    formats: z.string().trim().max(64).optional(),
    sources: z.string().trim().max(128).optional(),
    authorYearStart: z.coerce.number().int().min(-3000).max(CURRENT_MAX_YEAR).optional(),
    authorYearEnd: z.coerce.number().int().min(-3000).max(CURRENT_MAX_YEAR).optional(),
    excludeInLibrary: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .transform((v) => v === true || v === "true")
      .default(true),
    sort: CatalogSuggestionsSortSchema.default("relevance"),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().min(1).max(1024).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.authorYearStart !== undefined &&
      val.authorYearEnd !== undefined &&
      val.authorYearEnd < val.authorYearStart
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["authorYearEnd"],
        message: "authorYearEnd must be greater than or equal to authorYearStart",
      });
    }
  });
export type CatalogSuggestionsQuery = z.infer<typeof CatalogSuggestionsQuerySchema>;

export const CatalogAppliedFiltersSchema = z
  .object({
    topics: z.array(z.string()).optional(),
    languages: z.array(z.string()).optional(),
    formats: z.array(BookFormatSchema).optional(),
    sources: z.array(CatalogSourceSchema).optional(),
    sort: CatalogSuggestionsSortSchema,
    publicDomainOnly: z.boolean().optional(),
  })
  .strict();

export const CatalogSuggestionsDataSchema = z
  .object({
    items: z.array(CatalogBookDtoSchema),
    appliedFilters: CatalogAppliedFiltersSchema,
    sourcesStatus: z.array(CatalogSourceStatusSchema),
  })
  .strict();

export const CatalogSuggestionsEnvelopeSchema = z
  .object({
    data: CatalogSuggestionsDataSchema,
    page: CatalogPageSchema,
  })
  .strict();
export type CatalogSuggestionsEnvelope = z.infer<typeof CatalogSuggestionsEnvelopeSchema>;

export const CatalogSearchSortSchema = z.enum(["relevance", "popular", "newest"]);
export type CatalogSearchSort = z.infer<typeof CatalogSearchSortSchema>;

const IsbnQuerySchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[-\s]/g, "").toUpperCase())
  .refine((v) => /^\d{9}[\dX]$/.test(v) || /^\d{13}$/.test(v), {
    message: "isbn must be a valid ISBN-10 or ISBN-13",
  });

export const CatalogSearchQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(200).optional(),
    title: z.string().trim().min(1).max(150).optional(),
    author: z.string().trim().min(1).max(100).optional(),
    isbn: IsbnQuerySchema.optional(),
    topic: z.string().trim().min(1).max(120).optional(),
    languages: z.string().trim().max(64).optional(),
    formats: z.string().trim().max(64).optional(),
    sources: z.string().trim().max(128).optional(),
    publicDomainOnly: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .transform((v) => v === true || v === "true")
      .default(false),
    sort: CatalogSearchSortSchema.default("relevance"),
    limit: z.coerce.number().int().min(1).max(30).default(20),
    cursor: z.string().min(1).max(1024).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (!val.q && !val.title && !val.author && !val.isbn && !val.topic) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["q"],
        message: "At least one of q, title, author, isbn, or topic is required",
      });
    }
  });
export type CatalogSearchQuery = z.infer<typeof CatalogSearchQuerySchema>;

export const CatalogSearchDataSchema = z
  .object({
    items: z.array(CatalogBookDtoSchema),
    appliedFilters: CatalogAppliedFiltersSchema,
    sourcesStatus: z.array(CatalogSourceStatusSchema),
    cacheHit: z.boolean().optional(),
  })
  .strict();

export const CatalogSearchEnvelopeSchema = z
  .object({
    data: CatalogSearchDataSchema,
    page: CatalogPageSchema.extend({
      limit: z.number().int().min(1).max(30),
    }),
  })
  .strict();
export type CatalogSearchEnvelope = z.infer<typeof CatalogSearchEnvelopeSchema>;

export const CatalogDownloadQuerySchema = z
  .object({
    format: BookFormatSchema,
    assetId: z.string().trim().min(1).max(200).optional(),
    mode: CatalogDeliveryModeSchema.optional(),
  })
  .strict();
export type CatalogDownloadQuery = z.infer<typeof CatalogDownloadQuerySchema>;

export const CatalogDownloadManifestSchema = z
  .object({
    catalogId: z.string().trim().min(1).max(200),
    assetId: z.string().trim().min(1).max(200),
    format: BookFormatSchema,
    mimeType: z.string().trim().min(1).max(128),
    downloadUrl: HttpsUrlSchema,
    allowedHosts: z.array(z.string().trim().min(1).max(255)).min(1).max(20),
    suggestedFilename: z.string().trim().min(1).max(255),
    maxBytes: z.number().int().positive().max(1_000_000_000),
    expectedSha256: Sha256HexSchema.nullable(),
    requiresGeneration: z.boolean(),
    expiresAt: z.string().datetime(),
    attribution: z
      .object({
        source: CatalogSourceSchema,
        licenseStatus: CatalogLicenseStatusSchema,
        licenseLabel: z.string().trim().min(1).max(128),
        attributionUrl: HttpsUrlSchema,
      })
      .strict(),
  })
  .strict();
export type CatalogDownloadManifest = z.infer<typeof CatalogDownloadManifestSchema>;

export const CatalogDownloadManifestEnvelopeSchema = createDataEnvelopeSchema(
  CatalogDownloadManifestSchema,
);
export type CatalogDownloadManifestEnvelope = z.infer<typeof CatalogDownloadManifestEnvelopeSchema>;

export const CatalogStorageTargetSchema = z.enum(["local_only", "google_drive"]);
export type CatalogStorageTarget = z.infer<typeof CatalogStorageTargetSchema>;

export const CatalogImportRequestSchema = z
  .object({
    operationId: PublicIdSchema,
    assetId: z.string().trim().min(1).max(200),
    format: BookFormatSchema,
    originalFilename: z.string().trim().min(1).max(255),
    sha256: Sha256HexSchema,
    byteSize: z.number().int().positive().max(1_000_000_000),
    storageTarget: CatalogStorageTargetSchema,
    driveFileId: z.string().trim().min(1).max(256).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.storageTarget === "google_drive" && !val.driveFileId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["driveFileId"],
        message: "driveFileId is required when storageTarget is google_drive",
      });
    }
  });
export type CatalogImportRequest = z.infer<typeof CatalogImportRequestSchema>;

export const CatalogImportResponseDataSchema = z
  .object({
    book: BookRecordSchema,
    alreadyImported: z.boolean(),
  })
  .strict();
export type CatalogImportResponseData = z.infer<typeof CatalogImportResponseDataSchema>;

export const CatalogImportResponseEnvelopeSchema = createDataEnvelopeSchema(
  CatalogImportResponseDataSchema,
);
export type CatalogImportResponseEnvelope = z.infer<typeof CatalogImportResponseEnvelopeSchema>;
