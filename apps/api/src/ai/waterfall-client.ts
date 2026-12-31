import {
  type AiProvider,
  type AiProviderCapabilities,
  AiProviderError,
  AiProviderRejectedError,
  type AiProviderRequest,
  type AiProviderResponse,
  AiTimeoutError,
  AiUnavailableError,
} from "@lector/application";
import {
  AI_TASKS,
  type AiAllowlist,
  type AiAllowlistEntry,
  type AiTask,
  getEligibleAiEntriesForTask,
  orderEligibleAiEntriesForTask,
} from "@lector/domain";
import { type ResolvedProviderConfig, resolveProviderConfig } from "./allowlist-loader.js";

const RETRYABLE_HTTP_STATUSES = new Set([401, 429, 500, 502, 503, 504]);
const REJECTED_HTTP_STATUSES = new Set([400, 403, 422]);

export const FLASH_LITE_TIMEOUT_MS = 4_000;
export const CLOUDFLARE_TIMEOUT_MS = 4_000;
export const GEMMA4_TIMEOUT_MS = 3_500;
export const DEFAULT_TIER_TIMEOUT_MS = 4_000;
export const STREAM_IDLE_TIMEOUT_MS = 10_000;

export const COOLDOWN_BASE_5XX_MS = 180_000;
export const COOLDOWN_MAX_5XX_MS = 600_000;
export const COOLDOWN_BASE_429_MS = 60_000;
export const COOLDOWN_MAX_429_MS = 300_000;
export const COOLDOWN_SOFT_EMPTY_MS = 60_000;
export const COOLDOWN_MIN_RETRY_AFTER_MS = 1_000;

export type ModelCooldownReason =
  | "auth_error"
  | "rate_limit"
  | "server_error"
  | "timeout"
  | "network"
  | "empty_after_thought";

interface ModelCooldownState {
  cooldownUntilMs: number;
  consecutiveFailures: number;
}

/**
 * Parses an HTTP `Retry-After` header (RFC 9110 delta-seconds or HTTP-date) into
 * clamped milliseconds, or `undefined` when missing/invalid/non-positive.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number,
  maxMs: number = COOLDOWN_MAX_429_MS,
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed === "") {
    return undefined;
  }
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return undefined;
    }
    return Math.max(COOLDOWN_MIN_RETRY_AFTER_MS, Math.min(seconds * 1_000, maxMs));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diffMs = dateMs - nowMs;
    if (diffMs <= 0) {
      return undefined;
    }
    return Math.max(COOLDOWN_MIN_RETRY_AFTER_MS, Math.min(diffMs, maxMs));
  }
  return undefined;
}

/**
 * Computes cooldown duration using Retry-After (for 429) or bounded exponential backoff:
 * - 429 (rate limit): min(60s * 2^min(k-1, 4), 300s)
 * - 5xx / timeout / network: min(180s * 2^min(k-1, 2), 600s)
 * - empty_after_thought: fixed soft cooldown (60s)
 */
export function computeModelCooldownMs(
  reason: ModelCooldownReason,
  consecutiveFailures: number,
  retryAfterHeader?: string | null,
  nowMs = Date.now(),
): number {
  const k = Math.max(1, Math.trunc(consecutiveFailures));
  if (reason === "rate_limit") {
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader, nowMs, COOLDOWN_MAX_429_MS);
    if (retryAfterMs !== undefined) {
      return retryAfterMs;
    }
    return Math.min(COOLDOWN_BASE_429_MS * 2 ** Math.min(k - 1, 4), COOLDOWN_MAX_429_MS);
  }
  if (reason === "empty_after_thought") {
    return COOLDOWN_SOFT_EMPTY_MS;
  }
  return Math.min(COOLDOWN_BASE_5XX_MS * 2 ** Math.min(k - 1, 2), COOLDOWN_MAX_5XX_MS);
}

/**
 * In-memory per-model cooldown tracker (circuit breaker) keyed by `providerSlug:modelId`.
 * Skips cooling models in O(1) and probes only the single soonest-to-expire model when
 * every candidate is cooling.
 */
