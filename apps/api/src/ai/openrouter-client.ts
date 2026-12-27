import type { AiAllowlistEntry, AiTask } from "@lector/domain";
import type { MetadataLogger } from "../security/logger.js";

const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_TIMEOUT_MS = 15_000;
const BLOCKED_ROUTER_MODEL_IDS = new Set(["openrouter/auto"]);

export type OpenRouterClientErrorCode =
  | "AI_PROVIDER_REJECTED"
  | "AI_PROVIDER_ERROR"
  | "AI_TIMEOUT"
  | "AI_QUOTA_EXCEEDED"
  | "AI_UNAVAILABLE";

export type OpenRouterClientErrorStatus = 429 | 502 | 503 | 504;

export class OpenRouterClientError extends Error {
  readonly code: OpenRouterClientErrorCode;
  readonly status: OpenRouterClientErrorStatus;
  readonly retryAfterSeconds?: number | undefined;

  constructor(
    code: OpenRouterClientErrorCode,
    message: string,
    status: OpenRouterClientErrorStatus,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "OpenRouterClientError";
    this.code = code;
    this.status = status;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export interface OpenRouterGenerateRequest {
  readonly entry: AiAllowlistEntry;
  readonly task: AiTask;
  readonly systemInstruction: string;
  readonly userContent: string;
  readonly maxOutputTokens: number;
  readonly temperature?: number | undefined;
  readonly requestId: string;
  readonly timeoutMs?: number | undefined;
}

export interface OpenRouterGenerateResponse {
  readonly text: string;
  readonly reportedModelId: string;
  readonly reportedProviderSlug: string;
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly latencyMs: number;
  readonly rawFinishReason?: string | undefined;
}

export interface OpenRouterClientOptions {
  readonly apiKey: string;
  readonly baseUrl?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly now?: (() => Date) | undefined;
  readonly logger?: MetadataLogger | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeBaseUrl(raw: string | undefined): string {
  const value = (raw ?? DEFAULT_OPENROUTER_BASE_URL).trim();
  return value.replace(/\/+$/, "");
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * Parses an HTTP `Retry-After` header (delta-seconds or HTTP-date) into non-negative seconds.
 */
export function parseRetryAfterSeconds(headerValue: string | null, now: Date): number | undefined {
  if (headerValue === null) return undefined;
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined;
  }

  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return undefined;
  const deltaSeconds = Math.ceil((dateMs - now.getTime()) / 1000);
  return deltaSeconds > 0 ? deltaSeconds : 0;
}

function assertEligibleEntry(entry: AiAllowlistEntry, task: AiTask, now: Date): void {
  const nowMs = now.getTime();
  const modelId = readNonEmptyString(entry.modelId);
  const providerSlug = readNonEmptyString(entry.providerSlug);
  const verifiedAtMs = Date.parse(entry.verifiedAt);
  const expiresAtMs = Date.parse(entry.expiresAt);

  if (
    entry.verified !== true ||
    entry.priceInputUsd !== 0 ||
    entry.priceOutputUsd !== 0 ||
    entry.trainingPolicy !== "no" ||
    modelId === null ||
    BLOCKED_ROUTER_MODEL_IDS.has(modelId.toLowerCase()) ||
    providerSlug === null ||
    !Number.isSafeInteger(entry.maxOutputTokens) ||
    entry.maxOutputTokens <= 0 ||
    !Number.isFinite(verifiedAtMs) ||
    verifiedAtMs > nowMs ||
    !Number.isFinite(expiresAtMs) ||
    expiresAtMs <= nowMs ||
    expiresAtMs <= verifiedAtMs ||
    !Array.isArray(entry.supportedTasks) ||
    !entry.supportedTasks.includes(task)
  ) {
    throw new OpenRouterClientError(
      "AI_PROVIDER_REJECTED",
      "Allowlist entry is not eligible for dispatch.",
      502,
    );
  }
}

/**
 * Pure fetch-based OpenRouter client with strict fail-closed free-only routing guarantees.
 * Never logs or echoes API keys, prompts, book text, or response text.
 */
export class OpenRouterAiProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly now: () => Date;
  private readonly logger: MetadataLogger | undefined;

  constructor(options: OpenRouterClientOptions) {
    this.apiKey = options.apiKey.trim();
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger;
  }

  async generate(request: OpenRouterGenerateRequest): Promise<OpenRouterGenerateResponse> {
    if (this.apiKey.length === 0) {
      throw new OpenRouterClientError(
        "AI_UNAVAILABLE",
        "OpenRouter API key is not configured.",
        503,
      );
    }

    const requestStartNow = this.now();
    assertEligibleEntry(request.entry, request.task, requestStartNow);

    const modelId = request.entry.modelId.trim();
    const providerSlug = request.entry.providerSlug.trim();
    const effectiveMaxTokens = Math.min(
      Math.max(1, Math.floor(request.maxOutputTokens)),
      request.entry.maxOutputTokens,
    );

    const payload: Record<string, unknown> = {
      model: modelId,
      provider: {
        allow_fallbacks: false,
        data_collection: "deny",
        only: [providerSlug],
      },
      tools: [],
      max_tokens: effectiveMaxTokens,
      messages: [
        { role: "system", content: request.systemInstruction },
        { role: "user", content: request.userContent },
      ],
    };

    if (request.temperature !== undefined) {
      payload.temperature = request.temperature;
    }

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAtMs = Date.now();

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "X-Request-Id": request.requestId,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        throw new OpenRouterClientError("AI_TIMEOUT", "OpenRouter request timed out.", 504);
      }
      throw new OpenRouterClientError(
        "AI_PROVIDER_ERROR",
        "OpenRouter network request failed.",
        502,
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(
        response.headers.get("retry-after"),
        this.now(),
      );
      throw new OpenRouterClientError(
        "AI_QUOTA_EXCEEDED",
        "OpenRouter rate limit exceeded.",
        429,
        retryAfterSeconds,
      );
    }

    if (response.status >= 500) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_ERROR",
        "OpenRouter upstream server error.",
        502,
      );
    }

