import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema, ResponseMetaSchema } from "./envelope.js";

const MAX_ACTIVITY_WINDOW_DAYS = 366;
const MS_PER_DAY = 86_400_000;

const DateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: "Date must use YYYY-MM-DD format",
});

const DateOrDatetimeSchema = z.union([DateKeySchema, z.string().datetime()]);

function parseBoundaryMs(value: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(`${value}T00:00:00.000Z`);
  }
  return Date.parse(value);
}

export const ReadingEstimationMethodSchema = z.literal("active_events_capped_idle_v1");
export type ReadingEstimationMethod = z.infer<typeof ReadingEstimationMethodSchema>;

export const ReadingSessionSourceSchema = z.enum(["web", "desktop"]);
export type ReadingSessionSource = z.infer<typeof ReadingSessionSourceSchema>;

/**
 * Public reading session DTO. Never exposes internal _id or ownerId.
 */
export const ReadingSessionSchema = z
  .object({
    publicId: PublicIdSchema,
    bookId: PublicIdSchema,
    deviceId: z.string().min(1).max(128).optional(),
    startedAt: z.string().datetime(),
    endedAt: z.string().datetime().nullable().optional(),
    durationMs: z.number().int().min(0),
    activeEventCount: z.number().int().min(0),
    idleCapSeconds: z.number().int().positive().max(3600).optional(),
    estimationMethod: ReadingEstimationMethodSchema,
    startProgress: z.number().min(0).max(1).optional(),
    endProgress: z.number().min(0).max(1).optional(),
    pagesRead: z.number().int().min(0).optional(),
    source: ReadingSessionSourceSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    schemaVersion: z.number().int().min(1),
  })
  .strict();

export type ReadingSession = z.infer<typeof ReadingSessionSchema>;

export const ReadingSessionEnvelopeSchema = createDataEnvelopeSchema(ReadingSessionSchema);
export type ReadingSessionEnvelope = z.infer<typeof ReadingSessionEnvelopeSchema>;

export const StartReadingSessionRequestSchema = z
  .object({
    publicId: PublicIdSchema.optional(),
    bookId: PublicIdSchema,
    deviceId: z.string().trim().min(1).max(128).optional(),
    startedAt: z.string().datetime().optional(),
    endedAt: z.string().datetime().nullable().optional(),
    durationMs: z.number().int().min(0).optional(),
    activeEventCount: z.number().int().min(0).optional(),
    idleCapSeconds: z.number().int().positive().max(3600).optional(),
    startProgress: z.number().min(0).max(1).optional(),
    endProgress: z.number().min(0).max(1).optional(),
    pagesRead: z.number().int().min(0).optional(),
    source: ReadingSessionSourceSchema,
  })
  .strict();

export type StartReadingSessionRequest = z.infer<typeof StartReadingSessionRequestSchema>;

export const UpdateReadingSessionRequestSchema = z
  .object({
    endedAt: z.string().datetime().nullable().optional(),
    durationMs: z.number().int().min(0).optional(),
    activeEventCount: z.number().int().min(0).optional(),
    idleCapSeconds: z.number().int().positive().max(3600).optional(),
    endProgress: z.number().min(0).max(1).optional(),
    pagesRead: z.number().int().min(0).optional(),
  })
  .strict();

export type UpdateReadingSessionRequest = z.infer<typeof UpdateReadingSessionRequestSchema>;