export class ModelCooldownTracker {
  private readonly states = new Map<string, ModelCooldownState>();

  private keyFor(entry: Pick<AiAllowlistEntry, "providerSlug" | "modelId">): string {
    return `${entry.providerSlug}:${entry.modelId}`;
  }

  getCooldownUntil(
    entry: Pick<AiAllowlistEntry, "providerSlug" | "modelId">,
    nowMs: number,
  ): number | null {
    const key = this.keyFor(entry);
    const state = this.states.get(key);
    if (!state) {
      return null;
    }
    if (state.cooldownUntilMs <= nowMs) {
      return null;
    }
    return state.cooldownUntilMs;
  }

  isCooling(entry: Pick<AiAllowlistEntry, "providerSlug" | "modelId">, nowMs: number): boolean {
    return this.getCooldownUntil(entry, nowMs) !== null;
  }

  recordFailure(
    entry: Pick<AiAllowlistEntry, "providerSlug" | "modelId">,
    reason: ModelCooldownReason,
    nowMs: number,
    retryAfterHeader?: string | null,
  ): number {
    const key = this.keyFor(entry);
    const prev = this.states.get(key);
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    const durationMs = computeModelCooldownMs(reason, consecutiveFailures, retryAfterHeader, nowMs);
    const cooldownUntilMs = nowMs + durationMs;
    this.states.set(key, { cooldownUntilMs, consecutiveFailures });
    return cooldownUntilMs;
  }

  recordSuccess(entry: Pick<AiAllowlistEntry, "providerSlug" | "modelId">): void {
    this.states.delete(this.keyFor(entry));
  }

  /**
   * Partitions ordered candidates into active (ready) models. If every model is currently
   * cooling, returns a single-element half-open probe containing the soonest-to-expire model.
   */
  selectCandidates<
    T extends { readonly entry: Pick<AiAllowlistEntry, "providerSlug" | "modelId"> },
  >(candidates: readonly T[], nowMs: number): readonly T[] {
    if (candidates.length === 0) {
      return [];
    }
    const active: T[] = [];
    let soonestCandidate: T | null = null;
    let soonestUntil = Number.POSITIVE_INFINITY;

    for (const candidate of candidates) {
      const until = this.getCooldownUntil(candidate.entry, nowMs);
      if (until === null) {
        active.push(candidate);
      } else if (until < soonestUntil) {
        soonestUntil = until;
        soonestCandidate = candidate;
      }
    }

    if (active.length > 0) {
      return active;
    }
    return soonestCandidate !== null ? [soonestCandidate] : [];
  }
}

function isGemma4Model(modelId: string): boolean {
  return modelId.startsWith("gemma-4-");
}

export function resolveAttemptTimeoutMs(
  entry: Pick<AiAllowlistEntry, "modelId" | "providerSlug">,
  baseTimeoutMs: number,
): number {
  const tierCapMs = isGemma4Model(entry.modelId)
    ? GEMMA4_TIMEOUT_MS
    : entry.modelId.includes("flash-lite")
      ? FLASH_LITE_TIMEOUT_MS
      : entry.providerSlug === "cloudflare-workers-ai"
        ? CLOUDFLARE_TIMEOUT_MS
        : DEFAULT_TIER_TIMEOUT_MS;
  return Math.min(baseTimeoutMs, tierCapMs);
}

function buildProviderRequestBody(
  entry: AiAllowlistEntry,
  request: AiProviderRequest,
  temperature: number,
  streaming: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: entry.modelId,
    messages: [
      { role: "system", content: request.systemInstruction },
      { role: "user", content: request.userContent },
    ],
    max_tokens: Math.min(request.maxOutputTokens, entry.maxOutputTokens),
    temperature,
    tools: [],
  };
  if (streaming) {
    body.stream = true;
    if (entry.providerSlug === "google-ai-studio") {
      body.stream_options = { include_usage: true };
    }
  }
  // Gemma 4 on Gemini OpenAI-compat accepts thinking_level only via extra_body.google.thinking_config
  // (never top-level, and never combined with thinking_budget).
  if (isGemma4Model(entry.modelId)) {
    body.extra_body = {
      google: {
        thinking_config: {
          thinking_level: "minimal",
        },
      },
    };
  }
  return body;
}

