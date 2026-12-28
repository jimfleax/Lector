import {
  AiProviderRejectedError,
  type AiProviderRequest,
  AiTimeoutError,
  AiUnavailableError,
} from "@lector/application";
import { describe, expect, it, vi } from "vitest";
import { defaultAllowlistPath, loadAiAllowlistFromFile } from "./allowlist-loader.js";
import { WaterfallAiClient } from "./waterfall-client.js";

const VALID_NOW = new Date("2026-12-28T12:00:00.000Z");
const ALLOWLIST = loadAiAllowlistFromFile(defaultAllowlistPath(), VALID_NOW);

const ALL_ENV = {
  GEMINI_API_KEY: "secret-gemini-key",
  MISTRAL_API_KEY: "secret-mistral-key",
  CLOUDFLARE_AI_API_TOKEN: "secret-cf-token",
  CLOUDFLARE_ACCOUNT_ID: "abcdef0123456789abcdef0123456789",
};

const NO_CF_ENV = {
  GEMINI_API_KEY: "secret-gemini-key",
  MISTRAL_API_KEY: "secret-mistral-key",
};

function makeRequest(overrides: Partial<AiProviderRequest> = {}): AiProviderRequest {
  return {
    modelId: "gemma-4-31b-it",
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
  it("reports configured capabilities and skips unconfigured Cloudflare cleanly", async () => {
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
      env: NO_CF_ENV,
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

  it("succeeds on primary gemma-4-31b-it with redirect:error, tools:[], and Bearer auth", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(completionBody("Short-lived.", "gemma-4-31b-it")));
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: ALL_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(makeRequest());
    expect(result).toMatchObject({
      text: "Short-lived.",
      reportedModelId: "gemma-4-31b-it",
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
      model: "gemma-4-31b-it",
      max_tokens: 256,
      temperature: 0.2,
      tools: [],
    });
    expect(parsedBody.messages).toEqual([
      { role: "system", content: "Define the word concisely." },
      { role: "user", content: "SUPER_SECRET_USER_PROMPT ephemeral" },
    ]);
  });

  it("falls back 429 -> gemma-4-26b-a4b-it", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "rate limited" }, 429))
      .mockResolvedValueOnce(jsonResponse(completionBody("Fallback ok.", "gemma-4-26b-a4b-it")));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: ALL_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(makeRequest());
    expect(result.reportedModelId).toBe("gemma-4-26b-a4b-it");
    expect(result.reportedProviderSlug).toBe("google-ai-studio");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body)).model).toBe("gemma-4-26b-a4b-it");
  });

  it("falls back across Google 503s to mistral-small-latest and then Cloudflare when configured", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(
        jsonResponse(completionBody("CF ok.", "@cf/mistralai/mistral-small-3.1-24b-instruct")),
      );

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: ALL_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    const result = await client.generate(makeRequest());
    expect(result.reportedModelId).toBe("@cf/mistralai/mistral-small-3.1-24b-instruct");
    expect(result.reportedProviderSlug).toBe("cloudflare-workers-ai");
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(fetchImpl.mock.calls[3]?.[0]).toBe("https://api.mistral.ai/v1/chat/completions");
    expect(fetchImpl.mock.calls[4]?.[0]).toBe(
      "https://api.cloudflare.com/client/v4/accounts/abcdef0123456789abcdef0123456789/ai/v1/chat/completions",
    );
  });

  it("skips Cloudflare cleanly when unset and stops after Mistral", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 503));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: NO_CF_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });

    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("routes long summarize (>= 1200 chars) to gemini-3.5-flash-lite first, then falls back on 429", async () => {
    const longPassage = "a".repeat(1200);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse(completionBody("Summary.", "gemma-4-31b-it")));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: ALL_ENV,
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
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body)).model).toBe("gemma-4-31b-it");
    expect(result.reportedModelId).toBe("gemma-4-31b-it");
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
        env: ALL_ENV,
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
      env: ALL_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiProviderRejectedError);
  });

  it("throws AiTimeoutError when all configured attempts time out", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(abortError);
    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: NO_CF_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiTimeoutError);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("throws AiUnavailableError on mixed network TypeError and 429/503 failures", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse({}, 502))
      .mockResolvedValueOnce(jsonResponse({}, 504));

    const client = new WaterfallAiClient({
      allowlist: ALLOWLIST,
      env: NO_CF_ENV,
      fetchImpl,
      now: () => VALID_NOW,
    });
    await expect(client.generate(makeRequest())).rejects.toBeInstanceOf(AiUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
});