export const ReadingActivityQuerySchema = z
  .object({
    from: DateOrDatetimeSchema.optional(),
    to: DateOrDatetimeSchema.optional(),
    bookId: PublicIdSchema.optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()
  .superRefine((query, ctx) => {
    if (query.from === undefined || query.to === undefined) return;
    const fromMs = parseBoundaryMs(query.from);
    const toMs = parseBoundaryMs(query.to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return;
    if (fromMs > toMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "from must be less than or equal to to",
        path: ["from"],
      });
      return;
    }
    const spanDays = (toMs - fromMs) / MS_PER_DAY;
    if (spanDays > MAX_ACTIVITY_WINDOW_DAYS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Activity query window must not exceed ${MAX_ACTIVITY_WINDOW_DAYS} days`,
        path: ["to"],
      });
    }
  });

export type ReadingActivityQuery = z.infer<typeof ReadingActivityQuerySchema>;

export const DailyActivityBucketSchema = z
  .object({
    date: DateKeySchema,
    durationMs: z.number().int().min(0),
    sessionCount: z.number().int().min(0),
    pagesRead: z.number().int().min(0),
    progressDelta: z.number().min(0),
  })
  .strict();

export type DailyActivityBucket = z.infer<typeof DailyActivityBucketSchema>;

export const GoalProgressItemSchema = z
  .object({
    target: z.number().positive(),
    actual: z.number().min(0),
    ratio: z.number().min(0),
    met: z.boolean(),
  })
  .strict();

export type GoalProgressItem = z.infer<typeof GoalProgressItemSchema>;

export const GoalProgressSchema = z
  .object({
    dailyMinutes: GoalProgressItemSchema.optional(),
    weeklyMinutes: GoalProgressItemSchema.optional(),
    dailyPages: GoalProgressItemSchema.optional(),
    weeklyPages: GoalProgressItemSchema.optional(),
  })
  .strict();

export type GoalProgress = z.infer<typeof GoalProgressSchema>;

export const ActivityFormatBreakdownItemSchema = z
  .object({
    format: z.string().min(1).max(32),
    durationMs: z.number().int().min(0),
    sessionCount: z.number().int().min(0),
    pagesRead: z.number().int().min(0),
  })
  .strict();

export type ActivityFormatBreakdownItem = z.infer<typeof ActivityFormatBreakdownItemSchema>;

export const ActivityBookBreakdownItemSchema = z
  .object({
    bookId: PublicIdSchema,
    title: z.string().min(1).max(300),
    format: z.string().min(1).max(32),
    durationMs: z.number().int().min(0),
    sessionCount: z.number().int().min(0),
    pagesRead: z.number().int().min(0),
  })
  .strict();

export type ActivityBookBreakdownItem = z.infer<typeof ActivityBookBreakdownItemSchema>;

export const ActivityStatsSummarySchema = z
  .object({
    totalDurationMs: z.number().int().min(0),
    totalSessions: z.number().int().min(0),
    totalPagesRead: z.number().int().min(0),
    totalProgressDelta: z.number().min(0),
    activeDays: z.number().int().min(0),
    currentStreakDays: z.number().int().min(0),
    longestStreakDays: z.number().int().min(0).optional(),
    avgDailyMinutes: z.number().min(0).optional(),
    formatBreakdown: z.array(ActivityFormatBreakdownItemSchema).optional(),
    bookBreakdown: z.array(ActivityBookBreakdownItemSchema).optional(),
    dailyBuckets: z.array(DailyActivityBucketSchema),
    goalProgress: GoalProgressSchema,
  })
  .strict();

export type ActivityStatsSummary = z.infer<typeof ActivityStatsSummarySchema>;

export const ReadingActivityDataSchema = z
  .object({
    summary: ActivityStatsSummarySchema,
    sessions: z.array(ReadingSessionSchema),
  })
  .strict();

export type ReadingActivityData = z.infer<typeof ReadingActivityDataSchema>;

export const ReadingActivityEnvelopeSchema = z.object({
  data: ReadingActivityDataSchema,
  meta: ResponseMetaSchema,
});

export type ReadingActivityEnvelope = z.infer<typeof ReadingActivityEnvelopeSchema>;

export const ReadingGoalSchema = z
  .object({
    dailyTargetMinutes: z.number().int().min(1).max(1440).optional(),
    weeklyTargetMinutes: z.number().int().min(1).max(10080).optional(),
    dailyTargetPages: z.number().int().min(1).max(10000).optional(),
    weeklyTargetPages: z.number().int().min(1).max(70000).optional(),
    timezone: z.string().min(1).max(64).optional(),
    updatedAt: z.string().datetime(),
    revision: z.number().int().min(0),
  })
  .strict();

export type ReadingGoal = z.infer<typeof ReadingGoalSchema>;

export const UpsertReadingGoalRequestSchema = z
  .object({
    dailyTargetMinutes: z.number().int().min(1).max(1440).nullable().optional(),
    weeklyTargetMinutes: z.number().int().min(1).max(10080).nullable().optional(),
    dailyTargetPages: z.number().int().min(1).max(10000).nullable().optional(),
    weeklyTargetPages: z.number().int().min(1).max(70000).nullable().optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export type UpsertReadingGoalRequest = z.infer<typeof UpsertReadingGoalRequestSchema>;

export const ReadingGoalEnvelopeSchema = createDataEnvelopeSchema(ReadingGoalSchema);
export type ReadingGoalEnvelope = z.infer<typeof ReadingGoalEnvelopeSchema>;