export interface WaterfallAiClientOptions {
  readonly allowlist: AiAllowlist;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly now?: (() => Date) | undefined;
  readonly cooldownTracker?: ModelCooldownTracker | undefined;
}

interface ConfiguredCandidate {
  readonly entry: AiAllowlistEntry;
  readonly config: ResolvedProviderConfig;
}

interface ParsedCompletionPayload {
  readonly text: string;
  readonly reportedModelId: string;
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly rawFinishReason?: string | undefined;
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return true;
  }
  return false;
}

function readOptionalNonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

function stripThoughtBlocks(raw: string): string {
  return raw
    .replace(/<thought>[\s\S]*?<\/thought>/gi, "")
    .replace(/<thought>[\s\S]*$/gi, "")
    .trim();
}

const THOUGHT_OPEN_TAG = "<thought>";
const THOUGHT_CLOSE_TAG = "</thought>";

function longestTagPrefixMatch(text: string, tag: string): number {
  const lower = text.toLowerCase();
  const maxLen = Math.min(text.length, tag.length - 1);
  for (let len = maxLen; len > 0; len -= 1) {
    if (lower.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Stateful streaming filter that removes `<thought>...</thought>` blocks across
 * arbitrary SSE chunk boundaries without flashing hidden reasoning tokens.
 */
class ThoughtStreamFilter {
  private buffer = "";
  private inThought = false;
  private sawThought = false;
  private leadingWhitespace = true;

  get hadThoughtBlock(): boolean {
    return this.sawThought;
  }

  push(chunk: string): string {
    this.buffer += chunk;
    let output = "";

    while (this.buffer.length > 0) {
      const lower = this.buffer.toLowerCase();
      if (this.inThought) {
        const closeIdx = lower.indexOf(THOUGHT_CLOSE_TAG);
        if (closeIdx >= 0) {
          this.buffer = this.buffer.slice(closeIdx + THOUGHT_CLOSE_TAG.length);
          this.inThought = false;
          continue;
        }
        const partial = longestTagPrefixMatch(this.buffer, THOUGHT_CLOSE_TAG);
        this.buffer = partial > 0 ? this.buffer.slice(this.buffer.length - partial) : "";
        break;
      }

      const openIdx = lower.indexOf(THOUGHT_OPEN_TAG);
      if (openIdx >= 0) {
        output += this.emitVisible(this.buffer.slice(0, openIdx));
        this.buffer = this.buffer.slice(openIdx + THOUGHT_OPEN_TAG.length);
        this.inThought = true;
        this.sawThought = true;
        continue;
      }

      const partial = longestTagPrefixMatch(this.buffer, THOUGHT_OPEN_TAG);
      const safeEnd = this.buffer.length - partial;
      if (safeEnd > 0) {
        output += this.emitVisible(this.buffer.slice(0, safeEnd));
        this.buffer = this.buffer.slice(safeEnd);
      }
      break;
    }

    return output;
  }

  flush(): string {
    if (this.inThought) {
      this.buffer = "";
      return "";
    }
    const rest = this.emitVisible(this.buffer);
    this.buffer = "";
    return rest;
  }

  private emitVisible(raw: string): string {
    if (raw === "") {
      return "";
    }
    if (this.leadingWhitespace) {
      const trimmed = raw.trimStart();
      if (trimmed === "") {
        return "";
      }
      this.leadingWhitespace = false;
      return trimmed;
    }
    return raw;
  }
}

function linkAbortSignals(
  timeoutController: AbortController,
  externalSignal: AbortSignal | undefined,
): () => void {
  if (!externalSignal) {
    return () => {};
  }
  if (externalSignal.aborted) {
    timeoutController.abort();
    return () => {};
  }
  const onAbort = () => timeoutController.abort();
  externalSignal.addEventListener("abort", onAbort, { once: true });
  return () => externalSignal.removeEventListener("abort", onAbort);
}

type ParseCompletionResult =
  | { readonly kind: "ok"; readonly value: ParsedCompletionPayload }
  | { readonly kind: "empty_after_thought" }
  | { readonly kind: "invalid" };

function parseCompletionPayload(raw: unknown, fallbackModelId: string): ParseCompletionResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { kind: "invalid" };
  }
  const record = raw as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return { kind: "invalid" };
  }
  const firstChoice = choices[0];
  if (typeof firstChoice !== "object" || firstChoice === null || Array.isArray(firstChoice)) {
    return { kind: "invalid" };
  }
  const choiceRecord = firstChoice as Record<string, unknown>;
  const message = choiceRecord.message;
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return { kind: "invalid" };
  }
  const content = (message as Record<string, unknown>).content;
  if (typeof content !== "string") {
    return { kind: "invalid" };
  }
  const rawFinishReason =
    typeof choiceRecord.finish_reason === "string" ? choiceRecord.finish_reason : undefined;
  const hasThoughtBlock = /<thought>/i.test(content);
  const cleanedContent = stripThoughtBlocks(content);
  if (cleanedContent.length === 0) {
    if (hasThoughtBlock || rawFinishReason === "length") {
      return { kind: "empty_after_thought" };
    }
    return { kind: "invalid" };
  }

  const reportedModelId =
    typeof record.model === "string" && record.model.trim().length > 0
      ? record.model.trim()
      : fallbackModelId;

  const usage =
    typeof record.usage === "object" && record.usage !== null && !Array.isArray(record.usage)
      ? (record.usage as Record<string, unknown>)
      : undefined;

  const inputTokens =
    usage !== undefined ? readOptionalNonNegativeInt(usage.prompt_tokens) : undefined;
  const outputTokens =
    usage !== undefined ? readOptionalNonNegativeInt(usage.completion_tokens) : undefined;

  return {
    kind: "ok",
    value: {
      text: cleanedContent,
      reportedModelId,
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(rawFinishReason !== undefined ? { rawFinishReason } : {}),
    },
  };
}

