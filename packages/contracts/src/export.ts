import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";

export const ExportJobStateSchema = z.enum(["pending", "streaming", "completed", "failed"]);
export type ExportJobState = z.infer<typeof ExportJobStateSchema>;

export const ExportCountsSchema = z
  .object({
    books: z.number().int().min(0),
    collections: z.number().int().min(0),
    progress: z.number().int().min(0),
    annotations: z.number().int().min(0),
    vocabulary: z.number().int().min(0),
    reviews: z.number().int().min(0),
    goals: z.number().int().min(0),
    sessions: z.number().int().min(0),
    aiHistory: z.number().int().min(0).optional(),
  })
  .strict();

export type ExportCounts = z.infer<typeof ExportCountsSchema>;

export const ExportManifestSchema = z
  .object({
    formatVersion: z.string().trim().min(1).max(64),
    exportedAt: z.string().datetime(),
    jobId: PublicIdSchema,
    excludesCommercialBinaries: z.literal(true),
    includeAiHistory: z.boolean(),
    counts: ExportCountsSchema,
    files: z.array(z.string().min(1).max(255)),
  })
  .strict();

export type ExportManifest = z.infer<typeof ExportManifestSchema>;

export const ExportJobSchema = z
  .object({
    publicId: PublicIdSchema,
    state: ExportJobStateSchema,
    counts: ExportCountsSchema,
    byteSize: z.number().int().min(0).optional(),
    excludesCommercialBinaries: z.literal(true),
    includeAiHistory: z.boolean(),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().optional(),
    errorCode: z.string().min(1).max(128).optional(),
  })
  .strict();

export type ExportJob = z.infer<typeof ExportJobSchema>;

export const ExportJobListDataSchema = z
  .object({
    jobs: z.array(ExportJobSchema),
  })
  .strict();

export type ExportJobListData = z.infer<typeof ExportJobListDataSchema>;

export const ExportJobListEnvelopeSchema = createDataEnvelopeSchema(ExportJobListDataSchema);
export type ExportJobListEnvelope = z.infer<typeof ExportJobListEnvelopeSchema>;

export const CreateExportRequestSchema = z
  .object({
    includeAiHistory: z.boolean().default(false),
  })
  .strict();

export type CreateExportRequest = z.infer<typeof CreateExportRequestSchema>;
