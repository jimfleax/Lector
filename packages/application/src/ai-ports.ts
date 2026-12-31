/**
 * @lector/application — AI provider, cache, usage, allowlist, and hash port interfaces.
 * Pure TypeScript — zero node, framework, database, browser, or app imports.
 */

import type {
  AiAllowlistEntry,
  AiCacheScope,
  AiRetentionClass,
  AiTask,
  PublicId,
} from "@lector/domain";

export const AI_ERROR_CODES = [
  "AI_CONSENT_REQUIRED",
  "AI_PAYLOAD_TOO_LARGE",
  "AI_QUOTA_EXCEEDED",
  "AI_PROVIDER_ERROR",
  "AI_PROVIDER_REJECTED",
  "AI_UNAVAILABLE",
  "AI_TIMEOUT",
] as const;

export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

export class AiServiceError extends Error {
  readonly code: AiErrorCode;
  readonly statusCode: number;
  readonly retryAfterSeconds?: number | undefined;

  constructor(
    code: AiErrorCode,
    statusCode: number,
    message: string,
    retryAfterSeconds?: number | undefined,
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export class AiConsentRequiredError extends AiServiceError {
  constructor(message = "Please agree to the AI notice before using AI tools.") {
    super("AI_CONSENT_REQUIRED", 400, message);
  }
}

export class AiPayloadTooLargeError extends AiServiceError {
  constructor(message = "That selection is too long for AI. Please select a shorter passage.") {
    super("AI_PAYLOAD_TOO_LARGE", 413, message);
  }
}

export class AiQuotaExceededError extends AiServiceError {
  constructor(message = "You've reached your AI limit for now. Please try again later.", retryAfterSeconds?: number | undefined) {
    super("AI_QUOTA_EXCEEDED", 429, message, retryAfterSeconds);
  }
}

export class AiProviderError extends AiServiceError {
  constructor(message = "AI had trouble responding. Please try again.") {
    super("AI_PROVIDER_ERROR", 502, message);
  }
}

export class AiProviderRejectedError extends AiServiceError {
  constructor(message = "AI couldn't process that response. Please try again.") {
    super("AI_PROVIDER_REJECTED", 502, message);
  }
}

export class AiUnavailableError extends AiServiceError {
  constructor(message = "AI is temporarily unavailable. Please try again later.") {
    super("AI_UNAVAILABLE", 503, message);
  }
}

export class AiTimeoutError extends AiServiceError {
  constructor(message = "AI took too long to respond. Please try again.") {
    super("AI_TIMEOUT", 504, message);
  }
}

export interface AiProviderRequest {
  readonly modelId: string;
  readonly providerSlug: string;
  readonly task: AiTask;
  readonly systemInstruction: string;
  readonly userContent: string;
  readonly maxOutputTokens: number;
  readonly temperature?: number | undefined;
  readonly requestId: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}

export interface AiProviderResponse {
  readonly text: string;
  readonly reportedModelId: string;
  readonly reportedProviderSlug: string;
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly latencyMs: number;
  readonly rawFinishReason?: string | undefined;
}

export interface AiProviderCapabilities {
  readonly configured: boolean;
  readonly availableTasks: readonly AiTask[];
}

export interface AiProvider {
  generate(request: AiProviderRequest): Promise<AiProviderResponse>;
  generateStream?(
    request: AiProviderRequest,
    onChunk: (delta: string) => void,
  ): Promise<AiProviderResponse>;
  getCapabilities(): Promise<AiProviderCapabilities>;
}

export interface AiCacheEntry {
  readonly cacheKey: string;
  readonly scope: AiCacheScope;
  readonly ownerId: PublicId | null;
  readonly task: AiTask;
  readonly sourceLanguage?: string | undefined;
  readonly targetLanguage?: string | undefined;
  readonly modelId: string;
  readonly providerSlug: string;
  readonly retentionClass: AiRetentionClass;
  readonly promptVersion: string;
  readonly policyVersion: string;
  readonly normalizedInputHash: string;
  readonly responseText: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export interface AiCacheLookup {
  readonly cacheKey: string;
  readonly scope: AiCacheScope;
  readonly ownerId: PublicId | null;
  readonly now: Date;
}

export interface AiCacheRepository {
  findValid(lookup: AiCacheLookup): Promise<AiCacheEntry | null>;
  upsert(entry: AiCacheEntry): Promise<void>;
}

export interface AiQuotaLimits {
  readonly perUserDailyTasks: Readonly<Record<AiTask, number>>;
  readonly perUserDailyTokens: number;
  readonly systemDailyRequests: number;
  readonly systemRpm: number;
}

export type AiQuotaLimitReason =
  "user_task_daily" | "user_token_daily" | "system_daily" | "system_rpm";

export interface AiQuotaReservationInput {
  readonly ownerId: PublicId;
  readonly requestId: string;
  readonly task: AiTask;
  readonly estimatedTokens: number;
  readonly now: Date;
  readonly limits: AiQuotaLimits;
}

export interface AiQuotaReservationResult {
  readonly allowed: boolean;
  readonly remainingDailyForTask: number;
  readonly retryAfterSeconds?: number | undefined;
  readonly reason?: AiQuotaLimitReason | undefined;
}

export interface AiQuotaReleaseInput {
  readonly ownerId: PublicId;
  readonly requestId: string;
  readonly task: AiTask;
  readonly estimatedTokens: number;
  readonly now: Date;
}

export interface AiUsageRecordInput {
  readonly ownerId: PublicId;
  readonly requestId: string;
  readonly task: AiTask;
  readonly cacheHit: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Optional estimate previously reserved by `reserveQuota`, used to reconcile delta. */
  readonly reservedTokens?: number | undefined;
  readonly now: Date;
}

export interface AiTaskUsageSummary {
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  readonly cacheHits: number;
}

export interface AiUsageSummary {
  readonly dateUtc: string;
  readonly tasks: Readonly<Record<AiTask, AiTaskUsageSummary>>;
  readonly tokens: {
    readonly used: number;
    readonly limit: number;
    readonly remaining: number;
  };
}

export interface AiUsageRepository {
  reserveQuota(input: AiQuotaReservationInput): Promise<AiQuotaReservationResult>;
  releaseQuota?(input: AiQuotaReleaseInput): Promise<void>;
  recordUsage(input: AiUsageRecordInput): Promise<void>;
  getUsageSummary(ownerId: PublicId, now: Date, limits: AiQuotaLimits): Promise<AiUsageSummary>;
}

export interface AiAllowlistProvider {
  readonly policyVersion: string;
  getEligibleEntries(task: AiTask, now: Date): readonly AiAllowlistEntry[];
}

/** Injected SHA-256 hex digest port so @lector/application stays free of node:crypto. */
export interface HashService {
  sha256Hex(input: string): string;
}