/**
 * Unified OpenAI-compatible multi-provider AI waterfall client.
 * Uses injected `fetch` with zero provider SDKs, zero tools/function calling,
 * strict redirect denial (`redirect: "error"`), and zero logging of keys, prompts, or bodies.
 */
export class WaterfallAiClient implements AiProvider {
  private readonly allowlist: AiAllowlist;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly cooldownTracker: ModelCooldownTracker;

  constructor(options: WaterfallAiClientOptions) {
    this.allowlist = options.allowlist;
    this.env = options.env;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.cooldownTracker = options.cooldownTracker ?? new ModelCooldownTracker();
  }

  async getCapabilities(): Promise<AiProviderCapabilities> {
    const now = this.now();
    const availableTasks: AiTask[] = [];
    for (const task of AI_TASKS) {
      const eligible = getEligibleAiEntriesForTask(this.allowlist, task, now);
      if (eligible.some((entry) => resolveProviderConfig(entry, this.env) !== null)) {
        availableTasks.push(task);
      }
    }
    return {
      configured: availableTasks.length > 0,
      availableTasks,
    };
  }

  async generate(request: AiProviderRequest): Promise<AiProviderResponse> {
    const now = this.now();
    // Always follow the domain waterfall order so `long_passage` routing (e.g., summarize >= 1200
    // chars -> gemini-3.5-flash-lite first) cannot be bypassed by a caller's default modelId.
    const ordered = orderEligibleAiEntriesForTask(
      this.allowlist,
      request.task,
      request.userContent.length,
      now,
    );

    const candidates: ConfiguredCandidate[] = [];
    for (const entry of ordered) {
      const config = resolveProviderConfig(entry, this.env);
      if (config !== null) {
        candidates.push({ entry, config });
      }
    }

    if (candidates.length === 0) {
      throw new AiUnavailableError(
        "AI isn't available for this right now. Please try again later.",
      );
    }

    const nowMs = now.getTime();
    const runnableCandidates = this.cooldownTracker.selectCandidates(candidates, nowMs);

    const timeoutMs =
      Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
        ? Math.trunc(request.timeoutMs)
        : 10_000;
    const temperature = request.temperature ?? 0.2;

    let timeoutCount = 0;

    for (const { entry, config } of runnableCandidates) {
      const attemptTimeoutMs = resolveAttemptTimeoutMs(entry, timeoutMs);
      const controller = new AbortController();
      const unlinkSignal = linkAbortSignals(controller, request.signal);
      const timer = setTimeout(() => {
        controller.abort();
      }, attemptTimeoutMs);
      const startedMs = Date.now();

      let response: Response;
      try {
        response = await this.fetchImpl(config.endpointUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          redirect: "error",
          signal: controller.signal,
          body: JSON.stringify(buildProviderRequestBody(entry, request, temperature, false)),
        });
      } catch (error) {
        if (request.signal?.aborted) {
          throw new AiTimeoutError("AI request was cancelled.");
        }
        if (isAbortError(error, controller.signal)) {
          timeoutCount += 1;
          this.cooldownTracker.recordFailure(entry, "timeout", this.now().getTime());
          continue;
        }
        if (error instanceof TypeError) {
          this.cooldownTracker.recordFailure(entry, "network", this.now().getTime());
          continue;
        }
        throw new AiProviderError("AI couldn't finish that request. Please try again.");
      } finally {
        clearTimeout(timer);
        unlinkSignal();
      }

      if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
        await response.body?.cancel().catch(() => {});
        const reason: ModelCooldownReason =
          response.status === 429
            ? "rate_limit"
            : response.status === 401
              ? "auth_error"
              : "server_error";
        this.cooldownTracker.recordFailure(
          entry,
          reason,
          this.now().getTime(),
          response.headers.get("retry-after"),
        );
        continue;
      }

