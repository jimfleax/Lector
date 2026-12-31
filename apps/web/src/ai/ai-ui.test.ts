import {
  AI_CONSENT_VERSION,
  type AiCapabilitiesData,
  type AiResponseData,
  type AiUsageData,
} from "@lector/contracts";
import type { LocalAiCacheKeyInput, LocalAiCacheValue } from "@lector/platform-web";
import { buildLocalAiCacheKey } from "@lector/platform-web";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { clearAccountSwrCache, readSwrCache, writeSwrCache } from "../lib/swr-cache.js";
import { AiConsentCard, AiErrorCard, AiProseContent, AiSourceIndicator } from "./AiLookupParts.js";
import { AiApiError, createAiApiClient, parseRetryAfterSeconds } from "./api.js";
import { AI_CAPABILITIES_KEY, createAiController, useAi } from "./useAi.js";

const REQ_ID = "11111111-1111-4111-8111-111111111111";
const ISO_NOW = "2026-12-27T12:00:00.000Z";

function makeCapabilities(overrides: Partial<AiCapabilitiesData> = {}): AiCapabilitiesData {
  return {
    available: true,
    consentVersion: AI_CONSENT_VERSION,
    policyVersion: "2026-12-policy-v1",
    tasks: {
      define: true,
      explain: true,
      translate: true,
      summarize: true,
    },
    limits: {
      defineMaxChars: 120,
      explainMaxChars: 1500,
      translateMaxChars: 1500,
      summarizeMaxChars: 6000,
      longPassageThresholdChars: 1200,
      maxContextBeforeChars: 400,
      maxContextAfterChars: 400,
      maxCombinedInputChars: 6800,
    },
    retentionDisclosure: "Snippets are sent to configured AI providers.",
    disclosureWarnings: [
      "Unpaid free tiers may retain and use submitted snippets to improve services.",
      "Do not submit confidential or sensitive text.",
    ],
    ...overrides,
  };
}

function makeResponse(overrides: Partial<AiResponseData> = {}): AiResponseData {
  return {
    requestId: REQ_ID,
    task: "define",
    outputText: "Lasting for a very short time.",
    cacheScope: "shared_public",
    cacheTier: "none",
    cacheHit: false,
    modelId: "gemini-2.5-flash",
    providerSlug: "gemini",
    retentionClass: "safety_only_disclosed",
    remainingDailyForTask: 19,
    ...overrides,
  };
}

function makeUsage(overrides: Partial<AiUsageData> = {}): AiUsageData {
  return {
    available: true,
    policyVersion: "2026-12-policy-v1",
    dateUtc: "2026-12-27",
    tasks: {
      define: { used: 1, limit: 20, remaining: 19, cacheHits: 0 },
      explain: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
      translate: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
      summarize: { used: 0, limit: 5, remaining: 5, cacheHits: 0 },
    },
    tokens: { used: 100, limit: 50000, remaining: 49900 },
    ...overrides,
  };
}

function makeInMemoryLocalCache() {
  const map = new Map<string, LocalAiCacheValue>();
  const getSpy = vi.fn(async (input: LocalAiCacheKeyInput) => {
    const key = buildLocalAiCacheKey(input);
    const val = map.get(key);
    if (!val) {
      return null;
    }
    return {
      cacheKey: key,
      task: input.task,
      responseText: val.responseText,
      modelId: val.modelId,
      providerSlug: val.providerSlug,
      promptVersion: input.promptVersion,
      policyVersion: input.policyVersion,
      ...(val.cacheScope !== undefined ? { cacheScope: val.cacheScope } : {}),
      createdAt: ISO_NOW,
      expiresAt: "2027-01-27T12:00:00.000Z",
    };
  });
  const setSpy = vi.fn(async (input: LocalAiCacheKeyInput, value: LocalAiCacheValue) => {
    const key = buildLocalAiCacheKey(input);
    map.set(key, value);
    return {
      cacheKey: key,
      task: input.task,
      responseText: value.responseText,
      modelId: value.modelId,
      providerSlug: value.providerSlug,
      promptVersion: input.promptVersion,
      policyVersion: input.policyVersion,
      ...(value.cacheScope !== undefined ? { cacheScope: value.cacheScope } : {}),
      createdAt: ISO_NOW,
      expiresAt: "2027-01-27T12:00:00.000Z",
    };
  });

  return {
    cache: {
      get: getSpy,
      set: setSpy,
      clear: async () => {
        map.clear();
      },
      pruneExpired: async () => 0,
    },
    map,
    getSpy,
    setSpy,
  };
}

