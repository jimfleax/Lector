import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  PRIVATE_CATALOG_CACHE,
  PRIVATE_NO_STORE,
  PRIVATE_REVALIDATE,
  PUBLIC_CATALOG_CACHE,
  PUBLIC_OPENAPI_CACHE,
  appendVary,
  respondWithJsonEtag,
  setNoStoreHeaders,
  setPrivateRevalidateHeaders,
} from "./cache-headers.js";

describe("cache-headers", () => {
  describe("appendVary", () => {
    it("sets Vary when missing and merges tokens idempotently case-insensitively", async () => {
      const app = new Hono();
      app.get("/vary", (c) => {
        appendVary(c, "Origin");
        appendVary(c, "Cookie");
        appendVary(c, "cookie");
        appendVary(c, "ORIGIN");
        return c.text("ok");
      });

      const res = await app.request("/vary");
      expect(res.headers.get("Vary")).toBe("Origin, Cookie");
    });

    it("ignores empty or whitespace tokens", async () => {
      const app = new Hono();
      app.get("/vary-empty", (c) => {
        appendVary(c, "   ");
        return c.text("ok");
      });

      const res = await app.request("/vary-empty");
      expect(res.headers.get("Vary")).toBeNull();
    });
  });

  describe("setNoStoreHeaders", () => {
    it("sets private no-store, Pragma no-cache, and Vary Cookie", async () => {
      const app = new Hono();
      app.get("/no-store", (c) => {
        setNoStoreHeaders(c);
        return c.json({ ok: true });
      });

      const res = await app.request("/no-store");
      expect(res.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
      expect(res.headers.get("Pragma")).toBe("no-cache");
      expect(res.headers.get("Vary")).toBe("Cookie");
    });
  });

  describe("setPrivateRevalidateHeaders", () => {
    it("sets private max-age=0 must-revalidate and Vary Cookie", async () => {
      const app = new Hono();
      app.get("/revalidate", (c) => {
        setPrivateRevalidateHeaders(c);
        return c.json({ ok: true });
      });

      const res = await app.request("/revalidate");
      expect(res.headers.get("Cache-Control")).toBe(PRIVATE_REVALIDATE);
      expect(res.headers.get("Pragma")).toBeNull();
      expect(res.headers.get("Vary")).toBe("Cookie");
    });
  });

  describe("respondWithJsonEtag", () => {
    it("returns 200 with weak SHA-256 ETag and Cache-Control, then 304 on match", async () => {
      const app = new Hono();
      app.get("/catalog", (c) =>
        respondWithJsonEtag(c, { items: [1, 2, 3] }, PUBLIC_CATALOG_CACHE),
      );
      app.get("/openapi", (c) =>
        respondWithJsonEtag(c, { openapi: "3.1.0" }, PUBLIC_OPENAPI_CACHE),
      );

      const first = await app.request("/catalog");
      expect(first.status).toBe(200);
      expect(first.headers.get("Content-Type")).toContain("application/json");
      expect(first.headers.get("Cache-Control")).toBe(PUBLIC_CATALOG_CACHE);
      const etag = first.headers.get("ETag");
      expect(etag).toMatch(/^W\/"[0-9a-f]{16}"$/);
      expect(await first.json()).toEqual({ items: [1, 2, 3] });

      // Exact weak ETag match
      const exactMatch = await app.request("/catalog", {
        headers: { "If-None-Match": etag ?? "" },
      });
      expect(exactMatch.status).toBe(304);
      expect(exactMatch.headers.get("ETag")).toBe(etag);
      expect(exactMatch.headers.get("Cache-Control")).toBe(PUBLIC_CATALOG_CACHE);
      expect(await exactMatch.text()).toBe("");

      // Comma-separated list match
      const listMatch = await app.request("/catalog", {
        headers: { "If-None-Match": `W/"0000000000000000", ${etag}, "deadbeefdeadbeef"` },
      });
      expect(listMatch.status).toBe(304);
      expect(listMatch.headers.get("ETag")).toBe(etag);

      // Wildcard match
      const wildcardMatch = await app.request("/catalog", {
        headers: { "If-None-Match": "*" },
      });
      expect(wildcardMatch.status).toBe(304);
      expect(wildcardMatch.headers.get("ETag")).toBe(etag);

      // Non-matching ETag returns 200
      const miss = await app.request("/catalog", {
        headers: { "If-None-Match": 'W/"1111111111111111"' },
      });
      expect(miss.status).toBe(200);
      expect(miss.headers.get("ETag")).toBe(etag);

      // OpenAPI cache control remains public without forcing Vary: Cookie
      const openapiRes = await app.request("/openapi");
      expect(openapiRes.status).toBe(200);
      expect(openapiRes.headers.get("Cache-Control")).toBe(PUBLIC_OPENAPI_CACHE);
      expect(openapiRes.headers.get("Vary")).toBeNull();
    });

    it("appends Vary: Cookie on non-public cache-control responses for both 200 and 304", async () => {
      const app = new Hono();
      app.get("/private-catalog", (c) =>
        respondWithJsonEtag(c, { items: ["secret"] }, PRIVATE_CATALOG_CACHE),
      );
      app.get("/private-no-store", (c) =>
        respondWithJsonEtag(c, { ok: true }, PRIVATE_NO_STORE),
      );

      const first = await app.request("/private-catalog");
      expect(first.status).toBe(200);
      expect(first.headers.get("Cache-Control")).toBe(PRIVATE_CATALOG_CACHE);
      expect(first.headers.get("Vary")).toBe("Cookie");
      const etag = first.headers.get("ETag") ?? "";

      const notModified = await app.request("/private-catalog", {
        headers: { "If-None-Match": etag },
      });
      expect(notModified.status).toBe(304);
      expect(notModified.headers.get("Cache-Control")).toBe(PRIVATE_CATALOG_CACHE);
      expect(notModified.headers.get("Vary")).toBe("Cookie");

      const noStore = await app.request("/private-no-store");
      expect(noStore.status).toBe(200);
      expect(noStore.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE);
      expect(noStore.headers.get("Vary")).toBe("Cookie");
    });
  });
});
