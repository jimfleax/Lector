import { z } from "zod";
import {
  PublicIdSchema,
  createDataEnvelopeSchema,
  createPaginatedEnvelopeSchema,
} from "./envelope.js";

const CatalogSourceInlineSchema = z.enum([
  "gutenberg",
  "doab",
  "openlibrary_ia",
  "wikisource",
  "arxiv",
]);

const CatalogLicenseStatusInlineSchema = z.enum(["public_domain", "open_access"]);

const BookSourceTypeInlineSchema = z.enum(["upload", "drive_picker", "open_catalog"]);

const HttpsAttributionUrlSchema = z
  .string()
  .url()
  .max(2048)
  .refine((url) => url.startsWith("https://"), {
    message: "attributionUrl must use https://",
  });

const CatalogProvenanceInlineSchema = z
  .object({
    catalogId: z.string().trim().min(1).max(200),
    source: CatalogSourceInlineSchema,
    externalId: z.string().trim().min(1).max(200),
    assetId: z.string().trim().min(1).max(200),
    licenseStatus: CatalogLicenseStatusInlineSchema,
    attributionUrl: HttpsAttributionUrlSchema,
    originalFilename: z.string().trim().min(1).max(255),
    sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
    importedAt: z.string().datetime(),
  })
  .strict();

export const BookFormatSchema = z.enum(["epub", "pdf", "txt", "html"]);

export type BookFormat = z.infer<typeof BookFormatSchema>;

export const ReadingStatusSchema = z.enum(["want_to_read", "reading", "finished", "archived"]);

export type ReadingStatus = z.infer<typeof ReadingStatusSchema>;

export const BookSourceKindSchema = z.enum(["google_drive", "desktop_local", "web_upload"]);

export type BookSourceKind = z.infer<typeof BookSourceKindSchema>;

export const BookLayoutSchema = z.enum(["paginated", "scroll"]);

export type BookLayout = z.infer<typeof BookLayoutSchema>;

/**
 * Persisted reader theme enum.
 *
 * Note: `"sepia"` is retained here for client compatibility (e.g., reader theme mapping),
 * but `PUT /api/v1/books/{bookId}/preferences` currently rejects `"sepia"` with `VALIDATION_ERROR`.
 */
export const BookThemeSchema = z.enum(["light", "dark", "sepia", "system"]);

export type BookTheme = z.infer<typeof BookThemeSchema>;

const ReadingSpeedValueSchema = z.number().finite().min(60).max(900);

