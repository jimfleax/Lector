import { ErrorEnvelopeSchema } from "@lector/contracts";
import { EXPORT_LIMITS } from "@lector/domain";
import {
  AnnotationModel,
  BookModel,
  CollectionModel,
  ReadingGoalModel,
  ReadingProgressModel,
  ReadingSessionModel,
  ReviewModel,
  UserModel,
  VocabularyEntryModel,
} from "@lector/persistence";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { createLazyRuntime, resolveAppConfig } from "./runtime.js";
import { createSlidingWindowRateLimiter } from "./security/index.js";

function buildTestMongoUri(
  protocol: "mongodb" | "mongodb+srv",
  username: string,
  password: string,
  hostAndPath: string,
): string {
  return [`${protocol}:`, "//", username, ":", password, "@", hostAndPath].join("");
}

describe("audit fixes (SEC-01, SEC-02, SEC-03, BE-02, BE-05)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("SEC-01: applies global security headers including HSTS in strict prod and keeps OpenAPI working", async () => {
    const devApp = createApp({
      config: { nodeEnv: "test", webOrigin: "http://localhost:5173" },
    });
    const liveRes = await devApp.request("/api/v1/health/live");
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(liveRes.headers.get("x-frame-options")).toBe("DENY");
    expect(liveRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(liveRes.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(liveRes.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(liveRes.headers.get("strict-transport-security")).toBeNull();

    const openApiRes = await devApp.request("/api/v1/openapi.json");
    expect(openApiRes.status).toBe(200);
    expect(openApiRes.headers.get("x-content-type-options")).toBe("nosniff");

    const prodApp = createApp({
      config: {
        nodeEnv: "production",
        vercelEnv: "production",
        apiBaseUrl: "https://api.lector.example",
        webOrigin: "https://lector.example",
      },
    });
    const prodRes = await prodApp.request("/api/v1/health/live");
    expect(prodRes.status).toBe(200);
    expect(prodRes.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("SEC-02: enforces explicit CORS allowlist and never emits wildcard *", async () => {
    const prodApp = createApp({
      config: {
        nodeEnv: "production",
        vercelEnv: "production",
        apiBaseUrl: "https://api.lector.example",
        webOrigin: "https://lector.example",
      },
    });

    const allowed = await prodApp.request("/api/v1/health/live", {
      headers: { Origin: "https://lector.example" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://lector.example");
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");
    expect(allowed.headers.get("access-control-expose-headers")).toContain("X-Request-Id");
    expect(allowed.headers.get("access-control-expose-headers")).toContain("X-Export-Job-Id");
    expect(allowed.headers.get("access-control-expose-headers")).toContain("Retry-After");

    const evil = await prodApp.request("/api/v1/health/live", {
      headers: { Origin: "https://evil.example" },
    });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();

    const localhostInProd = await prodApp.request("/api/v1/health/live", {
      headers: { Origin: "http://localhost:5173" },
    });
    expect(localhostInProd.headers.get("access-control-allow-origin")).toBeNull();

    const devApp = createApp({
      config: { nodeEnv: "test", webOrigin: "https://staging.lector.example" },
    });
    const localhostInDev = await devApp.request("/api/v1/health/live", {
      headers: { Origin: "http://localhost:5173" },
    });
    expect(localhostInDev.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  });

  it("SEC-03: returns 429 RATE_LIMITED with Retry-After header and supports rateLimiter: null opt-out", async () => {
    const limiter = createSlidingWindowRateLimiter({
      limits: {
        auth: { maxRequests: 1, windowMs: 60_000 },
      },
    });
    const app = createApp({
      config: { nodeEnv: "test" },
      rateLimiter: limiter,
    });

    const first = await app.request("/api/v1/auth/session", {
      headers: { "x-forwarded-for": "198.51.100.42" },
    });
    expect(first.status).not.toBe(429);

    const second = await app.request("/api/v1/auth/session", {
      headers: { "x-forwarded-for": "198.51.100.42" },
    });
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const body = ErrorEnvelopeSchema.parse(await second.json());
    expect(body.error.code).toBe("RATE_LIMITED");

    const disabledApp = createApp({
      config: { nodeEnv: "test" },
      rateLimiter: null,
    });
    for (let i = 0; i < 3; i += 1) {
      const res = await disabledApp.request("/api/v1/auth/session", {
        headers: { "x-forwarded-for": "198.51.100.42" },
      });
      expect(res.status).not.toBe(429);
    }
  });

  it("BE-02: validates strict production env and preview DB guard lazily in createLazyRuntime", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("API_BASE_URL", "");
    vi.stubEnv("WEB_ORIGIN", "");

    const badProdRuntime = createLazyRuntime();
    expect(() => badProdRuntime.getConfig()).toThrowError(/API_BASE_URL.*WEB_ORIGIN/);

    const goodProdRuntime = createLazyRuntime({
      config: {
        nodeEnv: "production",
        vercelEnv: "production",
        apiBaseUrl: "https://api.lector.example",
        webOrigin: "https://lector.example",
      },
    });
    expect(goodProdRuntime.getConfig().webOrigin).toBe("https://lector.example");

    const badPreviewRuntime = createLazyRuntime({
      config: {
        nodeEnv: "production",
        vercelEnv: "preview",
        apiBaseUrl: "https://preview-api.lector.example",
        webOrigin: "https://preview.lector.example",
        mongodbUri: buildTestMongoUri(
          "mongodb+srv",
          "u",
          "secret-pw",
          "cluster.mongodb.net/lector_prod?w=majority",
        ),
      },
    });
    let caught: Error | undefined;
    try {
      badPreviewRuntime.getConfig();
    } catch (err) {
      caught = err as Error;
    }
    expect(caught?.message).toContain("MONGODB_URI");
    expect(caught?.message).not.toContain("secret-pw");
  });

  it("BE-05: bounds all Mongo export queries with .limit(EXPORT_LIMITS.* + 1)", async () => {
    const mockFind = () => {
      const limit = vi.fn().mockReturnThis();
      const lean = vi.fn().mockReturnThis();
      const exec = vi.fn().mockResolvedValue([]);
      return { query: { limit, lean, exec }, limit };
    };

    const books = mockFind();
    const collections = mockFind();
    const progress = mockFind();
    const annotations = mockFind();
    const vocabulary = mockFind();
    const reviews = mockFind();
    const goals = mockFind();
    const sessions = mockFind();

    vi.spyOn(UserModel, "findOne").mockReturnValue({
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(null),
    } as never);
    vi.spyOn(BookModel, "find").mockReturnValue(books.query as never);
    vi.spyOn(CollectionModel, "find").mockReturnValue(collections.query as never);
    vi.spyOn(ReadingProgressModel, "find").mockReturnValue(progress.query as never);
    vi.spyOn(AnnotationModel, "find").mockReturnValue(annotations.query as never);
    vi.spyOn(VocabularyEntryModel, "find").mockReturnValue(vocabulary.query as never);
    vi.spyOn(ReviewModel, "find").mockReturnValue(reviews.query as never);
    vi.spyOn(ReadingGoalModel, "find").mockReturnValue(goals.query as never);
    vi.spyOn(ReadingSessionModel, "find").mockReturnValue(sessions.query as never);

    const runtime = createLazyRuntime({
      config: { nodeEnv: "test", mongodbUri: "mongodb://localhost:27017/lector_test" },
      ensureDbConnected: vi.fn(async () => undefined),
      userRepo: {
        findByPublicId: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      bookRepo: {
        create: vi.fn(),
        findByOwnerAndPublicId: vi.fn(),
        listByOwner: vi.fn(),
        update: vi.fn(),
        softDelete: vi.fn(),
      } as never,
      reviewRepo: {
        findByOwnerAndBook: vi.fn(),
        upsert: vi.fn(),
      } as never,
      exportJobRepo: {
        create: vi.fn(),
        update: vi.fn(),
        findByOwnerAndPublicId: vi.fn(),
        listByOwner: vi.fn(),
      },
      deletionJobRepo: {
        create: vi.fn(),
        findLatestByAccount: vi.fn(),
        findByPublicId: vi.fn(),
        findByResumeTokenHash: vi.fn(),
        update: vi.fn(),
      },
      deletionExecutor: {
        setUserDeleting: vi.fn(),
        runStep: vi.fn(),
      },
    });

    const phase7 = await runtime.resolvePhase7Deps();
    expect(phase7).not.toBeNull();
    if (!phase7) {
      throw new Error("Expected phase7 deps");
    }
    await phase7.exportDataSource.loadUserExportData("11111111-1111-4111-8111-111111111111", {
      includeAiHistory: false,
    });

    expect(books.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxBooks + 1);
    expect(collections.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxCollections + 1);
    expect(progress.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxBooks + 1);
    expect(annotations.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxAnnotations + 1);
    expect(vocabulary.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxVocabulary + 1);
    expect(reviews.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxReviews + 1);
    expect(goals.limit).toHaveBeenCalledWith(10);
    expect(sessions.limit).toHaveBeenCalledWith(EXPORT_LIMITS.maxSessions + 1);
  });

  it("parses both numeric and v-prefixed DRIVE_TOKEN_KEY_VERSION values", () => {
    vi.stubEnv("DRIVE_TOKEN_KEY_VERSION", "v2");
    expect(resolveAppConfig().driveTokenKeyVersion).toBe(2);

    vi.stubEnv("DRIVE_TOKEN_KEY_VERSION", "V3");
    expect(resolveAppConfig().driveTokenKeyVersion).toBe(3);

    vi.stubEnv("DRIVE_TOKEN_KEY_VERSION", "4");
    expect(resolveAppConfig().driveTokenKeyVersion).toBe(4);

    vi.stubEnv("DRIVE_TOKEN_KEY_VERSION", "invalid");
    expect(resolveAppConfig().driveTokenKeyVersion).toBeUndefined();
  });
});