describe("createAiApiClient", () => {
  it("prefers __Host-lector_csrf over lector_csrf and falls back to lector_csrf on POST", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          data: makeResponse(),
          meta: { requestId: REQ_ID },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const secureClient = createAiApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: (name) => {
        if (name === "__Host-lector_csrf") return "host-token";
        if (name === "lector_csrf") return "plain-token";
        return undefined;
      },
    });

    await secureClient.requestAi({
      requestId: REQ_ID,
      task: "define",
      selectedText: "ephemeral",
      consentVersion: AI_CONSENT_VERSION,
    });

    const firstInit = fetchFn.mock.calls[0]?.[1];
    expect(firstInit?.credentials).toBe("include");
    expect(new Headers(firstInit?.headers).get("X-CSRF-Token")).toBe("host-token");

    const fallbackClient = createAiApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: (name) => (name === "lector_csrf" ? "plain-token" : undefined),
    });

    await fallbackClient.requestAi({
      requestId: REQ_ID,
      task: "define",
      selectedText: "ephemeral",
      consentVersion: AI_CONSENT_VERSION,
    });

    const secondInit = fetchFn.mock.calls[1]?.[1];
    expect(new Headers(secondInit?.headers).get("X-CSRF-Token")).toBe("plain-token");
  });

  it("parses capabilities and usage envelopes", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: makeCapabilities(), meta: { requestId: REQ_ID } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: makeUsage(), meta: { requestId: REQ_ID } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const caps = await client.getCapabilities();
    const usage = await client.getUsage();

    expect(caps.available).toBe(true);
    expect(caps.disclosureWarnings).toHaveLength(2);
    expect(usage.tokens.remaining).toBe(49900);
  });

  it("parses 429 error envelope and Retry-After header", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "Daily quota exceeded",
            requestId: REQ_ID,
          },
        }),
        {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "42" },
        },
      ),
    );

    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    let caught: unknown;
    try {
      await client.requestAi({
        requestId: REQ_ID,
        task: "define",
        selectedText: "ephemeral",
        consentVersion: AI_CONSENT_VERSION,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AiApiError);
    const apiErr = caught as AiApiError;
    expect(apiErr.status).toBe(429);
    expect(apiErr.code).toBe("RATE_LIMITED");
    expect(apiErr.retryAfterSeconds).toBe(42);
    expect(parseRetryAfterSeconds("15")).toBe(15);
    expect(parseRetryAfterSeconds(null)).toBeUndefined();
  });
});

