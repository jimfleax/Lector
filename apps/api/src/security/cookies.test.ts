import { describe, expect, it } from "vitest";
import {
  DEFAULT_SESSION_MAX_AGE_SECONDS,
  buildClearCsrfCookie,
  buildClearSessionCookie,
  buildCsrfCookie,
  buildSessionCookie,
  getCsrfCookieName,
  getSessionCookieName,
  parseCookies,
} from "./cookies.js";

describe("cookies", () => {
  it("uses __Host- prefix on HTTPS and plain names on HTTP", () => {
    expect(getSessionCookieName(true)).toBe("__Host-lector_session");
    expect(getSessionCookieName(false)).toBe("lector_session");
    expect(getCsrfCookieName(true)).toBe("__Host-lector_csrf");
    expect(getCsrfCookieName(false)).toBe("lector_csrf");
  });

  it("builds host-only secure session cookie for HTTPS", () => {
    const cookie = buildSessionCookie("abc123", { isSecure: true });

    expect(cookie).toContain("__Host-lector_session=abc123");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain(`Max-Age=${DEFAULT_SESSION_MAX_AGE_SECONDS}`);
    expect(cookie).not.toMatch(/\bDomain=/i);
  });

  it("builds local HTTP session cookie without Secure or __Host-", () => {
    const cookie = buildSessionCookie("abc123", { isSecure: false, maxAgeSeconds: 600 });

    expect(cookie).toContain("lector_session=abc123");
    expect(cookie).not.toContain("__Host-");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=600");
    expect(cookie).not.toMatch(/\bSecure\b/i);
    expect(cookie).not.toMatch(/\bDomain=/i);
  });

  it("builds non-HttpOnly double-submit CSRF cookie", () => {
    const secureCookie = buildCsrfCookie("csrf-val", { isSecure: true });
    expect(secureCookie).toContain("__Host-lector_csrf=csrf-val");
    expect(secureCookie).toContain("Path=/");
    expect(secureCookie).toContain("Secure");
    expect(secureCookie).toContain("SameSite=Lax");
    expect(secureCookie).not.toMatch(/\bHttpOnly\b/i);
    expect(secureCookie).not.toMatch(/\bDomain=/i);

    const httpCookie = buildCsrfCookie("csrf-val", { isSecure: false });
    expect(httpCookie).toContain("lector_csrf=csrf-val");
    expect(httpCookie).not.toMatch(/\bSecure\b/i);
    expect(httpCookie).not.toMatch(/\bHttpOnly\b/i);
  });

  it("builds clearing cookies with Max-Age=0 and matching attributes", () => {
    const clearSession = buildClearSessionCookie(true);
    expect(clearSession).toContain("__Host-lector_session=");
    expect(clearSession).toContain("Max-Age=0");
    expect(clearSession).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(clearSession).toContain("HttpOnly");
    expect(clearSession).toContain("Secure");
    expect(clearSession).not.toMatch(/\bDomain=/i);

    const clearCsrf = buildClearCsrfCookie(false);
    expect(clearCsrf).toContain("lector_csrf=");
    expect(clearCsrf).toContain("Max-Age=0");
    expect(clearCsrf).not.toMatch(/\bHttpOnly\b/i);
    expect(clearCsrf).not.toMatch(/\bSecure\b/i);
  });

  it("parses cookie headers safely including '=' in values and ignores prototype keys", () => {
    const parsed = parseCookies(
      "__Host-lector_session=abc==; lector_csrf=xyz; __proto__=bad; malformed; encoded=hello%20world",
    );

    expect(parsed["__Host-lector_session"]).toBe("abc==");
    expect(parsed["lector_csrf"]).toBe("xyz");
    expect(parsed["encoded"]).toBe("hello world");
    expect(Object.hasOwn(parsed, "__proto__")).toBe(false);
    expect(Object.hasOwn(parsed, "malformed")).toBe(false);
  });

  it("returns empty object for missing cookie header", () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies(null)).toEqual({});
    expect(parseCookies("")).toEqual({});
  });
});
