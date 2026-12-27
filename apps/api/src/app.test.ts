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

  it("serves OpenAPI 3.1 document containing all 3 health paths", async () => {
    const res = await app.request("/api/v1/openapi.json");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as {
      openapi: string;
      paths: Record<string, { get?: { deprecated?: boolean } }>;
    };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths["/api/v1/health/live"]?.get).toBeDefined();
    expect(doc.paths["/api/v1/health/ready"]?.get).toBeDefined();
    expect(doc.paths["/api/v1/health"]?.get?.deprecated).toBe(true);
  });
});