describe("useAi / createAiController", () => {
  it("exports useAi hook and performs 0 fetches on init when autoLoadCapabilities defaults to false", () => {
    expect(typeof useAi).toBe("function");
    const fetchFn = vi.fn<typeof fetch>();
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const controller = createAiController({ apiClient: client });
    expect(controller.capabilities).toBeNull();
    expect(controller.pendingConsent).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("Step 0 local cache hit returns instantly with 0 fetch calls and skips consent modal", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const { cache, setSpy } = makeInMemoryLocalCache();

    const controller = createAiController({ apiClient: client, localCache: cache });

    await setSpy(
      {
        task: "define",
        selectedText: "ephemeral",
        promptVersion: "v1",
        policyVersion: "v1",
      },
      {
        responseText: "Cached definition.",
        modelId: "gemini-2.5-flash",
        providerSlug: "gemini",
        cacheScope: "shared_public",
      },
    );

    const res = await controller.requestWithConsent({
      requestId: REQ_ID,
      task: "define",
      selectedText: "  Ephemeral  ",
    });

    expect(fetchFn).not.toHaveBeenCalled();
    expect(controller.pendingConsent).toBeNull();
    expect(res?.cacheTier).toBe("client_idb");
    expect(res?.cacheHit).toBe(true);
    expect(res?.outputText).toBe("Cached definition.");
  });

  it("miss requires explicit confirmConsentAndSend before fetch and writes response to local cache", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: makeResponse({ outputText: "Live definition." }),
          meta: { requestId: REQ_ID },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const { cache, setSpy } = makeInMemoryLocalCache();

    const controller = createAiController({ apiClient: client, localCache: cache });

    const beforeConfirm = await controller.requestWithConsent({
      requestId: REQ_ID,
      task: "define",
      selectedText: "lucid",
    });

    expect(beforeConfirm).toBeNull();
    expect(controller.pendingConsent).not.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();

    const afterConfirm = await controller.confirmConsentAndSend();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(afterConfirm?.outputText).toBe("Live definition.");
    expect(controller.pendingConsent).toBeNull();
    expect(setSpy).toHaveBeenCalledTimes(1);
  });

  it("handles 429 and 503 gracefully without throwing, persists consent, and does not re-prompt on failure", async () => {
    const store = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key) => store.get(key) ?? null,
      key: (index) => [...store.keys()][index] ?? null,
      removeItem: (key) => {
        store.delete(key);
      },
      setItem: (key, value) => {
        store.set(key, value);
      },
    };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Slow down", requestId: REQ_ID },
          }),
          { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: "AI_UNAVAILABLE", message: "Provider down", requestId: REQ_ID },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: "AI_UNAVAILABLE", message: "Still down", requestId: REQ_ID },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        ),
      );
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const controller = createAiController({ apiClient: client, storage });

    await controller.requestWithConsent(
      {
        requestId: REQ_ID,
        task: "explain",
        selectedText: "Some passage.",
      },
      { allowRememberedConsent: true },
    );

    expect(controller.pendingConsent).not.toBeNull();

    const firstAttempt = await controller.confirmConsentAndSend();
    expect(firstAttempt).toBeNull();
    expect(controller.error?.status).toBe(429);
    expect(controller.error?.retryAfterSeconds).toBe(30);
    expect(controller.acceptedConsentVersion).toBe(AI_CONSENT_VERSION);
    expect(controller.pendingConsent).toBeNull();

    const secondAttempt = await controller.confirmConsentAndSend();
    expect(secondAttempt).toBeNull();
    expect(controller.error?.status).toBe(503);
    expect(controller.pendingConsent).toBeNull();

    // New session with the same persisted storage skips the consent prompt even on failure.
    const reloaded = createAiController({ apiClient: client, storage });
    expect(reloaded.acceptedConsentVersion).toBe(AI_CONSENT_VERSION);
    await reloaded.requestWithConsent(
      {
        requestId: REQ_ID,
        task: "explain",
        selectedText: "Another passage.",
      },
      { allowRememberedConsent: true },
    );
    expect(reloaded.error?.status).toBe(503);
    expect(reloaded.pendingConsent).toBeNull();
  });

  it("clears persisted consent and re-prompts when server responds with AI_CONSENT_REQUIRED", async () => {
    const store = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key) => store.get(key) ?? null,
      key: (index) => [...store.keys()][index] ?? null,
      removeItem: (key) => {
        store.delete(key);
      },
      setItem: (key, value) => {
        store.set(key, value);
      },
    };
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "AI_CONSENT_REQUIRED",
            message: "Consent version outdated",
            requestId: REQ_ID,
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const controller = createAiController({ apiClient: client, storage });

    await controller.requestWithConsent({
      requestId: REQ_ID,
      task: "define",
      selectedText: "ephemeral",
    });

    const result = await controller.confirmConsentAndSend();
    expect(result).toBeNull();
    expect(controller.error?.code).toBe("AI_CONSENT_REQUIRED");
    expect(controller.acceptedConsentVersion).toBeNull();
    expect(controller.pendingConsent).not.toBeNull();
    expect(storage.length).toBe(0);
  });
});

