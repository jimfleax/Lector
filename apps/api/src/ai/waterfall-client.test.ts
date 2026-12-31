import {
  AiProviderRejectedError,
  type AiProviderRequest,
  AiTimeoutError,
  AiUnavailableError,
} from "@lector/application";
import { describe, expect, it, vi } from "vitest";
import { defaultAllowlistPath, loadAiAllowlistFromFile } from "./allowlist-loader.js";
import {
  COOLDOWN_BASE_429_MS,
  COOLDOWN_BASE_5XX_MS,
  COOLDOWN_MAX_429_MS,
  COOLDOWN_MAX_5XX_MS,
  FLASH_LITE_TIMEOUT_MS,
  GEMMA4_TIMEOUT_MS,
  ModelCooldownTracker,
  WaterfallAiClient,
  computeModelCooldownMs,
  parseRetryAfterMs,
  resolveAttemptTimeoutMs,
} from "./waterfall-client.js";

const VALID_NOW = new Date("2026-12-29T12:00:00.000Z");
const ALLOWLIST = loadAiAllowlistFromFile(defaultAllowlistPath(), VALID_NOW);

const GEMINI_ENV = {
  GEMINI_API_KEY: "secret-gemini-key",
};

function makeRequest(overrides: Partial<AiProviderRequest> = {}): AiProviderRequest {
  return {
    modelId: "gemini-3.5-flash-lite",
    providerSlug: "google-ai-studio",
    task: "define",
    systemInstruction: "Define the word concisely.",
    userContent: "SUPER_SECRET_USER_PROMPT ephemeral",
    maxOutputTokens: 256,
    temperature: 0.2,
    requestId: "req-test-1",
    timeoutMs: 5000,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function completionBody(content: string, model: string): unknown {
  return {
    model,
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 12, completion_tokens: 8 },
  };
}

describe("WaterfallAiClient", () => {
  it("reports configured capabilities when GEMINI_API_KEY is set", async () => {
    const emptyClient = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: {},
      now: () => VALID_NOW,
    });
    expect(await emptyClient.getCapabilities()).toEqual({
      configured: false,
      availableTasks: [],
    });

    const configuredClient = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      now: () => VALID_NOW,
    });
    expect(await configuredClient.getCapabilities()).toEqual({
      configured: true,
      availableTasks: ["define", "explain", "translate", "summarize"],
    });
  });

  it("throws AiUnavailableError when zero providers are configured", async () => {
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: {},
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it("succeeds on primary gemini-3.5-flash-lite with redirect:error, tools:[], and Bearer auth", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(completionBody("Short-lived.", "gemini-3.5-flash-lite")));
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(makeRequest());
    expect(result).toMatchObject({
      text: "Short-lived.",
      reportedModelId: "gemini-3.5-flash-lite",
      reportedProviderSlug: "google-ai-studio",
      inputTokens: 12,
      outputTokens: 8,
      rawFinishReason: "stop",
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const firstCall = fetchImpl.mock.calls[0];
    if (!firstCall) {
      throw new Error("Expected fetch call");
    }
    const [url, init] = firstCall;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.headers).toEqual({
      Authorization: "Bearer secret-gemini-key",
      "Content-Type": "application/json",
    });
    const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(parsedBody).toMatchObject({
      model: "gemini-3.5-flash-lite",
      max_tokens: 256,
      temperature: 0.2,
      tools: [],
    });
    expect(parsedBody.extra_body).toBeUndefined();
    expect(parsedBody.thinking_level).toBeUndefined();
    expect(parsedBody.thinking_budget).toBeUndefined();
    expect(parsedBody.messages).toEqual([
      { role: "system", content: "Define the word concisely." },
      { role: "user", content: "SUPER_SECRET_USER_PROMPT ephemeral" },
    ]);
  });

  it("falls back gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> gemma-4-26b-a4b-it with thinking_level minimal", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "rate limited" }, 429))
      .mockResolvedValueOnce(jsonResponse({ error: "overloaded" }, 503))
      .mockResolvedValueOnce(jsonResponse(completionBody("Fallback ok.", "gemma-4-26b-a4b-it")));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(makeRequest());
    expect(result.reportedModelId).toBe("gemma-4-26b-a4b-it");
    expect(result.reportedProviderSlug).toBe("google-ai-studio");
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    const body1 = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    const body2 = JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body)) as Record<string, unknown>;
    const body3 = JSON.parse(String(fetchImpl.mock.calls[2]?.[1]?.body)) as Record<string, unknown>;

    expect(body1.model).toBe("gemini-3.5-flash-lite");
    expect(body2.model).toBe("gemini-3.1-flash-lite");
    expect(body3.model).toBe("gemma-4-26b-a4b-it");
    expect(body3.extra_body).toEqual({
      google: {
        thinking_config: {
          thinking_level: "minimal",
        },
      },
    });
    expect(body3.thinking_level).toBeUndefined();
    expect(body3.thinking_budget).toBeUndefined();
  });

  it("routes long summarize (>= 1200 chars) to gemini-3.5-flash-lite first, then gemini-3.1-flash-lite", async () => {
    const longPassage = "a".repeat(1200);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse(completionBody("Summary.", "gemini-3.1-flash-lite")));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(
      makeRequest({ task: "summarize", userContent: longPassage }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)).model).toBe(
      "gemini-3.5-flash-lite",
    );
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body)).model).toBe(
      "gemini-3.1-flash-lite",
    );
    expect(result.reportedModelId).toBe("gemini-3.1-flash-lite");
  });

  it.each([400, 403])(
    "stops immediately without fallback on HTTP %i and throws AiProviderRejectedError without leaking secrets",
    async (status) => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "SUPER_SECRET_USER_PROMPT secret-gemini-key leaky-response-body" },
            status,
          ),
        );
      const client = new WaterfallAiClient({
        allowlist: ALLOWLIST,
        env: GEMINI_ENV,
        fetchImpl,
        now: () => VALID_NOW,
      });

      let caught: unknown;
      try {
        await client.generate(makeRequest());
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AiProviderRejectedError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const msg = (caught as Error).message;
      expect(msg).not.toContain("secret-gemini-key");
      expect(msg).not.toContain("SUPER_SECRET_USER_PROMPT");
      expect(msg).not.toContain("leaky-response-body");
    },
  );

  it("throws AiProviderRejectedError on malformed or empty completion payload", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: null } }] }));
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiProviderRejectedError);
  });

  it("strips <thought> blocks and falls back when thought consumes max_tokens", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          model: "gemini-3.1-flash-lite",
          choices: [
            {
              message: { content: "<thought>Reasoning that filled the budget...</thought>" },
              finish_reason: "length",
            },
          ],
          usage: { prompt_tokens: 92, completion_tokens: 0, total_tokens: 345 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(completionBody("Lasting for a very short time.", "gemma-4-26b-a4b-it")),
      );
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(makeRequest());
    expect(result.reportedModelId).toBe("gemma-4-26b-a4b-it");
    expect(result.text).toBe("Lasting for a very short time.");
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    const strippedClient = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse(
            completionBody(
              "<thought>Drafting meaning...</thought>Brief and fleeting.",
              "gemini-3.5-flash-lite",
            ),
          ),
        ),
      now: () => VALID_NOW,
    });
    const strippedResult = await strippedClient.generate(makeRequest());
    expect(strippedResult.text).toBe("Brief and fleeting.");
  });

  it("throws AiTimeoutError when all 3 configured attempts time out", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(abortError);
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiTimeoutError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("throws AiUnavailableError on mixed network TypeError and 429/503 failures", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse({}, 503));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("streams visible SSE chunks while stripping split <thought> tags and falling back on thought-only output", async () => {
    const encoder = new TextEncoder();
    const sseResponse = (chunks: string[]) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const c of chunks) {
              controller.enqueue(encoder.encode(c));
            }
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } },
      );

    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        sseResponse([
          'data: {"model":"gemini-3.5-flash-lite","choices":[{"delta":{"content":"<thou"}}]}\n\n',
          'data: {"model":"gemini-3.5-flash-lite","choices":[{"delta":{"content":"ght>Thinking..."},"finish_reason":"length"}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      )
      .mockResolvedValueOnce(
        sseResponse([
          'data: {"model":"gemini-3.1-flash-lite","choices":[{"delta":{"content":"<thought>Plan</tho"}}]}\n\n',
          'data: {"model":"gemini-3.1-flash-lite","choices":[{"delta":{"content":"ught>Short-"}}]}\n\n',
          'data: {"model":"gemini-3.1-flash-lite","choices":[{"delta":{"content":"lived."},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":3}}\n\n',
          "data: [DONE]\n\n",
        ]),
      );

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const received: string[] = [];
    const result = await client.generateStream(makeRequest(), (delta) => received.push(delta));
    expect(received.join("")).toBe("Short-lived.");
    expect(received.join("")).not.toContain("thought");
    expect(result).toMatchObject({
      text: "Short-lived.",
      reportedModelId: "gemini-3.1-flash-lite",
      reportedProviderSlug: "google-ai-studio",
      inputTokens: 10,
      outputTokens: 3,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("enforces per-tier timeouts and skips cooling models via ModelCooldownTracker", async () => {
    expect(
      resolveAttemptTimeoutMs(
        { modelId: "gemini-3.5-flash-lite", providerSlug: "google-ai-studio" },
        15_000,
      ),
    ).toBe(FLASH_LITE_TIMEOUT_MS);
    expect(
      resolveAttemptTimeoutMs(
        { modelId: "gemini-3.1-flash-lite", providerSlug: "google-ai-studio" },
        15_000,
      ),
    ).toBe(FLASH_LITE_TIMEOUT_MS);
    expect(
      resolveAttemptTimeoutMs(
        { modelId: "gemma-4-26b-a4b-it", providerSlug: "google-ai-studio" },
        15_000,
      ),
    ).toBe(GEMMA4_TIMEOUT_MS);
    expect(
      resolveAttemptTimeoutMs(
        {
          modelId: "@cf/mistralai/mistral-small-3.1-24b-instruct",
          providerSlug: "cloudflare-workers-ai",
        },
        15_000,
      ),
    ).toBe(4_000);

    const nowMs = VALID_NOW.getTime();
    expect(parseRetryAfterMs("45", nowMs)).toBe(45_000);
    expect(parseRetryAfterMs("9999", nowMs)).toBe(COOLDOWN_MAX_429_MS);
    expect(parseRetryAfterMs(new Date(nowMs + 12_000).toUTCString(), nowMs)).toBe(12_000);
    expect(computeModelCooldownMs("rate_limit", 1, null, nowMs)).toBe(COOLDOWN_BASE_429_MS);
    expect(computeModelCooldownMs("rate_limit", 2, null, nowMs)).toBe(COOLDOWN_BASE_429_MS * 2);
    expect(computeModelCooldownMs("server_error", 1, null, nowMs)).toBe(COOLDOWN_BASE_5XX_MS);
    expect(computeModelCooldownMs("timeout", 3, null, nowMs)).toBe(COOLDOWN_MAX_5XX_MS);

    let clockMs = nowMs;
    const tracker = new ModelCooldownTracker();
    const fetchImpl = vi
      .fn<typeof fetch>()
      // Call 1: tier 1 returns 503 -> cools 180s; tier 2 succeeds
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse(completionBody("From tier 2.", "gemini-3.1-flash-lite")))
      // Call 2 (10s later): tier 1 skipped immediately (0ms)!
      .mockResolvedValueOnce(
        jsonResponse(completionBody("Direct tier 2.", "gemini-3.1-flash-lite")),
      )
      // Call 3 (after 181s): tier 1 cooldown expired -> retried and resets
      .mockResolvedValueOnce(jsonResponse(completionBody("Tier 1 back.", "gemini-3.5-flash-lite")));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => new Date(clockMs),
      cooldownTracker: tracker,
    });

    const r1 = await client.generate(makeRequest());
    expect(r1.reportedModelId).toBe("gemini-3.1-flash-lite");

    clockMs += 10_000;
    const r2 = await client.generate(makeRequest());
    expect(r2.reportedModelId).toBe("gemini-3.1-flash-lite");
    expect(JSON.parse(String(fetchImpl.mock.calls[2]?.[1]?.body)).model).toBe(
      "gemini-3.1-flash-lite",
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    clockMs += 171_000;
    const r3 = await client.generate(makeRequest());
    expect(r3.reportedModelId).toBe("gemini-3.5-flash-lite");
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("probes only the single soonest-to-expire candidate when all models are cooling", () => {
    const nowMs = VALID_NOW.getTime();
    const tracker = new ModelCooldownTracker();
    const m1 = { entry: { providerSlug: "google-ai-studio", modelId: "gemini-3.5-flash-lite" } };
    const m2 = { entry: { providerSlug: "google-ai-studio", modelId: "gemini-3.1-flash-lite" } };
    const m3 = { entry: { providerSlug: "google-ai-studio", modelId: "gemma-4-26b-a4b-it" } };

    tracker.recordFailure(m1.entry, "server_error", nowMs); // +180s
    tracker.recordFailure(m2.entry, "rate_limit", nowMs, "30"); // +30s (soonest!)
    tracker.recordFailure(m3.entry, "timeout", nowMs); // +180s

    expect(tracker.selectCandidates([m1, m2, m3], nowMs)).toEqual([m2]);
  });

  it("C2A-05: falls back on HTTP 401 and cools down the failing model instead of aborting the waterfall", async () => {
    const tracker = new ModelCooldownTracker();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "invalid api key secret-gemini-key" }, 401))
      .mockResolvedValueOnce(jsonResponse(completionBody("Recovered.", "gemini-3.1-flash-lite")));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
      cooldownTracker: tracker,
    });

    const result = await client.generate(makeRequest());
    expect(result.reportedModelId).toBe("gemini-3.1-flash-lite");
    expect(result.text).toBe("Recovered.");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(
      tracker.isCooling(
        { providerSlug: "google-ai-studio", modelId: "gemini-3.5-flash-lite" },
        VALID_NOW.getTime(),
      ),
    ).toBe(true);
  });

  it("C2A-05: cancels the upstream SSE reader when generateStream exits early (onChunk throws)", async () => {
    const encoder = new TextEncoder();
    const cancelSpy = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"model":"gemini-3.5-flash-lite","choices":[{"delta":{"content":"first chunk"}}]}\n\n',
          ),
        );
      },
      cancel() {
        cancelSpy();
      },
    });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      }),
    );

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: GEMINI_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    await expect(
      client.generateStream(makeRequest(), () => {
        throw new Error("downstream consumer aborted");
      }),
    ).rejects.toThrow("downstream consumer aborted");

    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });
});