    if (!response.ok) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_ERROR",
        "OpenRouter request rejected by upstream.",
        502,
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new OpenRouterClientError(
        "AI_PROVIDER_ERROR",
        "OpenRouter returned invalid JSON.",
        502,
      );
    }

    if (!isPlainRecord(body)) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_REJECTED",
        "Upstream response missing verifiable route metadata.",
        502,
      );
    }

    const reportedModelId = readNonEmptyString(body.model);
    const reportedProviderSlug =
      readNonEmptyString(body.provider) ??
      readNonEmptyString(response.headers.get("x-openrouter-provider"));

    if (reportedModelId === null || reportedProviderSlug === null) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_REJECTED",
        "Upstream response missing verifiable route metadata.",
        502,
      );
    }

    if (reportedModelId !== modelId) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_REJECTED",
        "Upstream response model did not match allowlist entry.",
        502,
      );
    }

    if (reportedProviderSlug.toLowerCase() !== providerSlug.toLowerCase()) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_REJECTED",
        "Upstream response provider did not match allowlist entry.",
        502,
      );
    }

    const choices = Array.isArray(body.choices) ? body.choices : [];
    const firstChoice = isPlainRecord(choices[0]) ? choices[0] : null;
    const message = firstChoice && isPlainRecord(firstChoice.message) ? firstChoice.message : null;
    const text = message ? readNonEmptyString(message.content) : null;
    if (text === null) {
      throw new OpenRouterClientError(
        "AI_PROVIDER_ERROR",
        "OpenRouter returned an empty response.",
        502,
      );
    }

    const usage = isPlainRecord(body.usage) ? body.usage : null;
    const inputTokens = usage ? readNonNegativeInt(usage.prompt_tokens) : undefined;
    const outputTokens = usage ? readNonNegativeInt(usage.completion_tokens) : undefined;
    const rawFinishReason =
      firstChoice && typeof firstChoice.finish_reason === "string"
        ? firstChoice.finish_reason
        : undefined;
    const latencyMs = Math.max(0, Date.now() - startedAtMs);

    this.logger?.info("ai.openrouter.completed", {
      requestId: request.requestId,
      task: request.task,
      modelId: reportedModelId,
      providerSlug: reportedProviderSlug,
      latencyMs,
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
    });

    const result: OpenRouterGenerateResponse = {
      text,
      reportedModelId,
      reportedProviderSlug,
      latencyMs,
    };
    if (inputTokens !== undefined) {
      (result as { inputTokens?: number }).inputTokens = inputTokens;
    }
    if (outputTokens !== undefined) {
      (result as { outputTokens?: number }).outputTokens = outputTokens;
    }
    if (rawFinishReason !== undefined) {
      (result as { rawFinishReason?: string }).rawFinishReason = rawFinishReason;
    }
    return result;
  }
}
