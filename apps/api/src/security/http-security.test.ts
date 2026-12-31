import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  buildAllowedOrigins,
  buildCorsMiddleware,
  buildSecurityHeadersMiddleware,
  classifyRateLimitGroup,
  createSlidingWindowRateLimiter,
  extractClientIp,
} from "./http-security.js";

describe("http-security", () => {
  describe("buildAllowedOrigins", () => {
    it("includes localhost dev origins only in non-production and never allows *", () => {
      expect(buildAllowedOrigins("https://app.example.com", false)).toEqual([
        "https://app.example.com",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
      ]);

      expect(buildAllowedOrigins("https://app.example.com", true)).toEqual([
        "https://app.example.com",
      ]);

      expect(buildAllowedOrigins("*", true)).toEqual([]);
      expect(buildAllowedOrigins("*", false)).toEqual([
        "http://localhost:5173",
        "http://127.0.0.1:5173",
      ]);
    });
  });

  describe("buildSecurityHeadersMiddleware", () => {
    it("sets required security headers and toggles HSTS explicitly", async () => {
      const appNoHsts = new Hono();
      appNoHsts.use("*", buildSecurityHeadersMiddleware(false));
      appNoHsts.get("/test", (c) => c.json({ ok: true }));

      const resNoHsts = await appNoHsts.request("/test");
      expect(resNoHsts.headers.get("x-content-type-options")).toBe("nosniff");
      expect(resNoHsts.headers.get("x-frame-options")).toBe("DENY");
      expect(resNoHsts.headers.get("referrer-policy")).toBe("no-referrer");
      expect(resNoHsts.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(resNoHsts.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(resNoHsts.headers.get("strict-transport-security")).toBeNull();

      const appHsts = new Hono();
      appHsts.use("*", buildSecurityHeadersMiddleware(true));
      appHsts.get("/test", (c) => c.json({ ok: true }));

      const resHsts = await appHsts.request("/test");
      expect(resHsts.headers.get("strict-transport-security")).toBe(
        "max-age=31536000; includeSubDomains",
      );
    });
  });

  describe("buildCorsMiddleware", () => {
    it("allows configured origins with credentials and rejects unlisted origins", async () => {
      const app = new Hono();
      app.use("*", buildCorsMiddleware(["https://lector.example"]));
      app.get("/api/test", (c) => c.json({ ok: true }));

      const okRes = await app.request("/api/test", {
        method: "OPTIONS",
        headers: {
          Origin: "https://lector.example",
          "Access-Control-Request-Method": "POST",
        },
      });
      expect(okRes.headers.get("access-control-allow-origin")).toBe("https://lector.example");
      expect(okRes.headers.get("access-control-allow-credentials")).toBe("true");
      expect(okRes.headers.get("access-control-allow-headers")).toContain("X-CSRF-Token");
      expect(okRes.headers.get("access-control-allow-headers")).toContain(
        "X-Deletion-Resume-Token",
      );

      const getRes = await app.request("/api/test", {
        headers: { Origin: "https://lector.example" },
      });
      expect(getRes.headers.get("access-control-expose-headers")).toContain("X-Request-Id");
      expect(getRes.headers.get("access-control-expose-headers")).toContain("X-Export-Job-Id");
      expect(getRes.headers.get("access-control-expose-headers")).toContain("Retry-After");

      const evilRes = await app.request("/api/test", {
        headers: { Origin: "https://evil.example" },
      });
      expect(evilRes.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  describe("classifyRateLimitGroup", () => {
    it("maps API paths to rate limit groups and skips OPTIONS", () => {
      expect(classifyRateLimitGroup("OPTIONS", "/api/v1/auth/google")).toBeNull();
      expect(classifyRateLimitGroup("POST", "/api/v1/auth/google")).toBe("auth");
      expect(classifyRateLimitGroup("GET", "/api/v1/auth/session")).toBe("auth");
      expect(classifyRateLimitGroup("POST", "/api/v1/users/me/export")).toBe("export");
      expect(classifyRateLimitGroup("GET", "/api/v1/users/me/export")).toBeNull();
      expect(classifyRateLimitGroup("POST", "/api/v1/users/me/delete")).toBe("deletion");
      expect(classifyRateLimitGroup("DELETE", "/api/v1/users/me")).toBe("deletion");
      expect(classifyRateLimitGroup("GET", "/api/v1/users/me")).toBeNull();
      expect(classifyRateLimitGroup("PATCH", "/api/v1/users/me")).toBeNull();
      expect(classifyRateLimitGroup("GET", "/api/v1/users/me/deletion")).toBe("deletion");
      expect(classifyRateLimitGroup("POST", "/api/v1/users/me/deletion/resume")).toBe("deletion");
      expect(
        classifyRateLimitGroup(
          "POST",
          "/api/v1/integrations/google-drive/books/11111111-1111-4111-8111-111111111111/upload",
        ),
      ).toBe("upload");
      expect(classifyRateLimitGroup("POST", "/api/v1/sync/push")).toBe("sync");
      expect(classifyRateLimitGroup("POST", "/api/v1/ai/requests")).toBe("ai");
      expect(classifyRateLimitGroup("POST", "/api/v1/ai/requests/stream")).toBe("ai");
      expect(classifyRateLimitGroup("GET", "/api/v1/catalog/search")).toBe("catalog");
      expect(
        classifyRateLimitGroup("GET", "/api/v1/catalog/items/gutenberg:123/cover"),
      ).toBe("catalog");
      expect(
        classifyRateLimitGroup("GET", "/api/v1/internal/maintenance/purge-tombstones"),
      ).toBe("maintenance");
      expect(
        classifyRateLimitGroup("POST", "/api/v1/internal/maintenance/purge-tombstones"),
      ).toBe("maintenance");
      expect(classifyRateLimitGroup("GET", "/api/v1/health/live")).toBeNull();
    });
  });

  describe("extractClientIp", () => {
    it("uses first x-forwarded-for IP, then x-real-ip, then unknown", async () => {
      const app = new Hono();
      app.get("/ip", (c) => c.text(extractClientIp(c)));

      const r1 = await app.request("/ip", {
        headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.1" },
      });
      expect(await r1.text()).toBe("203.0.113.10");

      const r2 = await app.request("/ip", {
        headers: { "x-real-ip": "198.51.100.5" },
      });
      expect(await r2.text()).toBe("198.51.100.5");

      const r3 = await app.request("/ip");
      expect(await r3.text()).toBe("unknown");
    });
  });

  describe("createSlidingWindowRateLimiter", () => {
    it("enforces sliding-window quotas per IP and group and recovers after window elapses", () => {
      let nowMs = 1_000_000;
      const limiter = createSlidingWindowRateLimiter({
        limits: {
          auth: { maxRequests: 2, windowMs: 10_000 },
        },
        now: () => nowMs,
      });

      expect(limiter.check("1.2.3.4", "auth")).toEqual({ allowed: true, retryAfterSeconds: 0 });
      nowMs += 1_000;
      expect(limiter.check("1.2.3.4", "auth")).toEqual({ allowed: true, retryAfterSeconds: 0 });

      const blocked = limiter.check("1.2.3.4", "auth");
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSeconds).toBe(9);

      // Different IP is isolated.
      expect(limiter.check("5.6.7.8", "auth").allowed).toBe(true);
      // Different group is isolated.
      expect(limiter.check("1.2.3.4", "sync").allowed).toBe(true);

      // After first request ages out of window, next request is allowed.
      nowMs += 9_001;
      expect(limiter.check("1.2.3.4", "auth").allowed).toBe(true);
    });

    it("enforces limits independently for ai, catalog, and maintenance groups", () => {
      const nowMs = 2_000_000;
      const limiter = createSlidingWindowRateLimiter({
        limits: {
          ai: { maxRequests: 1, windowMs: 60_000 },
          catalog: { maxRequests: 1, windowMs: 60_000 },
          maintenance: { maxRequests: 1, windowMs: 60_000 },
        },
        now: () => nowMs,
      });

      expect(limiter.check("10.0.0.1", "ai").allowed).toBe(true);
      expect(limiter.check("10.0.0.1", "ai").allowed).toBe(false);
      expect(limiter.check("10.0.0.1", "catalog").allowed).toBe(true);
      expect(limiter.check("10.0.0.1", "catalog").allowed).toBe(false);
      expect(limiter.check("10.0.0.1", "maintenance").allowed).toBe(true);
      expect(limiter.check("10.0.0.1", "maintenance").allowed).toBe(false);
    });
  });
});
