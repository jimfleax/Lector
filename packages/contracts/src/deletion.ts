import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";

export const DeletionStepNameSchema = z.enum([
  "sessions",
  "ai_private_cache",
  "sync_state",
  "user_data",
  "drive_revoke",
  "drive_managed_files",
  "identity_and_user",
]);
export type DeletionStepName = z.infer<typeof DeletionStepNameSchema>;

export const DeletionJobStateSchema = z.enum(["pending", "in_progress", "completed", "failed"]);
export type DeletionJobState = z.infer<typeof DeletionJobStateSchema>;

export const DeletionStepStatusSchema = z.enum([
  "pending",
  "in_progress",
  "completed",
  "failed",
  "skipped",
]);
export type DeletionStepStatus = z.infer<typeof DeletionStepStatusSchema>;

export const DeletionStepSchema = z
  .object({
    name: DeletionStepNameSchema,
    status: DeletionStepStatusSchema,
    attempts: z.number().int().min(0),
    lastErrorCode: z.string().min(1).max(128).optional(),
    completedAt: z.string().datetime().optional(),
  })
  .strict();

export type DeletionStep = z.infer<typeof DeletionStepSchema>;

export const DeletionJobSchema = z
  .object({
    publicId: PublicIdSchema,
    state: DeletionJobStateSchema,
    confirmDeleteManagedDriveFiles: z.boolean(),
    steps: z.array(DeletionStepSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    completedAt: z.string().datetime().optional(),
  })
  .strict();

export type DeletionJob = z.infer<typeof DeletionJobSchema>;

export const StartDeletionRequestSchema = z
  .object({
    confirmAccountDeletion: z.literal(true),
    confirmDeleteManagedDriveFiles: z.boolean().default(false),
  })
  .strict();

export type StartDeletionRequest = z.infer<typeof StartDeletionRequestSchema>;

export const ResumeDeletionRequestSchema = z
  .object({
    resumeToken: z.string().trim().min(8).max(512).optional(),
    /** Retained for backward compatibility with existing web client callers; ignored on resume. */
    confirmDeleteManagedDriveFiles: z.boolean().optional(),
  })
  .strict();

export type ResumeDeletionRequest = z.infer<typeof ResumeDeletionRequestSchema>;

export const DeletionStatusDataSchema = z
  .object({
    job: DeletionJobSchema.nullable(),
    backupRetentionDisclosure: z.string().min(1).max(1000),
    localCleanupInstructions: z.array(z.string().min(1).max(500)),
  })
  .strict();

export type DeletionStatusData = z.infer<typeof DeletionStatusDataSchema>;

export const DeletionStatusEnvelopeSchema = createDataEnvelopeSchema(DeletionStatusDataSchema);
export type DeletionStatusEnvelope = z.infer<typeof DeletionStatusEnvelopeSchema>;

export const StartDeletionResponseDataSchema = z
  .object({
    job: DeletionJobSchema,
    deletionResumeToken: z.string().min(8).max(512).optional(),
    backupRetentionDisclosure: z.string().min(1).max(1000),
    localCleanupInstructions: z.array(z.string().min(1).max(500)),
  })
  .strict();

export type StartDeletionResponseData = z.infer<typeof StartDeletionResponseDataSchema>;

export const StartDeletionEnvelopeSchema = createDataEnvelopeSchema(
  StartDeletionResponseDataSchema,
);
export type StartDeletionEnvelope = z.infer<typeof StartDeletionEnvelopeSchema>;
