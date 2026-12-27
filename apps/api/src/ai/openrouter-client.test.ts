import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AiAllowlistEntry } from "@lector/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAiAllowlist } from "./allowlist-loader.js";
import {
  OpenRouterAiProvider,
  OpenRouterClientError,
  parseRetryAfterSeconds,
} from "./openrouter-client.js";

const NOW = new Date("2026-12-28T00:00:00.000Z");
const TEST_SECRET = "sk-or-v1-super-secret-do-not-leak-123456";
const TEST_BOOK_TEXT = "SECRET_BOOK_PASSAGE_DO_NOT_LOG_XYZ";
const TEST_SYSTEM_PROMPT = "SYSTEM_PROMPT_SECRET_ABC";
const TEST_RESPONSE_TEXT = "AI_RESPONSE_TEXT_SECRET_QWE";

function makeValidEntry(overrides: Partial<AiAllowlistEntry> = {}): AiAllowlistEntry {
  return {
    verified: true,
    modelId: "vendor/model-free:free",
    providerSlug: "vendor-free",
    priceInputUsd: 0,
    priceOutputUsd: 0,
    trainingPolicy: "no",
    retentionClass: "safety_only_disclosed",
    supportedTasks: ["define", "explain", "translate"],
    maxInputChars: 2300,
    maxOutputTokens: 512,
    verifiedAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2027-01-15T00:00:00.000Z",
    sourceUrl: "https://openrouter.ai/models/vendor/model-free",
    ...overrides,
  };
}

function makeOkResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("allowlist-loader", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads the repository config/ai-allowlist.json as empty fail-closed allowlist", () => {
    const allowlist = loadAiAllowlist({ now: NOW });
    expect(allowlist.schemaVersion).toBe(1);
    expect(allowlist.entries).toEqual([]);
  });

  it("returns empty fail-closed allowlist on missing file without throwing", () => {
    const warn = vi.fn();
    const allowlist = loadAiAllowlist({
      filePath: path.join(tmpdir(), "does-not-exist-lector-allowlist.json"),
      now: NOW,
      logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
    });
    expect(allowlist.entries).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("returns empty fail-closed allowlist on invalid JSON without logging file contents", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lector-ai-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "allowlist.json");
    writeFileSync(filePath, `{ bad json ${TEST_SECRET}`);

    const warn = vi.fn();
    const allowlist = loadAiAllowlist({
      filePath,
      now: NOW,
      logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
    });

    expect(allowlist.entries).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TEST_SECRET);
  });

  it("returns empty fail-closed allowlist when schema validation fails", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lector-ai-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "allowlist.json");
    writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        policyVersion: "bad",
        entries: [makeValidEntry({ priceInputUsd: 0.01 as 0 })],
      }),
    );

    const warn = vi.fn();
    const allowlist = loadAiAllowlist({
      filePath,
      now: NOW,
      logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
    });

    expect(allowlist.entries).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("loads a valid allowlist fixture", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lector-ai-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "allowlist.json");
    const entry = makeValidEntry();
    writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        policyVersion: "test-v1",
        entries: [entry],
      }),
    );

    const allowlist = loadAiAllowlist({ filePath, now: NOW });
    expect(allowlist.policyVersion).toBe("test-v1");
    expect(allowlist.entries).toHaveLength(1);
    expect(allowlist.entries[0]?.modelId).toBe(entry.modelId);
  });
});

