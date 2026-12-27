import { z } from "zod";
import {
  PublicIdSchema,
  createDataEnvelopeSchema,
  createPaginatedEnvelopeSchema,
} from "./envelope.js";
import {
  ContentFingerprintSchema,
  EpubAnchorSchema,
  HtmlAnchorObjectSchema,
  PdfAnchorSchema,
  TextQuoteAnchorSchema,
  TxtAnchorObjectSchema,
} from "./progress.js";

const BooleanQueryParamSchema = z
  .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
  .default(false);

export const AnnotationTypeSchema = z.enum(["highlight", "note", "bookmark"]);
export type AnnotationType = z.infer<typeof AnnotationTypeSchema>;

export const HighlightColorSchema = z.enum(["yellow", "green", "blue", "pink", "purple", "none"]);
export type HighlightColor = z.infer<typeof HighlightColorSchema>;

export const AnchorStateSchema = z.enum(["resolved", "reanchored", "unresolved"]);
export type AnchorState = z.infer<typeof AnchorStateSchema>;

export const NormalizedAnnotationLocationObjectSchema = z
  .object({
    kind: z.literal("normalized"),
    blockId: z.string().min(1).max(256),
    startOffset: z.number().int().min(0),
    endOffset: z.number().int().min(0),
    textQuote: TextQuoteAnchorSchema.optional(),
    contentFingerprint: ContentFingerprintSchema.optional(),
  })
  .strict();

function validateLocationOffsets(
  location: { startOffset?: number | undefined; endOffset?: number | undefined },
  ctx: z.RefinementCtx,
) {
  if (
    location.startOffset !== undefined &&
    location.endOffset !== undefined &&
    location.endOffset < location.startOffset
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "endOffset must be greater than or equal to startOffset",
      path: ["endOffset"],
    });
  }
}

export const NormalizedAnnotationLocationSchema =
  NormalizedAnnotationLocationObjectSchema.superRefine(validateLocationOffsets);

export type NormalizedAnnotationLocation = z.infer<typeof NormalizedAnnotationLocationSchema>;

export const AnnotationLocationSchema = z
  .discriminatedUnion("kind", [
    EpubAnchorSchema,
    PdfAnchorSchema,
    TxtAnchorObjectSchema,
    HtmlAnchorObjectSchema,
    NormalizedAnnotationLocationObjectSchema,
  ])
  .superRefine((location, ctx) => {
    if (location.kind === "txt" || location.kind === "html" || location.kind === "normalized") {
      validateLocationOffsets(location, ctx);
    }
  });

export type AnnotationLocation = z.infer<typeof AnnotationLocationSchema>;

/**
 * Public annotation DTO. Never exposes internal _id or ownerId.
 */
export const AnnotationRecordSchema = z
  .object({
    publicId: PublicIdSchema,
    bookId: PublicIdSchema,
    type: AnnotationTypeSchema,
    selectedText: z.string().max(2000).optional(),
    note: z.string().max(10000).optional(),
    location: AnnotationLocationSchema,
    color: HighlightColorSchema,
    anchorState: AnchorStateSchema,
    anchorConfidence: z.number().min(0).max(1).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable().optional(),
    revision: z.number().int().min(1),
    schemaVersion: z.number().int().min(1),
  })
  .strict();

export type AnnotationRecord = z.infer<typeof AnnotationRecordSchema>;

export const AnnotationEnvelopeSchema = createDataEnvelopeSchema(AnnotationRecordSchema);
export type AnnotationEnvelope = z.infer<typeof AnnotationEnvelopeSchema>;

export const AnnotationListEnvelopeSchema = createPaginatedEnvelopeSchema(AnnotationRecordSchema);
export type AnnotationListEnvelope = z.infer<typeof AnnotationListEnvelopeSchema>;

/**
 * Strict POST /api/v1/annotations request body.
 * Rejects ownerId, _id, and any unknown properties.
 */
export const CreateAnnotationRequestSchema = z
  .object({
    publicId: PublicIdSchema.optional(),
    bookId: PublicIdSchema,
    type: AnnotationTypeSchema,
    selectedText: z.string().max(2000).optional(),
    note: z.string().max(10000).optional(),
    location: AnnotationLocationSchema,
    color: HighlightColorSchema.optional(),
    anchorState: AnchorStateSchema.optional(),
    anchorConfidence: z.number().min(0).max(1).optional(),
  })
  .strict();

export type CreateAnnotationRequest = z.infer<typeof CreateAnnotationRequestSchema>;

/**
 * Strict PATCH /api/v1/annotations/:annotationId request body.
 */
export const UpdateAnnotationRequestSchema = z
  .object({
    selectedText: z.string().max(2000).nullable().optional(),
    note: z.string().max(10000).nullable().optional(),
    location: AnnotationLocationSchema.optional(),
    color: HighlightColorSchema.optional(),
    anchorState: AnchorStateSchema.optional(),
    anchorConfidence: z.number().min(0).max(1).nullable().optional(),
    baseRevision: z.number().int().min(1).optional(),
  })
  .strict();

export type UpdateAnnotationRequest = z.infer<typeof UpdateAnnotationRequestSchema>;

export const AnnotationListQuerySchema = z
  .object({
    bookId: PublicIdSchema.optional(),
    type: AnnotationTypeSchema.optional(),
    q: z.string().trim().min(1).max(200).optional(),
    anchorState: AnchorStateSchema.optional(),
    includeDeleted: BooleanQueryParamSchema,
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type AnnotationListQuery = z.infer<typeof AnnotationListQuerySchema>;

export const TombstoneDeleteDataSchema = z
  .object({
    deleted: z.literal(true),
    publicId: PublicIdSchema,
    deletedAt: z.string().datetime(),
    revision: z.number().int().min(1),
  })
  .strict();

export type TombstoneDeleteData = z.infer<typeof TombstoneDeleteDataSchema>;

export const TombstoneDeleteEnvelopeSchema = createDataEnvelopeSchema(TombstoneDeleteDataSchema);
export type TombstoneDeleteEnvelope = z.infer<typeof TombstoneDeleteEnvelopeSchema>;
