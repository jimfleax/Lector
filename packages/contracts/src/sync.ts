import { z } from "zod";
import {
  PublicIdSchema,
  createDataEnvelopeSchema,
  createPaginatedEnvelopeSchema,
} from "./envelope.js";

/**
 * Pure-Zod v3 sync protocol contracts (Gate 0 A2: NO POST /sync/ack schema).
 * Must remain free of @lector/domain and node:* imports.
 */

export const SYNC_ENTITY_TYPES = [
  "book",
  "book_preferences",
  "collection",
  "collection_membership",
  "reading_progress",
  "annotation",
  "vocabulary_entry",
  "reading_goal",
  "reading_session",
] as const;

export const SyncEntityTypeSchema = z.enum(SYNC_ENTITY_TYPES);
export type SyncEntityType = z.infer<typeof SyncEntityTypeSchema>;

export const SYNC_OPERATION_TYPES = ["create", "update", "delete", "checkpoint"] as const;
export const SyncOperationTypeSchema = z.enum(SYNC_OPERATION_TYPES);
export type SyncOperationType = z.infer<typeof SyncOperationTypeSchema>;

export const OUTBOX_OPERATION_STATUSES = [
  "pending",
  "in_flight",
  "acknowledged",
  "conflict",
  "failed_permanent",
] as const;
export const OutboxOperationStatusSchema = z.enum(OUTBOX_OPERATION_STATUSES);
export type OutboxOperationStatus = z.infer<typeof OutboxOperationStatusSchema>;

export const OFFLINE_BINARY_STATUSES = [
  "downloaded",
  "downloading",
  "partial",
  "evicted",
  "missing",
  "failed",
] as const;
export const OfflineBinaryStatusSchema = z.enum(OFFLINE_BINARY_STATUSES);
export type OfflineBinaryStatus = z.infer<typeof OfflineBinaryStatusSchema>;

export const SYNC_PUSH_MAX_OPERATIONS = 50;
export const MAX_SYNC_OPERATION_PAYLOAD_BYTES = 128 * 1024;
export const SYNC_PULL_DEFAULT_LIMIT = 50;
export const SYNC_PULL_MAX_LIMIT = 100;

const utf8Encoder = new TextEncoder();

function isWithinPayloadByteLimit(value: Record<string, unknown>, maxBytes: number): boolean {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return false;
    return utf8Encoder.encode(serialized).length <= maxBytes;
  } catch {
    return false;
  }
}

export const SyncPayloadSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => isWithinPayloadByteLimit(value, MAX_SYNC_OPERATION_PAYLOAD_BYTES), {
    message: `Sync payload must serialize to at most ${MAX_SYNC_OPERATION_PAYLOAD_BYTES} bytes`,
  });

export type SyncPayload = z.infer<typeof SyncPayloadSchema>;

/**
 * Accepts UUID public IDs and composite membership IDs (e.g. `${collectionId}:${bookId}`).
 */
export const SyncEntityPublicIdSchema = z.string().trim().min(1).max(256);
export type SyncEntityPublicId = z.infer<typeof SyncEntityPublicIdSchema>;

export const SyncPushOperationSchema = z
  .object({
    operationId: PublicIdSchema,
    deviceId: z.string().trim().min(1).max(128),
    sequence: z.number().int().min(0),
    entityType: SyncEntityTypeSchema,
    entityPublicId: SyncEntityPublicIdSchema,
    operationType: SyncOperationTypeSchema,
    baseRevision: z.number().int().min(0).nullable().optional(),
    payload: SyncPayloadSchema,
    createdAt: z.string().datetime(),
  })
  .strict();

export type SyncPushOperation = z.infer<typeof SyncPushOperationSchema>;

export const SyncPushRequestSchema = z
  .object({
    operations: z.array(SyncPushOperationSchema).min(1).max(SYNC_PUSH_MAX_OPERATIONS),
  })
  .strict();

export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export const SYNC_PUSH_RESULT_STATUSES = ["applied", "duplicate", "conflict", "rejected"] as const;
export const SyncPushResultStatusSchema = z.enum(SYNC_PUSH_RESULT_STATUSES);
export type SyncPushResultStatus = z.infer<typeof SyncPushResultStatusSchema>;

export const SyncPushResultItemSchema = z
  .object({
    operationId: PublicIdSchema,
    status: SyncPushResultStatusSchema,
    serverRevision: z.number().int().min(0).nullable().optional(),
    conflictId: PublicIdSchema.nullable().optional(),
    reason: z.string().min(1).max(256).nullable().optional(),
  })
  .strict();

export type SyncPushResultItem = z.infer<typeof SyncPushResultItemSchema>;

export const SyncPushResponseDataSchema = z
  .object({
    results: z.array(SyncPushResultItemSchema),
    serverTime: z.string().datetime(),
  })
  .strict();

export type SyncPushResponseData = z.infer<typeof SyncPushResponseDataSchema>;

export const SyncPushResponseEnvelopeSchema = createDataEnvelopeSchema(SyncPushResponseDataSchema);
export type SyncPushResponseEnvelope = z.infer<typeof SyncPushResponseEnvelopeSchema>;

export const SyncEntityWatermarkSchema = z
  .object({
    ts: z.string().datetime(),
    id: SyncEntityPublicIdSchema,
  })
  .strict();

export type SyncEntityWatermark = z.infer<typeof SyncEntityWatermarkSchema>;

