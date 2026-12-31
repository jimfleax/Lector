import { ConflictError, ForbiddenError } from "@lector/application";
import { ErrorEnvelopeSchema, HealthEnvelopeSchema, PublicIdSchema } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import { app, createApp } from "./app.js";

describe("API A2 envelopes, request ID, and error handling", () => {
  it("returns HealthEnvelopeSchema on GET /api/v1/health/live with generated X-Request-Id", async () => {
    const res = await app.request("/api/v1/health/live");
    expect(res.status).toBe(200);
    const headerId = res.headers.get("X-Request-Id");
    expect(PublicIdSchema.safeParse(headerId).success).toBe(true);

    const parsed = HealthEnvelopeSchema.parse(await res.json());
    expect(parsed.data.status).toBe("ok");
    expect(parsed.data.service).toBe("lector-api");
    expect(parsed.meta?.requestId).toBe(headerId);
  });

  it("echoes valid incoming X-Request-Id and replaces invalid ones", async () => {
    const validId = "550e8400-e29b-41d4-a716-446655440000";
    const resValid = await app.request("/api/v1/health/live", {
      headers: { "X-Request-Id": validId },
    });
    expect(resValid.headers.get("X-Request-Id")).toBe(validId);
    const bodyValid = HealthEnvelopeSchema.parse(await resValid.json());
    expect(bodyValid.meta?.requestId).toBe(validId);

    const resInvalid = await app.request("/api/v1/health/live", {
      headers: { "X-Request-Id": "not-a-uuid" },
    });
    const replacedId = resInvalid.headers.get("X-Request-Id");
    expect(replacedId).not.toBe("not-a-uuid");
    expect(PublicIdSchema.safeParse(replacedId).success).toBe(true);
  });

  it("returns HealthEnvelopeSchema with checks object on GET /api/v1/health/ready", async () => {
    const res = await app.request("/api/v1/health/ready");
    expect(res.status).toBe(200);
    const parsed = HealthEnvelopeSchema.parse(await res.json());
    expect(parsed.data.status).toBe("ok");
    expect(parsed.data.service).toBe("lector-api");
    expect(parsed.data.checks).toEqual({ database: "unconfigured" });
    expect(parsed.meta?.requestId).toBe(res.headers.get("X-Request-Id"));
  });

  it("returns wrapped A2 HealthEnvelopeSchema on deprecated GET /api/v1/health", async () => {
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const parsed = HealthEnvelopeSchema.parse(await res.json());
    expect(parsed.data.status).toBe("ok");
    expect(parsed.data.service).toBe("lector-api");
    expect(parsed.meta?.requestId).toBe(res.headers.get("X-Request-Id"));
  });

  it("returns ErrorEnvelopeSchema 404 for unknown routes", async () => {
    const res = await app.request("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    const headerId = res.headers.get("X-Request-Id");
    expect(PublicIdSchema.safeParse(headerId).success).toBe(true);

    const parsed = ErrorEnvelopeSchema.parse(await res.json());
    expect(parsed.error.code).toBe("NOT_FOUND");
    expect(parsed.error.requestId).toBe(headerId);
  });

  it("returns ErrorEnvelopeSchema 500 without leaking stack traces or secrets", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const testApp = createApp();
      testApp.get("/api/v1/__test_boom__", () => {
        throw new Error("boom-secret-token-xyz");
      });

      const res = await testApp.request("/api/v1/__test_boom__");
      expect(res.status).toBe(500);
      const headerId = res.headers.get("X-Request-Id");
      expect(PublicIdSchema.safeParse(headerId).success).toBe(true);

      const text = await res.text();
      expect(text).not.toContain("boom-secret-token-xyz");
      expect(text).not.toContain("at ");

      const parsed = ErrorEnvelopeSchema.parse(JSON.parse(text));
      expect(parsed.error.code).toBe("INTERNAL_ERROR");
      expect(parsed.error.requestId).toBe(headerId);

      expect(spy).toHaveBeenCalledTimes(1);
      const logged = String(spy.mock.calls[0]?.[0] ?? "");
      expect(logged).not.toContain("boom-secret-token-xyz");
      expect(logged).toContain(headerId ?? "");
    } finally {
      spy.mockRestore();
    }
  });

  it("serves OpenAPI 3.1 document containing all 3 health paths with public cache headers", async () => {
    const res = await app.request("/api/v1/openapi.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    const doc = (await res.json()) as {
      openapi: string;
      paths: Record<string, { get?: { deprecated?: boolean } }>;
    };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths["/api/v1/health/live"]?.get).toBeDefined();
    expect(doc.paths["/api/v1/health/ready"]?.get).toBeDefined();
    expect(doc.paths["/api/v1/health"]?.get?.deprecated).toBe(true);
  });

  it("maps deletion route ForbiddenError and ConflictError using library scope instead of auth", async () => {
    const testApp = createApp({ rateLimiter: null });
    testApp.get("/api/v1/users/me/deletion/__forbidden__", () => {
      throw new ForbiddenError("Denied");
    });
    testApp.post("/api/v1/account/delete/__conflict__", () => {
      throw new ConflictError("Conflict");
    });

    const forbiddenRes = await testApp.request("/api/v1/users/me/deletion/__forbidden__");
    expect(forbiddenRes.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await forbiddenRes.json()).error.code).toBe("FORBIDDEN");

    const conflictRes = await testApp.request("/api/v1/account/delete/__conflict__", {
      method: "POST",
    });
    expect(conflictRes.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await conflictRes.json()).error.code).toBe("CONFLICT");
  });

  it("maps ai and catalog route ForbiddenError and ConflictError using library scope", async () => {
    const testApp = createApp({
      rateLimiter: null,
      userRepo: {
        findByPublicId: async () => null,
        create: async (u) => u,
        update: async () => null,
      },
      sessionRepo: {
        create: async (s) => s,
        findByTokenHash: async () => {
          throw new ForbiddenError("AI denied");
        },
        findByPublicId: async () => null,
        touchLastUsed: async () => {},
        revoke: async () => false,
        revokeAllForUser: async () => 0,
      },
      tokenService: {
        generateRawToken: () => "tok",
        hashToken: (raw) => `h:${raw}`,
      },
    });
    const aiForbiddenRes = await testApp.request("/api/v1/ai/requests", {
      method: "POST",
      headers: { Cookie: "lector_session=abc" },
    });
    expect(aiForbiddenRes.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await aiForbiddenRes.json()).error.code).toBe("FORBIDDEN");

    const conflictApp = createApp({
      rateLimiter: null,
      userRepo: {
        findByPublicId: async () => null,
        create: async (u) => u,
        update: async () => null,
      },
      sessionRepo: {
        create: async (s) => s,
        findByTokenHash: async () => {
          throw new ConflictError("Catalog conflict");
        },
        findByPublicId: async () => null,
        touchLastUsed: async () => {},
        revoke: async () => false,
        revokeAllForUser: async () => 0,
      },
      tokenService: {
        generateRawToken: () => "tok",
        hashToken: (raw) => `h:${raw}`,
      },
    });
    const catalogConflictRes = await conflictApp.request("/api/v1/catalog/search", {
      headers: { Cookie: "lector_session=abc" },
    });
    expect(catalogConflictRes.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await catalogConflictRes.json()).error.code).toBe("CONFLICT");
  });

  it("enforces default 512 KiB body limit on JSON routes while skipping sync/push and drive upload", async () => {
    const testApp = createApp({
      config: {
        nodeEnv: "development",
        webOrigin: "http://localhost:5173",
      },
      rateLimiter: null,
    });
    const oversizedBody = JSON.stringify({ pad: "x".repeat(520 * 1024) });

    const jsonRes = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        "Content-Type": "application/json",
      },
      body: oversizedBody,
    });
    expect(jsonRes.status).toBe(413);
    expect(ErrorEnvelopeSchema.parse(await jsonRes.json()).error.code).toBe("PAYLOAD_TOO_LARGE");

    const syncRes = await testApp.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        "Content-Type": "application/json",
      },
      body: oversizedBody,
    });
    // Bypasses default 512 KiB limit (reaches auth guard returning 503 unconfigured instead of 413).
    expect(syncRes.status).toBe(503);

    const driveUploadRes = await testApp.request(
      "/api/v1/integrations/google-drive/books/550e8400-e29b-41d4-a716-446655440000/upload",
      {
        method: "POST",
        headers: {
          Origin: "http://localhost:5173",
          "Content-Type": "application/octet-stream",
        },
        body: oversizedBody,
      },
    );
    // Bypasses default 512 KiB limit (reaches auth guard returning 503 unconfigured instead of 413).
    expect(driveUploadRes.status).toBe(503);
  });

  it("sets private, no-store, Pragma, and Vary: Cookie on auth token endpoints", async () => {
    const devApp = createApp({
      config: {
        nodeEnv: "development",
        webOrigin: "http://localhost:5173",
      },
      rateLimiter: null,
    });

    const googleRes = await devApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ idToken: "dummy", platform: "web" }),
    });
    expect(googleRes.headers.get("cache-control")).toBe("private, no-store");
    expect(googleRes.headers.get("pragma")).toBe("no-cache");
    expect(googleRes.headers.get("vary")).toContain("Cookie");

    const refreshRes = await devApp.request("/api/v1/auth/session/refresh", {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
      },
    });
    expect(refreshRes.headers.get("cache-control")).toBe("private, no-store");
    expect(refreshRes.headers.get("pragma")).toBe("no-cache");
    expect(refreshRes.headers.get("vary")).toContain("Cookie");
  });

  it("accepts dev 127.0.0.1 origin on pre-auth CSRF in non-production and rejects it in production", async () => {
    const devApp = createApp({
      config: {
        nodeEnv: "development",
        webOrigin: "http://localhost:5173",
      },
      rateLimiter: null,
    });
    const devRes = await devApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:5173",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ idToken: "dummy", platform: "web" }),
    });
    // Passes CSRF check (reaches 503 CONFIG_UNAVAILABLE since verifier isn't configured)
    expect(devRes.status).toBe(503);

    const prodApp = createApp({
      config: {
        nodeEnv: "production",
        webOrigin: "https://app.example.com",
        apiBaseUrl: "https://api.example.com",
      },
      rateLimiter: null,
    });
    const prodRes = await prodApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:5173",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ idToken: "dummy", platform: "web" }),
    });
    expect(prodRes.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await prodRes.json()).error.code).toBe("CSRF_REJECTED");
  });
});
