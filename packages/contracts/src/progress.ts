import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";
import { BookFormatSchema } from "./library.js";

export const ContentFingerprintSchema = z.string().regex(/^[a-fA-F0-9]{64}$/, {
  message: "contentFingerprint must be a 64-character SHA-256 hex digest",
});

function validateOffsetRange(
  value: { startOffset?: number | undefined; endOffset?: number | undefined },
  ctx: z.RefinementCtx,
) {
  if (
    value.startOffset !== undefined &&
    value.endOffset !== undefined &&
    value.endOffset < value.startOffset
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "endOffset must be greater than or equal to startOffset",
      path: ["endOffset"],
    });
  }
}

export const TextQuoteAnchorSchema = z
  .object({
    exact: z.string().min(1).max(2000),
    prefix: z.string().max(500).optional(),
    suffix: z.string().max(500).optional(),
  })
  .strict();

export type TextQuoteAnchor = z.infer<typeof TextQuoteAnchorSchema>;

export const NormalizedRectSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(0).max(1),
    height: z.number().min(0).max(1),
  })
  .strict();

export type NormalizedRect = z.infer<typeof NormalizedRectSchema>;

export const EpubAnchorSchema = z
  .object({
    kind: z.literal("epub"),
    cfi: z.string().min(1).max(2048).optional(),
    href: z.string().min(1).max(1024).optional(),
    progression: z.number().min(0).max(1).optional(),
    cssSelector: z.string().min(1).max(2048).optional(),
    textQuote: TextQuoteAnchorSchema.optional(),
    contentFingerprint: ContentFingerprintSchema.optional(),
  })
  .strict();

export type EpubAnchor = z.infer<typeof EpubAnchorSchema>;

export const PdfAnchorSchema = z
  .object({
    kind: z.literal("pdf"),
    page: z.number().int().min(1).max(100_000),
    rects: z.array(NormalizedRectSchema).max(200).optional(),
    textQuote: TextQuoteAnchorSchema.optional(),
    contentFingerprint: ContentFingerprintSchema.optional(),
  })
  .strict();

export type PdfAnchor = z.infer<typeof PdfAnchorSchema>;

export const TxtAnchorObjectSchema = z
  .object({
    kind: z.literal("txt"),
    offset: z.number().int().min(0),
    startOffset: z.number().int().min(0).optional(),
    endOffset: z.number().int().min(0).optional(),
    textQuote: TextQuoteAnchorSchema.optional(),
    contentFingerprint: ContentFingerprintSchema.optional(),
  })
  .strict();

export const TxtAnchorSchema = TxtAnchorObjectSchema.superRefine(validateOffsetRange);

export type TxtAnchor = z.infer<typeof TxtAnchorSchema>;

export const HtmlAnchorObjectSchema = z
  .object({
    kind: z.literal("html"),
    selector: z.string().min(1).max(2048),
    startOffset: z.number().int().min(0).optional(),
    endOffset: z.number().int().min(0).optional(),
    textQuote: TextQuoteAnchorSchema.optional(),
    contentFingerprint: ContentFingerprintSchema.optional(),
  })
  .strict();

export const HtmlAnchorSchema = HtmlAnchorObjectSchema.superRefine(validateOffsetRange);

export type HtmlAnchor = z.infer<typeof HtmlAnchorSchema>;

export const ReaderAnchorSchema = z
  .discriminatedUnion("kind", [
    EpubAnchorSchema,
    PdfAnchorSchema,
    TxtAnchorObjectSchema,
    HtmlAnchorObjectSchema,
  ])
  .superRefine((anchor, ctx) => {
    if (anchor.kind === "txt" || anchor.kind === "html") {
      validateOffsetRange(anchor, ctx);
    }
  });

export type ReaderAnchor = z.infer<typeof ReaderAnchorSchema>;

export const ReadingProgressSchema = z
  .object({
    bookId: PublicIdSchema,
    format: BookFormatSchema,
    progress: z.number().min(0).max(1),
    anchor: ReaderAnchorSchema.optional(),
    sourceDeviceId: z.string().min(1).max(128).optional(),
    revision: z.number().int().min(0),
    lastReadAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type ReadingProgress = z.infer<typeof ReadingProgressSchema>;

export const ReadingProgressEnvelopeSchema = createDataEnvelopeSchema(ReadingProgressSchema);

export type ReadingProgressEnvelope = z.infer<typeof ReadingProgressEnvelopeSchema>;

export const UpsertReadingProgressRequestSchema = z
  .object({
    progress: z.number().min(0).max(1),
    anchor: ReaderAnchorSchema.optional(),
    sourceDeviceId: z.string().trim().min(1).max(128).optional(),
    revision: z.number().int().min(0).optional(),
    clientTimestamp: z.string().datetime().optional(),
    /** Accepted for backward compatibility; currently ignored by `PUT /api/v1/books/{bookId}/progress`. Use `/api/v1/sync/push` for idempotent `operationId` deduplication. */
    operationId: PublicIdSchema.optional(),
  })
  .strict();

export type UpsertReadingProgressRequest = z.infer<typeof UpsertReadingProgressRequestSchema>;