describe("OpenRouterAiProvider", () => {
  it("sends exact fail-closed provider flags, tools: [], and capped max_tokens", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return makeOkResponse({
        model: "vendor/model-free:free",
        provider: "vendor-free",
        choices: [{ message: { content: TEST_RESPONSE_TEXT }, finish_reason: "stop" }],
        usage: { prompt_tokens: 42, completion_tokens: 18 },
      });
    });

    const provider = new OpenRouterAiProvider({
      apiKey: TEST_SECRET,
      baseUrl: "https://openrouter.ai/api/v1/",
      fetchImpl,
      now: () => NOW,
    });

    const result = await provider.generate({
      entry: makeValidEntry({ maxOutputTokens: 256 }),
      task: "define",
      systemInstruction: TEST_SYSTEM_PROMPT,
      userContent: TEST_BOOK_TEXT,
      maxOutputTokens: 1024,
      requestId: "req-123",
    });

    expect(capturedUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(capturedInit?.method).toBe("POST");

    const headers = new Headers(capturedInit?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TEST_SECRET}`);
    expect(headers.get("content-type")).toBe("application/json");

    const payload = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    expect(payload.model).toBe("vendor/model-free:free");
    expect(payload.provider).toEqual({
      allow_fallbacks: false,
      data_collection: "deny",
      only: ["vendor-free"],
    });
    expect(payload.tools).toEqual([]);
    expect(payload.max_tokens).toBe(256);

    expect(result.text).toBe(TEST_RESPONSE_TEXT);
    expect(result.reportedModelId).toBe("vendor/model-free:free");
    expect(result.reportedProviderSlug).toBe("vendor-free");
    expect(result.inputTokens).toBe(42);
    expect(result.outputTokens).toBe(18);
    expect(result.rawFinishReason).toBe("stop");
  });

  it("rejects unverified, paid, training-allowed, or expired entries before making any fetch call", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = new OpenRouterAiProvider({
      apiKey: TEST_SECRET,
      fetchImpl,
      now: () => NOW,
    });

    const badEntries: AiAllowlistEntry[] = [
      makeValidEntry({ verified: false as true }),
      makeValidEntry({ priceInputUsd: 0.001 as 0 }),
      makeValidEntry({ priceOutputUsd: 0.001 as 0 }),
      makeValidEntry({ trainingPolicy: "yes" as "no" }),
      makeValidEntry({ expiresAt: "2026-12-27T23:59:59.000Z" }),
      makeValidEntry({ supportedTasks: ["translate"] }),
      makeValidEntry({ modelId: "openrouter/auto" }),
    ];

    for (const entry of badEntries) {
      await expect(
        provider.generate({
          entry,
          task: "define",
          systemInstruction: TEST_SYSTEM_PROMPT,
          userContent: TEST_BOOK_TEXT,
          maxOutputTokens: 128,
          requestId: "req-bad",
        }),
      ).rejects.toMatchObject({
        name: "OpenRouterClientError",
        code: "AI_PROVIDER_REJECTED",
        status: 502,
      });
    }

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails closed with 503 AI_UNAVAILABLE when apiKey is empty", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = new OpenRouterAiProvider({
      apiKey: "   ",
      fetchImpl,
      now: () => NOW,
    });

    await expect(
      provider.generate({
        entry: makeValidEntry(),
        task: "define",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-no-key",
      }),
    ).rejects.toMatchObject({
      code: "AI_UNAVAILABLE",
      status: 503,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects mismatched reported model fail-closed", async () => {
    const fetchImpl: typeof fetch = vi.fn(async () =>
      makeOkResponse({
        model: "paid/other-model",
        provider: "vendor-free",
        choices: [{ message: { content: TEST_RESPONSE_TEXT } }],
      }),
    );

    const provider = new OpenRouterAiProvider({ apiKey: TEST_SECRET, fetchImpl, now: () => NOW });

    await expect(
      provider.generate({
        entry: makeValidEntry(),
        task: "define",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-mismatch-model",
      }),
    ).rejects.toMatchObject({
      code: "AI_PROVIDER_REJECTED",
      status: 502,
    });
  });

  it("rejects mismatched reported provider fail-closed", async () => {
    const fetchImpl: typeof fetch = vi.fn(async () =>
      makeOkResponse({
        model: "vendor/model-free:free",
        provider: "other-provider",
        choices: [{ message: { content: TEST_RESPONSE_TEXT } }],
      }),
    );

    const provider = new OpenRouterAiProvider({ apiKey: TEST_SECRET, fetchImpl, now: () => NOW });

    await expect(
      provider.generate({
        entry: makeValidEntry(),
        task: "define",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-mismatch-provider",
      }),
    ).rejects.toMatchObject({
      code: "AI_PROVIDER_REJECTED",
      status: 502,
    });
  });

  it("rejects missing route metadata fail-closed", async () => {
    const fetchImpl: typeof fetch = vi.fn(async () =>
      makeOkResponse({
        model: "vendor/model-free:free",
        choices: [{ message: { content: TEST_RESPONSE_TEXT } }],
      }),
    );

    const provider = new OpenRouterAiProvider({ apiKey: TEST_SECRET, fetchImpl, now: () => NOW });

    await expect(
      provider.generate({
        entry: makeValidEntry(),
        task: "define",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-missing-provider",
      }),
    ).rejects.toMatchObject({
      code: "AI_PROVIDER_REJECTED",
      status: 502,
    });
  });

  it("accepts provider slug from x-openrouter-provider header when body omits it", async () => {
    const fetchImpl: typeof fetch = vi.fn(async () =>
      makeOkResponse(
        {
          model: "vendor/model-free:free",
          choices: [{ message: { content: TEST_RESPONSE_TEXT } }],
        },
        { "x-openrouter-provider": "vendor-free" },
      ),
    );

    const provider = new OpenRouterAiProvider({ apiKey: TEST_SECRET, fetchImpl, now: () => NOW });
    const result = await provider.generate({
      entry: makeValidEntry(),
      task: "define",
      systemInstruction: TEST_SYSTEM_PROMPT,
      userContent: TEST_BOOK_TEXT,
      maxOutputTokens: 128,
      requestId: "req-header-provider",
    });

    expect(result.reportedProviderSlug).toBe("vendor-free");
  });

  it("parses Retry-After seconds and HTTP-date on 429", async () => {
    const fetchImpl: typeof fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: TEST_SECRET }), {
          status: 429,
          headers: { "retry-after": "45" },
        }),
    );

    const provider = new OpenRouterAiProvider({ apiKey: TEST_SECRET, fetchImpl, now: () => NOW });

    try {
      await provider.generate({
        entry: makeValidEntry(),
        task: "define",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-429",
      });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(OpenRouterClientError);
      const err = error as OpenRouterClientError;
      expect(err.code).toBe("AI_QUOTA_EXCEEDED");
      expect(err.status).toBe(429);
      expect(err.retryAfterSeconds).toBe(45);
      expect(err.message).not.toContain(TEST_SECRET);
      expect(err.message).not.toContain(TEST_BOOK_TEXT);
      expect(err.message).not.toContain(TEST_SYSTEM_PROMPT);
    }

    const futureDate = new Date(NOW.getTime() + 90_000).toUTCString();
    expect(parseRetryAfterSeconds(futureDate, NOW)).toBe(90);
    expect(parseRetryAfterSeconds("12", NOW)).toBe(12);
    expect(parseRetryAfterSeconds(null, NOW)).toBeUndefined();
  });

  it("aborts cleanly on timeout and throws 504 AI_TIMEOUT", async () => {
    const fetchImpl: typeof fetch = vi.fn(async (_input, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });
    });

    const provider = new OpenRouterAiProvider({
      apiKey: TEST_SECRET,
      fetchImpl,
      timeoutMs: 20,
      now: () => NOW,
    });

    await expect(
      provider.generate({
        entry: makeValidEntry(),
        task: "define",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-timeout",
      }),
    ).rejects.toMatchObject({
      code: "AI_TIMEOUT",
      status: 504,
    });
  });

  it("maps upstream 5xx to 502 AI_PROVIDER_ERROR without leaking secrets or text", async () => {
    const fetchImpl: typeof fetch = vi.fn(
      async () =>
        new Response(
          `${TEST_SECRET} ${TEST_BOOK_TEXT} ${TEST_SYSTEM_PROMPT} ${TEST_RESPONSE_TEXT}`,
          {
            status: 503,
          },
        ),
    );

    const provider = new OpenRouterAiProvider({ apiKey: TEST_SECRET, fetchImpl, now: () => NOW });

    try {
      await provider.generate({
        entry: makeValidEntry(),
        task: "explain",
        systemInstruction: TEST_SYSTEM_PROMPT,
        userContent: TEST_BOOK_TEXT,
        maxOutputTokens: 128,
        requestId: "req-5xx",
      });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(OpenRouterClientError);
      const err = error as OpenRouterClientError;
      expect(err.code).toBe("AI_PROVIDER_ERROR");
      expect(err.status).toBe(502);
      expect(err.message).not.toContain(TEST_SECRET);
      expect(err.message).not.toContain(TEST_BOOK_TEXT);
      expect(err.message).not.toContain(TEST_SYSTEM_PROMPT);
      expect(err.message).not.toContain(TEST_RESPONSE_TEXT);
    }
  });
});
