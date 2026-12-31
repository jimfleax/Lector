import { randomUUID } from "node:crypto";
import {
  AiProviderError,
  AiTimeoutError,
  AiUnavailableError,
  type AiAllowlistProvider,
  type AiCacheEntry,
  type AiCacheRepository,
  type AiProvider,
  type AiQuotaLimits,
  type AiUsageRepository,
  type SessionRepository,
  type SessionTokenService,
  type UserRepository,
} from "@lector/application";
import {
  AI_CONSENT_VERSION,
  AI_REQUEST_LIMITS,
  AiCapabilitiesEnvelopeSchema,
  AiResponseEnvelopeSchema,
  AiUsageEnvelopeSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import type {
  AiAllowlistEntry,
  SessionRecord,
  UserRecord,
  VocabularyEntryRecord,
} from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { toVocabularyEntryDto } from "./phase3-mappers.js";
import { CSRF_COOKIE_INSECURE, generateOpaqueToken, hashSessionToken } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const SESSION_SECRET = "test-session-secret-with-at-least-32-chars!";
const FIXED_NOW = new Date("2026-12-28T12:00:00.000Z");

const APPROVED_ENTRY: AiAllowlistEntry = {
  verified: true,
  modelId: "gemma-4-31b-it",
  providerSlug: "google-ai-studio",
  priority: 1,
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  apiKeyEnv: "GEMINI_API_KEY",
  rpmLimit: 30,
  rpdLimit: 14400,
  routingHint: "default",
  priceInputUsd: 0,
  priceOutputUsd: 0,
  trainingPolicy: "disclosed_free_tier",
  disclosureWarning: "Unpaid tier may retain snippets for service improvement.",
  retentionClass: "safety_only_disclosed",
  supportedTasks: ["define", "explain", "translate", "summarize"],
  maxInputChars: 6800,
  maxOutputTokens: 1024,
  verifiedAt: "2026-12-28T00:00:00.000Z",
  expiresAt: "2027-01-27T00:00:00.000Z",
  sourceUrl: "https://ai.google.dev/gemini-api/docs/openai",
};

function createTestHarness(overrides?: {
  aiProvider?: AiProvider;
  allowlistEntries?: readonly AiAllowlistEntry[];
  disclosureWarnings?: readonly string[];
  quotaLimits?: AiQuotaLimits;
  cacheEntries?: AiCacheEntry[];
  usageCounts?: {
    define?: number;
    explain?: number;
    translate?: number;
    summarize?: number;
    tokens?: number;
    cacheHits?: Record<string, number>;
  };
  aiAllowlistPath?: string;
}) {
  const userId = randomUUID();
  const sessionId = randomUUID();
  const rawSessionToken = generateOpaqueToken();
  const csrfToken = generateOpaqueToken();

  const user: UserRecord = {
    publicId: userId,
    status: "active",
    displayName: "Reader One",
    interests: [],
    preferences: {},
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    schemaVersion: 1,
  };

  const session: SessionRecord = {
    publicId: sessionId,
    userId,
    tokenHash: hashSessionToken(rawSessionToken, SESSION_SECRET),
    platform: "web",
    issuedAt: FIXED_NOW,
    lastUsedAt: FIXED_NOW,
    expiresAt: new Date("2027-01-28T12:00:00.000Z"),
    sessionVersion: 1,
  };

  const userRepo: UserRepository = {
    async findByPublicId(id) {
      return id === userId ? user : null;
    },
    async create(u) {
      return u;
    },
    async update() {
      return user;
    },
  };

  const sessionRepo: SessionRepository = {
    async create(s) {
      return s;
    },
    async findByTokenHash(hash) {
      return hash === session.tokenHash ? session : null;
    },
    async findByPublicId(owner, id) {
      return owner === userId && id === sessionId ? session : null;
    },
    async touchLastUsed() {},
    async revoke() {
      return true;
    },
    async revokeAllForUser() {
      return 1;
    },
  };

  const tokenService: SessionTokenService = {
    generateRawToken: () => generateOpaqueToken(),
    hashToken: (raw) => hashSessionToken(raw, SESSION_SECRET),
  };

  const cacheStore = new Map<string, AiCacheEntry>();
  for (const entry of overrides?.cacheEntries ?? []) {
    cacheStore.set(`${entry.scope}:${entry.ownerId ?? "public"}:${entry.cacheKey}`, entry);
  }

  const cacheRepo: AiCacheRepository = {
    async findValid(lookup) {
      return (
        cacheStore.get(`${lookup.scope}:${lookup.ownerId ?? "public"}:${lookup.cacheKey}`) ?? null
      );
    },
    async upsert(entry) {
      cacheStore.set(`${entry.scope}:${entry.ownerId ?? "public"}:${entry.cacheKey}`, entry);
    },
  };

  const taskUsed: Record<"define" | "explain" | "translate" | "summarize", number> = {
    define: overrides?.usageCounts?.define ?? 0,
    explain: overrides?.usageCounts?.explain ?? 0,
    translate: overrides?.usageCounts?.translate ?? 0,
    summarize: overrides?.usageCounts?.summarize ?? 0,
  };
  const taskCacheHits: Record<"define" | "explain" | "translate" | "summarize", number> = {
    define: overrides?.usageCounts?.cacheHits?.define ?? 0,
    explain: overrides?.usageCounts?.cacheHits?.explain ?? 0,
    translate: overrides?.usageCounts?.cacheHits?.translate ?? 0,
    summarize: overrides?.usageCounts?.cacheHits?.summarize ?? 0,
  };
  let tokensUsed = overrides?.usageCounts?.tokens ?? 0;

  const usageRepo: AiUsageRepository = {
    async reserveQuota(input) {
      const limit = input.limits.perUserDailyTasks[input.task];
      if (taskUsed[input.task] >= limit) {
        return {
          allowed: false,
          remainingDailyForTask: 0,
          retryAfterSeconds: 3600,
          reason: "user_task_daily",
        };
      }
      taskUsed[input.task] += 1;
      return {
        allowed: true,
        remainingDailyForTask: Math.max(0, limit - taskUsed[input.task]),
      };
    },
    async recordUsage(input) {
      if (input.cacheHit) {
        taskCacheHits[input.task] += 1;
      } else {
        tokensUsed += input.inputTokens + input.outputTokens;
      }
    },
    async getUsageSummary(_ownerId, now, limits) {
      const bucket = (task: "define" | "explain" | "translate" | "summarize") => ({
        used: taskUsed[task],
        limit: limits.perUserDailyTasks[task],
        remaining: Math.max(0, limits.perUserDailyTasks[task] - taskUsed[task]),
        cacheHits: taskCacheHits[task],
      });
      return {
        dateUtc: now.toISOString().slice(0, 10),
        tasks: {
          define: bucket("define"),
          explain: bucket("explain"),
          translate: bucket("translate"),
          summarize: bucket("summarize"),
        },
        tokens: {
          used: tokensUsed,
          limit: limits.perUserDailyTokens,
          remaining: Math.max(0, limits.perUserDailyTokens - tokensUsed),
        },
      };
    },
  };

  const allowlistEntries = overrides?.allowlistEntries ?? [APPROVED_ENTRY];
  const allowlistProvider: AiAllowlistProvider = {
    policyVersion: "2026-12-28.v2",
    getEligibleEntries: (task) => allowlistEntries.filter((e) => e.supportedTasks.includes(task)),
  };

  const aiProvider: AiProvider = overrides?.aiProvider ?? {
    getCapabilities: async () => ({
      configured: allowlistEntries.length > 0,
      availableTasks: ["define", "explain", "translate", "summarize"],
    }),
    generate: vi.fn(async (req) => ({
      text: `Output for ${req.task}`,
      reportedModelId: APPROVED_ENTRY.modelId,
      reportedProviderSlug: APPROVED_ENTRY.providerSlug,
      inputTokens: 12,
      outputTokens: 8,
      latencyMs: 42,
    })),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  const app = createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      sessionSecret: SESSION_SECRET,
      isSecureCookies: false,
      aiAllowlistPath: overrides?.aiAllowlistPath,
    },
    userRepo,
    sessionRepo,
    tokenService,
    aiProvider,
    aiAllowlistProvider: overrides?.aiAllowlistPath ? undefined : allowlistProvider,
    aiCacheRepo: cacheRepo,
    aiUsageRepo: usageRepo,
    aiQuotaLimits: overrides?.quotaLimits,
    aiDisclosureWarnings:
      overrides?.disclosureWarnings ??
      allowlistEntries.flatMap((e) => (e.disclosureWarning ? [e.disclosureWarning] : [])),
    clock: { now: () => FIXED_NOW },
    logger,
  });

  const cookieHeader = `lector_session=${rawSessionToken}; ${CSRF_COOKIE_INSECURE}=${csrfToken}`;
  const authHeaders = {
    Cookie: cookieHeader,
    Origin: WEB_ORIGIN,
    "X-CSRF-Token": csrfToken,
    "Content-Type": "application/json",
  };

  return {
    app,
    userId,
    cookieHeader,
    authHeaders,
    csrfToken,
    aiProvider,
    logger,
    taskUsed,
  };
}

