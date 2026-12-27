import { z } from "zod";
import { createDataEnvelopeSchema } from "./envelope.js";

export const AI_CONSENT_VERSION = "2026-12-v1" as const;

export const AI_REQUEST_LIMITS = {
  defineMaxChars: 120,
  explainMaxChars: 1500,
  translateMaxChars: 1500,
  maxContextBeforeChars: 400,
  maxContextAfterChars: 400,
  maxCombinedInputChars: 2300,
  maxLanguageLength: 16,
} as const;

export const AiTaskSchema = z.enum(["define", "explain", "translate"]);
export type AiTask = z.infer<typeof AiTaskSchema>;

export const AiCacheScopeSchema = z.enum(["shared_public", "user_private"]);
export type AiCacheScope = z.infer<typeof AiCacheScopeSchema>;

export const AiRetentionClassSchema = z.enum(["safety_only_disclosed", "no_retention_documented"]);
export type AiRetentionClass = z.infer<typeof AiRetentionClassSchema>;

/**
 * Strict POST /api/v1/ai/requests body.
 * Rejects unknown fields including client-supplied model, provider, or ownerId.
 */
export const AiRequestSchema = z
  .object({
    requestId: z.string().uuid(),
    task: AiTaskSchema,
    selectedText: z.string().trim().min(1).max(AI_REQUEST_LIMITS.explainMaxChars),
    contextBefore: z.string().max(AI_REQUEST_LIMITS.maxContextBeforeChars).optional(),
    contextAfter: z.string().max(AI_REQUEST_LIMITS.maxContextAfterChars).optional(),
    sourceLanguage: z.string().trim().min(1).max(AI_REQUEST_LIMITS.maxLanguageLength).optional(),
    targetLanguage: z.string().trim().min(1).max(AI_REQUEST_LIMITS.maxLanguageLength).optional(),
    consentVersion: z.string().trim().min(1).max(64),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.task === "define" && value.selectedText.length > AI_REQUEST_LIMITS.defineMaxChars) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["selectedText"],
        message: `define selectedText must not exceed ${AI_REQUEST_LIMITS.defineMaxChars} characters`,
      });
    }
    if (value.task === "translate" && !value.targetLanguage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetLanguage"],
        message: "targetLanguage is required for translate requests",
      });
    }
    const combinedLength =
      value.selectedText.length +
      (value.contextBefore?.length ?? 0) +
      (value.contextAfter?.length ?? 0);
    if (combinedLength > AI_REQUEST_LIMITS.maxCombinedInputChars) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["selectedText"],
        message: `Combined input must not exceed ${AI_REQUEST_LIMITS.maxCombinedInputChars} characters`,
      });
    }
  });

export type AiRequest = z.infer<typeof AiRequestSchema>;

export const AiResponseDataSchema = z
  .object({
    requestId: z.string().uuid(),
    task: AiTaskSchema,
    outputText: z.string().max(8000),
    cacheScope: AiCacheScopeSchema,
    cacheHit: z.boolean(),
    modelId: z.string().min(1).max(200),
    providerSlug: z.string().min(1).max(100),
    retentionClass: AiRetentionClassSchema,
    latencyMs: z.number().int().min(0).optional(),
    remainingDailyForTask: z.number().int().min(0).optional(),
  })
  .strict();

export type AiResponseData = z.infer<typeof AiResponseDataSchema>;

export const AiResponseEnvelopeSchema = createDataEnvelopeSchema(AiResponseDataSchema);
export type AiResponseEnvelope = z.infer<typeof AiResponseEnvelopeSchema>;

export const AiTaskUsageBucketSchema = z
  .object({
    used: z.number().int().min(0),
    limit: z.number().int().min(0),
    remaining: z.number().int().min(0),
    cacheHits: z.number().int().min(0),
  })
  .strict();

export type AiTaskUsageBucket = z.infer<typeof AiTaskUsageBucketSchema>;

export const AiUsageDataSchema = z
  .object({
    available: z.boolean(),
    policyVersion: z.string().min(1).max(64),
    dateUtc: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    tasks: z
      .object({
        define: AiTaskUsageBucketSchema,
        explain: AiTaskUsageBucketSchema,
        translate: AiTaskUsageBucketSchema,
      })
      .strict(),
    tokens: z
      .object({
        used: z.number().int().min(0),
        limit: z.number().int().min(0),
        remaining: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();

export type AiUsageData = z.infer<typeof AiUsageDataSchema>;

export const AiUsageEnvelopeSchema = createDataEnvelopeSchema(AiUsageDataSchema);
export type AiUsageEnvelope = z.infer<typeof AiUsageEnvelopeSchema>;

export const AiCapabilitiesDataSchema = z
  .object({
    available: z.boolean(),
    consentVersion: z.string().min(1).max(64),
    policyVersion: z.string().min(1).max(64),
    tasks: z
      .object({
        define: z.boolean(),
        explain: z.boolean(),
        translate: z.boolean(),
      })
      .strict(),
    limits: z
      .object({
        defineMaxChars: z.number().int().positive(),
        explainMaxChars: z.number().int().positive(),
        translateMaxChars: z.number().int().positive(),
        maxContextBeforeChars: z.number().int().positive(),
        maxContextAfterChars: z.number().int().positive(),
        maxCombinedInputChars: z.number().int().positive(),
      })
      .strict(),
    retentionDisclosure: z.string().min(1).max(500),
  })
  .strict();

export type AiCapabilitiesData = z.infer<typeof AiCapabilitiesDataSchema>;

export const AiCapabilitiesEnvelopeSchema = createDataEnvelopeSchema(AiCapabilitiesDataSchema);
export type AiCapabilitiesEnvelope = z.infer<typeof AiCapabilitiesEnvelopeSchema>;