export const SyncCursorWatermarkSchema = z
  .object({
    v: z.literal(1),
    watermarks: z
      .object({
        book: SyncEntityWatermarkSchema.optional(),
        book_preferences: SyncEntityWatermarkSchema.optional(),
        collection: SyncEntityWatermarkSchema.optional(),
        collection_membership: SyncEntityWatermarkSchema.optional(),
        reading_progress: SyncEntityWatermarkSchema.optional(),
        annotation: SyncEntityWatermarkSchema.optional(),
        vocabulary_entry: SyncEntityWatermarkSchema.optional(),
        reading_goal: SyncEntityWatermarkSchema.optional(),
        reading_session: SyncEntityWatermarkSchema.optional(),
      })
      .strict(),
  })
  .strict();

export type SyncCursorWatermark = z.infer<typeof SyncCursorWatermarkSchema>;

export const SyncPullQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).max(4096).optional(),
    limit: z.coerce.number().int().min(1).max(SYNC_PULL_MAX_LIMIT).default(SYNC_PULL_DEFAULT_LIMIT),
  })
  .strict();

export type SyncPullQuery = z.infer<typeof SyncPullQuerySchema>;

export const SyncPullItemSchema = z
  .object({
    entityType: SyncEntityTypeSchema,
    entityPublicId: SyncEntityPublicIdSchema,
    operationType: SyncOperationTypeSchema,
    revision: z.number().int().min(0),
    updatedAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable().optional(),
    data: SyncPayloadSchema.nullable().optional(),
  })
  .strict();

export type SyncPullItem = z.infer<typeof SyncPullItemSchema>;

export const SyncPullResponseDataSchema = z
  .object({
    items: z.array(SyncPullItemSchema),
    nextCursor: z.string().min(1).max(4096).nullable(),
    hasMore: z.boolean(),
    serverTime: z.string().datetime(),
  })
  .strict();

export type SyncPullResponseData = z.infer<typeof SyncPullResponseDataSchema>;

export const SyncPullResponseEnvelopeSchema = createDataEnvelopeSchema(SyncPullResponseDataSchema);
export type SyncPullResponseEnvelope = z.infer<typeof SyncPullResponseEnvelopeSchema>;

export const SYNC_CONFLICT_ENTITY_TYPES = ["annotation", "vocabulary_entry"] as const;
export const SyncConflictEntityTypeSchema = z.enum(SYNC_CONFLICT_ENTITY_TYPES);
export type SyncConflictEntityType = z.infer<typeof SyncConflictEntityTypeSchema>;

export const SYNC_CONFLICT_STATUSES = ["open", "resolved"] as const;
export const SyncConflictStatusSchema = z.enum(SYNC_CONFLICT_STATUSES);
export type SyncConflictStatus = z.infer<typeof SyncConflictStatusSchema>;

export const SYNC_CONFLICT_RESOLUTIONS = ["keep_server", "keep_device", "manual_merge"] as const;
export const SyncConflictResolutionSchema = z.enum(SYNC_CONFLICT_RESOLUTIONS);
export type SyncConflictResolution = z.infer<typeof SyncConflictResolutionSchema>;

export const SyncConflictSchema = z
  .object({
    conflictId: PublicIdSchema,
    entityType: SyncConflictEntityTypeSchema,
    entityPublicId: PublicIdSchema,
    status: SyncConflictStatusSchema,
    serverSnapshot: SyncPayloadSchema,
    clientPayload: SyncPayloadSchema,
    serverRevision: z.number().int().min(0),
    baseRevision: z.number().int().min(0).nullable().optional(),
    deviceId: z.string().trim().min(1).max(128).nullable().optional(),
    createdAt: z.string().datetime(),
    resolvedAt: z.string().datetime().nullable().optional(),
    resolution: SyncConflictResolutionSchema.nullable().optional(),
  })
  .strict();

export type SyncConflict = z.infer<typeof SyncConflictSchema>;

export const SyncConflictListQuerySchema = z
  .object({
    status: SyncConflictStatusSchema.default("open"),
    cursor: z.string().trim().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(SYNC_PULL_MAX_LIMIT).default(SYNC_PULL_DEFAULT_LIMIT),
  })
  .strict();

export type SyncConflictListQuery = z.infer<typeof SyncConflictListQuerySchema>;

export const SyncConflictResolveRequestSchema = z
  .object({
    operationId: PublicIdSchema.optional(),
    choice: SyncConflictResolutionSchema,
    expectedServerRevision: z.number().int().min(0),
    mergedPayload: SyncPayloadSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.choice === "manual_merge" && value.mergedPayload === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "mergedPayload is required when choice is manual_merge",
        path: ["mergedPayload"],
      });
    }
  });

export type SyncConflictResolveRequest = z.infer<typeof SyncConflictResolveRequestSchema>;

export const SyncConflictListEnvelopeSchema = createPaginatedEnvelopeSchema(SyncConflictSchema);
export type SyncConflictListEnvelope = z.infer<typeof SyncConflictListEnvelopeSchema>;

export const SyncConflictResolveEnvelopeSchema = createDataEnvelopeSchema(SyncConflictSchema);
export type SyncConflictResolveEnvelope = z.infer<typeof SyncConflictResolveEnvelopeSchema>;

export const SyncStatusDataSchema = z
  .object({
    serverTime: z.string().datetime(),
    openConflictCount: z.number().int().min(0),
    lastAppliedAt: z.string().datetime().nullable(),
    serverSchemaVersion: z.number().int().min(1),
  })
  .strict();

export type SyncStatusData = z.infer<typeof SyncStatusDataSchema>;

export const SyncStatusResponseEnvelopeSchema = createDataEnvelopeSchema(SyncStatusDataSchema);
export type SyncStatusResponseEnvelope = z.infer<typeof SyncStatusResponseEnvelopeSchema>;