describe("AI routes", () => {
  it("returns 401 unauthenticated on all 3 AI routes", async () => {
    const { app } = createTestHarness();

    const r1 = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "ephemeral",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(r1.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await r1.json()).error.code).toBe("UNAUTHENTICATED");

    const r2 = await app.request("/api/v1/ai/capabilities");
    expect(r2.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await r2.json()).error.code).toBe("UNAUTHENTICATED");

    const r3 = await app.request("/api/v1/ai/usage");
    expect(r3.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await r3.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 403 CSRF_REJECTED on POST /api/v1/ai/requests without CSRF token", async () => {
    const { app, cookieHeader } = createTestHarness();

    const res = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: WEB_ORIGIN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "ephemeral",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(res.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CSRF_REJECTED");
  });

  it("rejects unknown fields (model, provider, ownerId) and oversized task payloads", async () => {
    const { app, authHeaders } = createTestHarness();

    for (const extra of [{ model: "gpt-4o" }, { provider: "openai" }, { ownerId: randomUUID() }]) {
      const res = await app.request("/api/v1/ai/requests", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          requestId: randomUUID(),
          task: "define",
          selectedText: "ephemeral",
          consentVersion: AI_CONSENT_VERSION,
          ...extra,
        }),
      });
      expect(res.status).toBe(400);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("VALIDATION_ERROR");
    }

    const oversized: Array<{ task: string; max: number; targetLanguage?: string }> = [
      { task: "define", max: AI_REQUEST_LIMITS.defineMaxChars },
      { task: "explain", max: AI_REQUEST_LIMITS.explainMaxChars },
      { task: "translate", max: AI_REQUEST_LIMITS.translateMaxChars, targetLanguage: "es" },
      { task: "summarize", max: AI_REQUEST_LIMITS.summarizeMaxChars },
    ];
    for (const item of oversized) {
      const res = await app.request("/api/v1/ai/requests", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          requestId: randomUUID(),
          task: item.task,
          selectedText: "a".repeat(item.max + 1),
          ...(item.targetLanguage ? { targetLanguage: item.targetLanguage } : {}),
          consentVersion: AI_CONSENT_VERSION,
        }),
      });
      expect(res.status).toBe(400);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("returns 400 AI_CONSENT_REQUIRED on missing or wrong consentVersion", async () => {
    const { app, authHeaders } = createTestHarness();

    const wrong = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "ephemeral",
        consentVersion: "wrong-version",
      }),
    });
    expect(wrong.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await wrong.json()).error.code).toBe("AI_CONSENT_REQUIRED");

    const missing = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "ephemeral",
      }),
    });
    expect(missing.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await missing.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 200 with cacheTier, remainingDailyForTask, modelId, providerSlug, retentionClass and does not log prompt", async () => {
    const { app, authHeaders, logger } = createTestHarness();
    const secretSnippet = "UNIQUE-SELECTED-BOOK-SNIPPET-XYZ";

    const res = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: secretSnippet,
        consentVersion: AI_CONSENT_VERSION,
      }),
    });

    expect(res.status).toBe(200);
    const parsed = AiResponseEnvelopeSchema.parse(await res.json());
    expect(parsed.data.cacheHit).toBe(false);
    expect(parsed.data.cacheTier).toBe("none");
    expect(parsed.data.cacheScope).toBe("shared_public");
    expect(parsed.data.modelId).toBe(APPROVED_ENTRY.modelId);
    expect(parsed.data.providerSlug).toBe(APPROVED_ENTRY.providerSlug);
    expect(parsed.data.retentionClass).toBe("safety_only_disclosed");
    expect(parsed.data.remainingDailyForTask).toBe(99);

    const logged = JSON.stringify([
      ...logger.info.mock.calls,
      ...logger.warn.mock.calls,
      ...logger.error.mock.calls,
    ]);
    expect(logged).not.toContain(secretSnippet);
    expect(logged).not.toContain("Output for define");
  });

  it("returns 200 with cacheHit: true and server_shared / server_private cacheTier", async () => {
    const { app, authHeaders } = createTestHarness();

    // First bare define -> shared_public miss, populates cache
    const def1 = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "serendipity",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(def1.status).toBe(200);

    // Second bare define -> server_shared hit
    const def2 = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "serendipity",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(def2.status).toBe(200);
    const parsedDef2 = AiResponseEnvelopeSchema.parse(await def2.json());
    expect(parsedDef2.data.cacheHit).toBe(true);
    expect(parsedDef2.data.cacheTier).toBe("server_shared");

    // Explain -> user_private miss then server_private hit
    const exp1 = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "explain",
        selectedText: "Call me Ishmael.",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(exp1.status).toBe(200);

    const exp2 = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "explain",
        selectedText: "Call me Ishmael.",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(exp2.status).toBe(200);
    const parsedExp2 = AiResponseEnvelopeSchema.parse(await exp2.json());
    expect(parsedExp2.data.cacheHit).toBe(true);
    expect(parsedExp2.data.cacheTier).toBe("server_private");
  });

  it("maps quota exceeded to 429 AI_QUOTA_EXCEEDED with Retry-After header", async () => {
    const { app, authHeaders } = createTestHarness({
      usageCounts: { define: 100 },
    });

    const res = await app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "laconic",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3600");
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("AI_QUOTA_EXCEEDED");
  });

  it("maps unavailable (503), timeout (504), and policy rejection (502)", async () => {
    const unavailable = createTestHarness({
      allowlistEntries: [],
    });
    const r503 = await unavailable.app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: unavailable.authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "laconic",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(r503.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await r503.json()).error.code).toBe("AI_UNAVAILABLE");

    const timeout = createTestHarness({
      aiProvider: {
        getCapabilities: async () => ({ configured: true, availableTasks: ["define"] }),
        generate: async () => {
          throw new AiTimeoutError("timed out");
        },
      },
    });
    const r504 = await timeout.app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: timeout.authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "laconic",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(r504.status).toBe(504);
    expect(ErrorEnvelopeSchema.parse(await r504.json()).error.code).toBe("AI_TIMEOUT");

    const rejected = createTestHarness({
      aiProvider: {
        getCapabilities: async () => ({ configured: true, availableTasks: ["define"] }),
        generate: async () => ({
          text: "sneaky output",
          reportedModelId: "unauthorized-model",
          reportedProviderSlug: "unknown-provider",
          latencyMs: 10,
        }),
      },
    });
    const r502 = await rejected.app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: rejected.authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "laconic",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(r502.status).toBe(502);
    expect(ErrorEnvelopeSchema.parse(await r502.json()).error.code).toBe("AI_PROVIDER_REJECTED");

    const providerErr = createTestHarness({
      aiProvider: {
        getCapabilities: async () => ({ configured: true, availableTasks: ["define"] }),
        generate: async () => {
          throw new AiProviderError("upstream error");
        },
      },
    });
    const rErr = await providerErr.app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: providerErr.authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "laconic",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(rErr.status).toBe(502);
    expect(ErrorEnvelopeSchema.parse(await rErr.json()).error.code).toBe("AI_PROVIDER_ERROR");

    const unavailProvider = createTestHarness({
      aiProvider: {
        getCapabilities: async () => ({ configured: true, availableTasks: ["define"] }),
        generate: async () => {
          throw new AiUnavailableError("down");
        },
      },
    });
    const rDown = await unavailProvider.app.request("/api/v1/ai/requests", {
      method: "POST",
      headers: unavailProvider.authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "laconic",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(rDown.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await rDown.json()).error.code).toBe("AI_UNAVAILABLE");
  });

  it("GET /api/v1/ai/capabilities returns disclosureWarnings and available: false when unconfigured", async () => {
    const enabled = createTestHarness();
    const res1 = await enabled.app.request("/api/v1/ai/capabilities", {
      headers: { Cookie: enabled.cookieHeader },
    });
    expect(res1.status).toBe(200);
    const caps1 = AiCapabilitiesEnvelopeSchema.parse(await res1.json());
    expect(caps1.data.available).toBe(true);
    expect(caps1.data.consentVersion).toBe(AI_CONSENT_VERSION);
    expect(caps1.data.disclosureWarnings).toEqual([APPROVED_ENTRY.disclosureWarning]);
    expect(caps1.data.tasks.summarize).toBe(true);

    const disabled = createTestHarness({
      allowlistEntries: [],
      aiAllowlistPath: "/nonexistent/allowlist.json",
    });
    const res2 = await disabled.app.request("/api/v1/ai/capabilities", {
      headers: { Cookie: disabled.cookieHeader },
    });
    expect(res2.status).toBe(200);
    const caps2 = AiCapabilitiesEnvelopeSchema.parse(await res2.json());
    expect(caps2.data.available).toBe(false);
    expect(caps2.data.policyVersion).toBe("disabled");
    expect(caps2.data.disclosureWarnings).toEqual([]);
  });

  it("GET /api/v1/ai/usage returns exact per-task buckets including summarize scoped to session ownerId", async () => {
    const { app, cookieHeader } = createTestHarness({
      usageCounts: {
        define: 3,
        explain: 2,
        translate: 1,
        summarize: 4,
        tokens: 550,
        cacheHits: { define: 5, summarize: 2 },
      },
    });

    const res = await app.request("/api/v1/ai/usage", {
      headers: { Cookie: cookieHeader },
    });
    expect(res.status).toBe(200);
    const parsed = AiUsageEnvelopeSchema.parse(await res.json());
    expect(parsed.data.available).toBe(true);
    expect(parsed.data.dateUtc).toBe("2026-12-28");
    expect(parsed.data.tasks.define).toEqual({ used: 3, limit: 100, remaining: 97, cacheHits: 5 });
    expect(parsed.data.tasks.explain).toEqual({ used: 2, limit: 40, remaining: 38, cacheHits: 0 });
    expect(parsed.data.tasks.translate).toEqual({
      used: 1,
      limit: 40,
      remaining: 39,
      cacheHits: 0,
    });
    expect(parsed.data.tasks.summarize).toEqual({
      used: 4,
      limit: 20,
      remaining: 16,
      cacheHits: 2,
    });
    expect(parsed.data.tokens).toEqual({ used: 550, limit: 100000, remaining: 99450 });
  });

  it("maps aiDefinition cleanly in toVocabularyEntryDto", () => {
    const record: VocabularyEntryRecord = {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      term: "ephemeral",
      normalizedTerm: "ephemeral",
      aiDefinition: "Lasting for a very short time.",
      reviewStatus: "saved",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    };

    const dto = toVocabularyEntryDto(record);
    expect(dto.aiDefinition).toBe("Lasting for a very short time.");
    expect("ownerId" in dto).toBe(false);
  });

  it("C2A-06b: registers POST /api/v1/ai/requests/stream in OpenAPI and sets private no-store + Vary: Cookie SSE headers", async () => {
    const { app, authHeaders } = createTestHarness();

    const doc = app.getOpenAPIDocument({
      openapi: "3.1.0",
      info: { title: "Lector Test", version: "0.0.0" },
    });
    const streamOp = doc.paths?.["/api/v1/ai/requests/stream"]?.post;
    expect(streamOp).toBeDefined();
    expect(
      (streamOp?.responses?.["200"] as { content?: Record<string, unknown> } | undefined)?.content,
    ).toHaveProperty("text/event-stream");

    const res = await app.request("/api/v1/ai/requests/stream", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        task: "define",
        selectedText: "ephemeral",
        consentVersion: AI_CONSENT_VERSION,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("private, no-cache, no-store, no-transform");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("vary")).toContain("Cookie");

    const bodyText = await res.text();
    expect(bodyText).toContain("event: chunk");
    expect(bodyText).toContain("event: done");
  });
});
