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

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
const REJECTED_HTTP_STATUSES = new Set([400, 401, 403, 422]);

export interface WaterfallAiClientOptions {
  readonly allowlist: AiAllowlist;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly now?: (() => Date) | undefined;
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

function parseCompletionPayload(
  raw: unknown,
  fallbackModelId: string,
): ParsedCompletionPayload | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }
  const firstChoice = choices[0];
  if (typeof firstChoice !== "object" || firstChoice === null || Array.isArray(firstChoice)) {
    return null;
  }
  const choiceRecord = firstChoice as Record<string, unknown>;
  const message = choiceRecord.message;
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return null;
  }
  const content = (message as Record<string, unknown>).content;
  if (typeof content !== "string" || content.trim().length === 0) {
    return null;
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
  const rawFinishReason =
    typeof choiceRecord.finish_reason === "string" ? choiceRecord.finish_reason : undefined;

  return {
    text: content,
    reportedModelId,
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(rawFinishReason !== undefined ? { rawFinishReason } : {}),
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

  constructor(options: WaterfallAiClientOptions) {
    this.allowlist = options.allowlist;
    this.env = options.env;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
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
      throw new AiUnavailableError("No configured AI providers available for task");
    }

    const timeoutMs =
      Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
        ? Math.trunc(request.timeoutMs)
        : 10_000;
    const temperature = request.temperature ?? 0.2;

    let timeoutCount = 0;

    for (const { entry, config } of candidates) {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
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
          body: JSON.stringify({
            model: entry.modelId,
            messages: [
              { role: "system", content: request.systemInstruction },
              { role: "user", content: request.userContent },
            ],
            max_tokens: Math.min(request.maxOutputTokens, entry.maxOutputTokens),
            temperature,
            tools: [],
          }),
        });
      } catch (error) {
        if (isAbortError(error, controller.signal)) {
          timeoutCount += 1;
          continue;
        }
        if (error instanceof TypeError) {
          continue;
        }
        throw new AiProviderError("AI provider request failed");
      } finally {
        clearTimeout(timer);
      }

      if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
        continue;
      }

      if (REJECTED_HTTP_STATUSES.has(response.status)) {
        throw new AiProviderRejectedError(`AI provider rejected request (${response.status})`);
      }

      if (!response.ok) {
        throw new AiProviderError(`AI provider returned error (${response.status})`);
      }

      let rawBody: unknown;
      try {
        rawBody = await response.json();
      } catch {
        throw new AiProviderRejectedError("AI provider returned malformed JSON");
      }

      const parsed = parseCompletionPayload(rawBody, entry.modelId);
      if (parsed === null) {
        throw new AiProviderRejectedError("AI provider returned empty or invalid completion");
      }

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

    if (timeoutCount === candidates.length) {
      throw new AiTimeoutError("All configured AI provider attempts timed out");
    }
    throw new AiUnavailableError("All configured AI providers are currently unavailable");
  }
}