export const BookReadingSpeedSchema = z
  .object({
    emaWpm: ReadingSpeedValueSchema.nullable(),
    recentWpms: z.array(ReadingSpeedValueSchema).max(20),
    sampleCount: z.number().int().min(0).max(1_000_000),
    globalBaselineWpm: ReadingSpeedValueSchema.nullable(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type BookReadingSpeedDto = z.infer<typeof BookReadingSpeedSchema>;

const Sha256HexSchema = z.string().regex(/^[a-fA-F0-9]{64}$/, {
  message: "contentFingerprint must be a 64-character SHA-256 hex digest",
});

export const BookSourceSchema = z
  .object({
    kind: BookSourceKindSchema,
    deviceId: z.string().min(1).max(128).optional(),
    driveFileId: z.string().min(1).max(256).optional(),
    driveRevisionId: z.string().min(1).max(256).optional(),
    isLectorManaged: z.boolean().optional(),
    importedAt: z.string().datetime(),
  })
  .strict();

export type BookSource = z.infer<typeof BookSourceSchema>;

export const BookCoverSchema = z
  .object({
    source: z.string().min(1).max(64),
    driveFileId: z.string().min(1).max(256).optional(),
  })
  .strict();

export type BookCover = z.infer<typeof BookCoverSchema>;

/**
 * Public book DTO. Never includes internal _id, ownerId, or local filesystem paths.
 */
export const BookRecordSchema = z
  .object({
    publicId: PublicIdSchema,
    title: z.string().min(1).max(500),
    authors: z.array(z.string().min(1).max(200)).max(50),
    description: z.string().max(10000).optional(),
    language: z.string().min(2).max(35).optional(),
    format: BookFormatSchema,
    originalFileName: z.string().min(1).max(255).optional(),
    fileSizeBytes: z.number().int().nonnegative().max(1_000_000_000).optional(),
    contentFingerprint: Sha256HexSchema.optional(),
    cover: BookCoverSchema.optional(),
    sources: z.array(BookSourceSchema).max(20),
    sourceType: BookSourceTypeInlineSchema.optional(),
    catalogProvenance: CatalogProvenanceInlineSchema.optional(),
    status: ReadingStatusSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type BookRecord = z.infer<typeof BookRecordSchema>;

export const BookEnvelopeSchema = createDataEnvelopeSchema(BookRecordSchema);

export type BookEnvelope = z.infer<typeof BookEnvelopeSchema>;

export const BookListEnvelopeSchema = createPaginatedEnvelopeSchema(BookRecordSchema);

export type BookListEnvelope = z.infer<typeof BookListEnvelopeSchema>;

/**
 * Strict POST /api/v1/books request body.
 * Rejects ownerId, _id, localPath, and other unknown fields.
 */
export const CreateBookRequestSchema = z
  .object({
    publicId: PublicIdSchema.optional(),
    title: z.string().trim().min(1).max(500),
    authors: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    description: z.string().trim().max(10000).optional(),
    language: z.string().trim().min(2).max(35).optional(),
    format: BookFormatSchema,
    originalFileName: z.string().trim().min(1).max(255).optional(),
    fileSizeBytes: z.number().int().nonnegative().max(1_000_000_000).optional(),
    contentFingerprint: Sha256HexSchema.optional(),
    cover: BookCoverSchema.optional(),
    sources: z.array(BookSourceSchema).max(20).default([]),
    status: ReadingStatusSchema.default("want_to_read"),
  })
  .strict();

export type CreateBookRequest = z.infer<typeof CreateBookRequestSchema>;

/**
 * Strict PATCH /api/v1/books/:bookId request body.
 */
export const UpdateBookRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    authors: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
    description: z.string().trim().max(10000).nullable().optional(),
    language: z.string().trim().min(2).max(35).nullable().optional(),
    status: ReadingStatusSchema.optional(),
    cover: BookCoverSchema.nullable().optional(),
  })
  .strict();

export type UpdateBookRequest = z.infer<typeof UpdateBookRequestSchema>;

export const BookListQuerySchema = z
  .object({
    status: ReadingStatusSchema.optional(),
    format: BookFormatSchema.optional(),
    collectionId: PublicIdSchema.optional(),
    q: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type BookListQuery = z.infer<typeof BookListQuerySchema>;

export const BookPreferencesSchema = z
  .object({
    bookId: PublicIdSchema,
    format: BookFormatSchema,
    layout: BookLayoutSchema.optional(),
    fontFamily: z.string().min(1).max(120).optional(),
    fontSize: z.number().min(8).max(72).optional(),
    lineHeight: z.number().min(1).max(3).optional(),
    margin: z.number().min(0).max(120).optional(),
    theme: BookThemeSchema.optional(),
    readingSpeed: BookReadingSpeedSchema.nullable().optional(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type BookPreferences = z.infer<typeof BookPreferencesSchema>;

export const BookPreferencesEnvelopeSchema = createDataEnvelopeSchema(BookPreferencesSchema);

export type BookPreferencesEnvelope = z.infer<typeof BookPreferencesEnvelopeSchema>;

export const UpdateBookPreferencesRequestSchema = z
  .object({
    layout: BookLayoutSchema.optional(),
    fontFamily: z.string().trim().min(1).max(120).optional(),
    fontSize: z.number().min(8).max(72).optional(),
    lineHeight: z.number().min(1).max(3).optional(),
    margin: z.number().min(0).max(120).optional(),
    theme: BookThemeSchema.optional(),
    readingSpeed: BookReadingSpeedSchema.nullable().optional(),
  })
  .strict();

export type UpdateBookPreferencesRequest = z.infer<typeof UpdateBookPreferencesRequestSchema>;

export const CollectionSchema = z
  .object({
    publicId: PublicIdSchema,
    name: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    bookCount: z.number().int().nonnegative().optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type Collection = z.infer<typeof CollectionSchema>;

export const CollectionEnvelopeSchema = createDataEnvelopeSchema(CollectionSchema);

export type CollectionEnvelope = z.infer<typeof CollectionEnvelopeSchema>;

export const CollectionListEnvelopeSchema = createPaginatedEnvelopeSchema(CollectionSchema);

export type CollectionListEnvelope = z.infer<typeof CollectionListEnvelopeSchema>;

export const CreateCollectionRequestSchema = z
  .object({
    publicId: PublicIdSchema.optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).optional(),
  })
  .strict();

export type CreateCollectionRequest = z.infer<typeof CreateCollectionRequestSchema>;

export const UpdateCollectionRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export type UpdateCollectionRequest = z.infer<typeof UpdateCollectionRequestSchema>;

export const CollectionMembershipSchema = z
  .object({
    collectionId: PublicIdSchema,
    bookId: PublicIdSchema,
    addedAt: z.string().datetime(),
  })
  .strict();

export type CollectionMembership = z.infer<typeof CollectionMembershipSchema>;

export const CollectionMembershipEnvelopeSchema = createDataEnvelopeSchema(
  CollectionMembershipSchema,
);

export type CollectionMembershipEnvelope = z.infer<typeof CollectionMembershipEnvelopeSchema>;
