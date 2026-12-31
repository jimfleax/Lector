import { describe, expect, it } from "vitest";
import { CsrfError, assertPreAuthCsrf, assertValidCsrf, validateCsrf } from "./csrf.js";

const ALLOWED_ORIGIN = "https://app.lector.example";
const CSRF_TOKEN = "valid-csrf-token-value-1234567890";

describe("csrf", () => {
  it("allows safe methods without Origin or CSRF token", () => {
    for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(
        validateCsrf({
          method,
          allowedOrigin: ALLOWED_ORIGIN,
        }),
      ).toEqual({ ok: true });
    }
  });

  it("allows mutation with matching Origin and matching double-submit token", () => {
    expect(
      validateCsrf({
        method: "POST",
        origin: ALLOWED_ORIGIN,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: true });
  });

  it("falls back to Sec-Fetch-Site: same-origin when Origin and Referer are absent", () => {
    expect(
      validateCsrf({
        method: "PATCH",
        secFetchSite: "same-origin",
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: true });
  });

  it("falls back to matching Referer origin when Origin is absent", () => {
    expect(
      validateCsrf({
        method: "DELETE",
        referer: `${ALLOWED_ORIGIN}/settings?tab=account`,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: true });
  });

  it("rejects foreign Origin and spoofed prefix Origin", () => {
    expect(
      validateCsrf({
        method: "POST",
        origin: "https://evil.example",
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: false, reason: "ORIGIN_MISMATCH" });

    expect(
      validateCsrf({
        method: "POST",
        origin: `${ALLOWED_ORIGIN}.evil.com`,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: false, reason: "ORIGIN_MISMATCH" });
  });

  it("rejects missing Origin when Referer and same-origin Sec-Fetch-Site are absent", () => {
    expect(
      validateCsrf({
        method: "POST",
        secFetchSite: "cross-site",
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: false, reason: "MISSING_ORIGIN" });
  });

  it("rejects missing CSRF cookie, missing header, and mismatched token", () => {
    expect(
      validateCsrf({
        method: "POST",
        origin: ALLOWED_ORIGIN,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: false, reason: "MISSING_CSRF_COOKIE" });

    expect(
      validateCsrf({
        method: "POST",
        origin: ALLOWED_ORIGIN,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
      }),
    ).toEqual({ ok: false, reason: "MISSING_CSRF_HEADER" });

    expect(
      validateCsrf({
        method: "POST",
        origin: ALLOWED_ORIGIN,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: "different-token-value-1234567890",
      }),
    ).toEqual({ ok: false, reason: "CSRF_TOKEN_MISMATCH" });
  });

  it("supports pre-auth Origin/Fetch-Site enforcement without double-submit cookie", () => {
    expect(() =>
      assertPreAuthCsrf({
        method: "POST",
        origin: ALLOWED_ORIGIN,
        allowedOrigin: ALLOWED_ORIGIN,
      }),
    ).not.toThrow();

    expect(() =>
      assertPreAuthCsrf({
        method: "POST",
        secFetchSite: "same-origin",
        allowedOrigin: ALLOWED_ORIGIN,
      }),
    ).not.toThrow();

    expect(() =>
      assertPreAuthCsrf({
        method: "POST",
        origin: "https://attacker.example",
        allowedOrigin: ALLOWED_ORIGIN,
      }),
    ).toThrow(CsrfError);
  });

  it("accepts any origin in allowedOrigins list and rejects unlisted origins", () => {
    const devOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];

    expect(
      validateCsrf({
        method: "POST",
        origin: "http://127.0.0.1:5173",
        allowedOrigin: "http://localhost:5173",
        allowedOrigins: devOrigins,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: true });

    expect(
      validateCsrf({
        method: "POST",
        referer: "http://127.0.0.1:5173/settings",
        allowedOrigin: "http://localhost:5173",
        allowedOrigins: devOrigins,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: true });

    expect(
      validateCsrf({
        method: "POST",
        origin: "http://evil.example:5173",
        allowedOrigin: "http://localhost:5173",
        allowedOrigins: devOrigins,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: CSRF_TOKEN,
      }),
    ).toEqual({ ok: false, reason: "ORIGIN_MISMATCH" });
  });

  it("assertValidCsrf throws typed CsrfError on failure", () => {
    try {
      assertValidCsrf({
        method: "POST",
        origin: ALLOWED_ORIGIN,
        allowedOrigin: ALLOWED_ORIGIN,
        csrfCookie: CSRF_TOKEN,
        csrfHeader: "wrong",
      });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(CsrfError);
      expect((error as CsrfError).code).toBe("CSRF_TOKEN_MISMATCH");
    }
  });
});