describe("AI UI components (AiLookupParts)", () => {
  it("AiProseContent escapes HTML/script payloads as plain text and AiSourceIndicator shows cache label", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(AiSourceIndicator, {
          result: makeResponse({
            cacheTier: "client_idb",
            cacheHit: true,
          }),
        }),
        createElement(AiProseContent, {
          text: "<script>alert(1)</script>",
          compact: true,
        }),
      ),
    );

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('data-selectable="true"');
    expect(html).toContain("select-text");
    expect(html).toContain("Saved on this device");
  });

  it("AiConsentCard renders disclosureWarnings, retention disclosure, and consent actions", () => {
    const pendingConsent = {
      draft: { task: "define" as const, selectedText: "ephemeral" },
      requestId: REQ_ID,
      consentVersion: AI_CONSENT_VERSION,
      snippetPreview: "ephemeral",
      isTruncated: false,
      retentionDisclosure: "Snippets are processed externally.",
      disclosureWarnings: ["Unpaid free tiers may retain snippets to improve services."],
    };
    const html = renderToStaticMarkup(
      createElement(AiConsentCard, {
        pendingConsent,
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );

    expect(html).toContain("Snippets are processed externally.");
    expect(html).toContain("Unpaid free tiers may retain snippets to improve services.");
    expect(html).toContain("Allow &amp; look up");
    expect(html).toContain("Not now");
  });

  it("AiErrorCard renders alert role with friendly rate-limit copy and Retry", () => {
    const html = renderToStaticMarkup(
      createElement(AiErrorCard, {
        error: {
          code: "RATE_LIMITED",
          message: "Rate limit reached.",
          status: 429,
          retryAfterSeconds: 20,
        },
        onRetry: () => {},
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("20 seconds");
    expect(html).toContain("Retry");
  });

  it("validates SSE chunk and error payloads safely via Zod", async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      'event: chunk\ndata: {"delta": 12345}\n\n',
      'event: chunk\ndata: {"delta": "Hello"}\n\n',
      `event: done\ndata: ${JSON.stringify(makeResponse({ outputText: "Hello" }))}\n\n`,
    ].join("");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload));
        controller.close();
      },
    });
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const chunks: string[] = [];
    const res = await client.requestAiStream?.(
      {
        requestId: REQ_ID,
        task: "define",
        selectedText: "ephemeral",
        consentVersion: AI_CONSENT_VERSION,
      },
      { onChunk: (delta) => chunks.push(delta) },
    );

    expect(chunks).toEqual(["Hello"]);
    expect(res?.outputText).toBe("Hello");
  });

  it("createAiController.dispose stops further state callbacks", async () => {
    const listener = vi.fn();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ data: makeCapabilities(), meta: { requestId: REQ_ID } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const controller = createAiController(
      { apiClient: createAiApiClient({ baseUrl: "/api/v1", fetchFn }) },
      listener,
    );
    controller.dispose();
    await controller.loadCapabilities();
    expect(listener).not.toHaveBeenCalled();
  });

  it("contains zero openrouter references in apps/web/src/ai/", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const files = readdirSync(dir);
    for (const file of files) {
      if (file === "ai-ui.test.ts") {
        continue;
      }
      const content = readFileSync(join(dir, file), "utf8");
      expect(content.toLowerCase()).not.toContain("openrouter");
    }
  });
});

describe("useAi SWR capabilities caching", () => {
  it("seeds capabilities from account-scoped SWR cache, skips loading flash, and revalidates live", async () => {
    const scope = "acct-ai-swr";
    clearAccountSwrCache(scope);

    const cachedCaps = makeCapabilities({ policyVersion: "cached-v1" });
    const freshCaps = makeCapabilities({ policyVersion: "fresh-v2" });
    writeSwrCache(scope, AI_CAPABILITIES_KEY, cachedCaps);

    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ data: freshCaps, meta: { requestId: REQ_ID } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = createAiApiClient({ baseUrl: "/api/v1", fetchFn });
    const loadingStates: boolean[] = [];

    const controller = createAiController({ apiClient: client, accountId: scope }, (state) => {
      loadingStates.push(state.loading);
    });

    expect(controller.capabilities).toEqual(cachedCaps);
    expect(controller.loading).toBe(false);

    const result = await controller.loadCapabilities();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(loadingStates).not.toContain(true);
    expect(result).toEqual(freshCaps);
    expect(controller.capabilities).toEqual(freshCaps);
    expect(readSwrCache<AiCapabilitiesData>(scope, AI_CAPABILITIES_KEY)?.data).toEqual(freshCaps);

    clearAccountSwrCache(scope);
  });

  it("skips persistent SWR cache when accountId is absent and keeps usage strictly live", async () => {
    const scope = "acct-ai-no-leak";
    clearAccountSwrCache(scope);

    const caps = makeCapabilities({ policyVersion: "unscoped-v1" });
    const usage = makeUsage();

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: caps, meta: { requestId: REQ_ID } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: usage, meta: { requestId: REQ_ID } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const unscoped = createAiController({
      apiClient: createAiApiClient({ baseUrl: "/api/v1", fetchFn }),
    });
    await unscoped.loadCapabilities();
    expect(readSwrCache(scope, AI_CAPABILITIES_KEY)).toBeNull();

    const scoped = createAiController({
      apiClient: createAiApiClient({ baseUrl: "/api/v1", fetchFn }),
      accountId: scope,
    });
    await scoped.loadUsage();
    expect(scoped.usage).toEqual(usage);
    expect(readSwrCache(scope, "ai:usage")).toBeNull();

    clearAccountSwrCache(scope);
  });
});
