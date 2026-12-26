import { describe, expect, it } from "vitest";
import { app } from "./app.js";

describe("GET /api/v1/health", () => {
  it("returns ok health envelope", async () => {
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; service: string };
    expect(body.status).toBe("ok");
    expect(body.service).toBe("lector-api");
  });

  it("serves OpenAPI 3.1 document", async () => {
    const res = await app.request("/api/v1/openapi.json");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string };
    expect(doc.openapi).toBe("3.1.0");
  });
});