      if (REJECTED_HTTP_STATUSES.has(response.status)) {
        await response.body?.cancel().catch(() => {});
        throw new AiProviderRejectedError(
          "AI couldn't process that request. Please try a shorter selection.",
        );
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new AiProviderError("AI had trouble responding. Please try again.");
      }

      let rawBody: unknown;
      try {
        rawBody = await response.json();
      } catch {
        throw new AiProviderRejectedError("AI returned an unexpected response. Please try again.");
      }

      const parsedResult = parseCompletionPayload(rawBody, entry.modelId);
      if (parsedResult.kind === "empty_after_thought") {
        this.cooldownTracker.recordFailure(entry, "empty_after_thought", this.now().getTime());
        continue;
      }
      if (parsedResult.kind === "invalid") {
        throw new AiProviderRejectedError("AI didn't return a usable answer. Please try again.");
      }
      const parsed = parsedResult.value;
      this.cooldownTracker.recordSuccess(entry);

      return {
        text: parsed.text,
        reportedModelId: parsed.reportedModelId,
        reportedProviderSlug: entry.providerSlug,
        ...(parsed.inputTokens !== undefined ? { inputTokens: parsed.inputTokens } : {}),
        ...(parsed.outputTokens !== undefined ? { outputTokens: parsed.outputTokens } : {}),
        latencyMs: Math.max(0, Date.now() - startedMs),
        ...(parsed.rawFinishReason !== undefined
          ? { rawFinishReason: parsed.rawFinishReason }
          : {}),
      };
    }

    if (timeoutCount === runnableCandidates.length && runnableCandidates.length > 0) {
      throw new AiTimeoutError("AI took too long to respond. Please try again.");
    }
    throw new AiUnavailableError("AI is temporarily unavailable. Please try again later.");
  }

  async generateStream(
    request: AiProviderRequest,
    onChunk: (delta: string) => void,
  ): Promise<AiProviderResponse> {
    const now = this.now();
    const ordered = orderEligibleAiEntriesForTask(
      this.allowlist,
      request.task,
      request.userContent.length,
      now,
    );

    const candidates: ConfiguredCandidate[] = [];
    for (const entry of ordered) {
      const config = resolveProviderConfig(entry, this.env);
      if (config !== null) {
        candidates.push({ entry, config });
      }
    }

    if (candidates.length === 0) {
      throw new AiUnavailableError(
        "AI isn't available for this right now. Please try again later.",
      );
    }

    const nowMs = now.getTime();
    const runnableCandidates = this.cooldownTracker.selectCandidates(candidates, nowMs);

    const timeoutMs =
      Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
        ? Math.trunc(request.timeoutMs)
        : 10_000;
    const temperature = request.temperature ?? 0.2;
    let timeoutCount = 0;

    for (const { entry, config } of runnableCandidates) {
      if (request.signal?.aborted) {
        throw new AiTimeoutError("AI request was cancelled.");
      }

      const attemptTimeoutMs = resolveAttemptTimeoutMs(entry, timeoutMs);
      const controller = new AbortController();
      const unlinkSignal = linkAbortSignals(controller, request.signal);
      let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        controller.abort();
      }, attemptTimeoutMs);
      const resetTimer = (ms: number) => {
        if (timer !== null) {
          clearTimeout(timer);
        }
        timer = setTimeout(() => {
          controller.abort();
        }, ms);
      };
      const startedMs = Date.now();
      let emittedAnyVisible = false;

      try {
        const response = await this.fetchImpl(config.endpointUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          redirect: "error",
          signal: controller.signal,
          body: JSON.stringify(buildProviderRequestBody(entry, request, temperature, true)),
        });

        if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
          await response.body?.cancel().catch(() => {});
          const reason: ModelCooldownReason =
            response.status === 429
              ? "rate_limit"
              : response.status === 401
                ? "auth_error"
                : "server_error";
          this.cooldownTracker.recordFailure(
            entry,
            reason,
            this.now().getTime(),
            response.headers.get("retry-after"),
          );
          continue;
        }
        if (REJECTED_HTTP_STATUSES.has(response.status)) {
          await response.body?.cancel().catch(() => {});
          throw new AiProviderRejectedError(
            "AI couldn't process that request. Please try a shorter selection.",
          );
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new AiProviderError("AI had trouble responding. Please try again.");
        }

        // Headers arrived — widen timeout to stream idle limit so long explanations never clip mid-sentence.
        resetTimer(Math.max(attemptTimeoutMs, STREAM_IDLE_TIMEOUT_MS));

        const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
        if (!contentType.includes("text/event-stream") || !response.body) {
          let rawBody: unknown;
          try {
            rawBody = await response.json();
          } catch {
            throw new AiProviderRejectedError(
              "AI returned an unexpected response. Please try again.",
            );
          }
          const parsedResult = parseCompletionPayload(rawBody, entry.modelId);
          if (parsedResult.kind === "empty_after_thought") {
            this.cooldownTracker.recordFailure(entry, "empty_after_thought", this.now().getTime());
            continue;
          }
          if (parsedResult.kind === "invalid") {
            throw new AiProviderRejectedError(
              "AI didn't return a usable answer. Please try again.",
            );
          }
          this.cooldownTracker.recordSuccess(entry);
          emittedAnyVisible = true;
          onChunk(parsedResult.value.text);
          return {
            text: parsedResult.value.text,
            reportedModelId: parsedResult.value.reportedModelId,
            reportedProviderSlug: entry.providerSlug,
            ...(parsedResult.value.inputTokens !== undefined
              ? { inputTokens: parsedResult.value.inputTokens }
              : {}),
            ...(parsedResult.value.outputTokens !== undefined
              ? { outputTokens: parsedResult.value.outputTokens }
              : {}),
            latencyMs: Math.max(0, Date.now() - startedMs),
            ...(parsedResult.value.rawFinishReason !== undefined
              ? { rawFinishReason: parsedResult.value.rawFinishReason }
              : {}),
          };
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const thoughtFilter = new ThoughtStreamFilter();
        let lineBuffer = "";
        let fullText = "";
        let reportedModelId = entry.modelId;
        let inputTokens: number | undefined;
        let outputTokens: number | undefined;
        let rawFinishReason: string | undefined;

        const processLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) {
            return;
          }
          const payload = line.slice(5).trim();
          if (payload === "" || payload === "[DONE]") {
            return;
          }
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(payload) as Record<string, unknown>;
          } catch {
            return;
          }
          if (typeof parsed.model === "string" && parsed.model.trim().length > 0) {
            reportedModelId = parsed.model.trim();
          }
          const usage =
            typeof parsed.usage === "object" &&
            parsed.usage !== null &&
            !Array.isArray(parsed.usage)
              ? (parsed.usage as Record<string, unknown>)
              : undefined;
          if (usage) {
            const pTok = readOptionalNonNegativeInt(usage.prompt_tokens);
            const cTok = readOptionalNonNegativeInt(usage.completion_tokens);
            if (pTok !== undefined) inputTokens = pTok;
            if (cTok !== undefined) outputTokens = cTok;
          }
          const choices = parsed.choices;
          if (!Array.isArray(choices) || choices.length === 0) {
            return;
          }
          const choice = choices[0];
          if (typeof choice !== "object" || choice === null || Array.isArray(choice)) {
            return;
          }
          const choiceRec = choice as Record<string, unknown>;
          if (typeof choiceRec.finish_reason === "string") {
            rawFinishReason = choiceRec.finish_reason;
          }
          const delta = choiceRec.delta;
          if (typeof delta === "object" && delta !== null && !Array.isArray(delta)) {
            const contentDelta = (delta as Record<string, unknown>).content;
            if (typeof contentDelta === "string" && contentDelta.length > 0) {
              const visible = thoughtFilter.push(contentDelta);
              if (visible.length > 0) {
                emittedAnyVisible = true;
                fullText += visible;
                onChunk(visible);
              }
            }
          }
        };

        let streamFinished = false;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              streamFinished = true;
              break;
            }
            resetTimer(Math.max(attemptTimeoutMs, STREAM_IDLE_TIMEOUT_MS));
            lineBuffer += decoder.decode(value, { stream: true });
            const lines = lineBuffer.split(/\r?\n/);
            lineBuffer = lines.pop() ?? "";
            for (const line of lines) {
              processLine(line);
            }
          }
          lineBuffer += decoder.decode();
          if (lineBuffer.trim().length > 0) {
            processLine(lineBuffer);
          }
          const trailing = thoughtFilter.flush();
          if (trailing.length > 0) {
            emittedAnyVisible = true;
            fullText += trailing;
            onChunk(trailing);
          }
        } finally {
          if (!streamFinished) {
            await reader.cancel().catch(() => {});
          }
          reader.releaseLock();
        }

        const finalText = fullText.trim();
        if (finalText.length === 0) {
          if (thoughtFilter.hadThoughtBlock || rawFinishReason === "length") {
            this.cooldownTracker.recordFailure(entry, "empty_after_thought", this.now().getTime());
            continue;
          }
          throw new AiProviderRejectedError("AI didn't return a usable answer. Please try again.");
        }

        this.cooldownTracker.recordSuccess(entry);
        return {
          text: finalText,
          reportedModelId,
          reportedProviderSlug: entry.providerSlug,
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
          latencyMs: Math.max(0, Date.now() - startedMs),
          ...(rawFinishReason !== undefined ? { rawFinishReason } : {}),
        };
      } catch (error) {
        if (
          error instanceof AiProviderRejectedError ||
          error instanceof AiProviderError ||
          emittedAnyVisible
        ) {
          throw error;
        }
        if (request.signal?.aborted) {
          throw new AiTimeoutError("AI request was cancelled.");
        }
        if (isAbortError(error, controller.signal)) {
          timeoutCount += 1;
          this.cooldownTracker.recordFailure(entry, "timeout", this.now().getTime());
          continue;
        }
        if (error instanceof TypeError) {
          this.cooldownTracker.recordFailure(entry, "network", this.now().getTime());
          continue;
        }
        throw new AiProviderError("AI couldn't finish that request. Please try again.");
      } finally {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        unlinkSignal();
      }
    }

    if (timeoutCount === runnableCandidates.length && runnableCandidates.length > 0) {
      throw new AiTimeoutError("AI took too long to respond. Please try again.");
    }
    throw new AiUnavailableError("AI is temporarily unavailable. Please try again later.");
  }
}
