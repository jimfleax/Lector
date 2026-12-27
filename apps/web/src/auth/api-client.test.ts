import type { AuthenticatedSessionData, UserProfile } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  AuthApiError,
  CSRF_COOKIE_INSECURE,
  CSRF_COOKIE_NAMES,
  CSRF_COOKIE_SECURE,
  createAuthApiClient,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "./api-client.js";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_ID = "33333333-3333-4333-8333-333333333333";
const ISO_NOW = "2026-12-27T09:00:00.000Z";
const ISO_EXP = "2027-01-26T09:00:00.000Z";

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: USER_ID,
    status: "active",
    displayName: "Aarav Reader",
    email: "aarav@example.com",
    interests: [],
    preferences: { theme: "system" },
    eligibility: {},
    onboardingComplete: false,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function makeAuthData(overrides: Partial<AuthenticatedSessionData> = {}): AuthenticatedSessionData {
  return {
    authenticated: true,
    user: makeUser(),
    session: {
      sessionId: SESSION_ID,
      platform: "web",
      issuedAt: ISO_NOW,
      expiresAt: ISO_EXP,
    },
    csrfToken: "csrf-from-session-response",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getFetchCall(
  fetchFn: ReturnType<typeof vi.fn<typeof fetch>>,
  index: number,
): [RequestInfo | URL, RequestInit | undefined] {
  const call = fetchFn.mock.calls[index];
  if (!call) {
    throw new Error(`Expected fetch call at index ${index}`);
  }
  return [call[0], call[1]];
}

describe("resolveCsrfTokenFromCookies", () => {
  it("exports secure and insecure CSRF cookie names in preference order", () => {
    expect(CSRF_COOKIE_SECURE).toBe("__Host-lector_csrf");
    expect(CSRF_COOKIE_INSECURE).toBe("lector_csrf");
    expect(CSRF_COOKIE_NAMES).toEqual(["__Host-lector_csrf", "lector_csrf"]);
  });

  it("prefers __Host-lector_csrf over lector_csrf and fallback", () => {
    const token = resolveCsrfTokenFromCookies(
      (name) => (name === "__Host-lector_csrf" ? "secure-tok" : "dev-tok"),
      () => "fallback-tok",
    );
    expect(token).toBe("secure-tok");
  });

  it("extracts __Host-lector_csrf from full cookie header string", () => {
    const token = resolveCsrfTokenFromCookies(
      () => "other=1; __Host-lector_csrf=secure-tok; extra=2",
      () => "fallback-tok",
    );
    expect(token).toBe("secure-tok");
  });

  it("falls through to lector_csrf when full cookie header string only contains lector_csrf", () => {
    const token = resolveCsrfTokenFromCookies(
      () => "other=1; lector_csrf=dev-tok; extra=2",
      () => "fallback-tok",
    );
    expect(token).toBe("dev-tok");
  });

  it("returns raw cookie value when no equals sign is present", () => {
    const token = resolveCsrfTokenFromCookies(
      (name) => (name === "lector_csrf" ? "raw-dev-tok" : undefined),
      () => "fallback-tok",
    );
    expect(token).toBe("raw-dev-tok");
  });

  it("returns normalized fallback when neither cookie exists", () => {
    expect(
      resolveCsrfTokenFromCookies(
        () => undefined,
        () => "fallback-tok",
      ),
    ).toBe("fallback-tok");
    expect(
      resolveCsrfTokenFromCookies(
        () => "",
        () => "",
      ),
    ).toBeUndefined();
  });
});

describe("readCookieValue", () => {
  it("extracts URL-decoded cookie value by exact name", () => {
    expect(readCookieValue("foo=bar; lector_csrf=abc%2B123%3D; other=1", "lector_csrf")).toBe(
      "abc+123=",
    );
    expect(readCookieValue("xlector_csrf=wrong; foo=bar", "lector_csrf")).toBeUndefined();
    expect(readCookieValue("", "lector_csrf")).toBeUndefined();
  });
});

describe("createAuthApiClient", () => {
  it("handles GET /auth/session returning 200 { authenticated: false } (A3)", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        data: { authenticated: false },
        meta: { requestId: REQUEST_ID },
      }),
    );

    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });
    const session = await client.getSession();

    expect(session).toEqual({ authenticated: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = getFetchCall(fetchFn, 0);
    expect(url).toBe("/api/v1/auth/session");
    expect(init?.method).toBe("GET");
    expect(init?.credentials).toBe("include");
  });

  it("caches csrfToken from authenticated session response and sends X-CSRF-Token on mutations", async () => {
    const authData = makeAuthData({ csrfToken: "session-csrf-token-123" });
    const attestedUser = makeUser({
      eligibility: { adultAttestedAt: ISO_NOW, alphaPolicyVersion: "2026-12-alpha-1" },
      onboardingComplete: true,
    });

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ data: authData, meta: { requestId: REQUEST_ID } }))
      .mockResolvedValueOnce(jsonResponse({ data: attestedUser, meta: { requestId: REQUEST_ID } }))
      .mockResolvedValueOnce(
        jsonResponse({ data: { revoked: true }, meta: { requestId: REQUEST_ID } }),
      );

    const client = createAuthApiClient({
      baseUrl: "/api/v1/",
      fetchFn,
      getCookie: () => "",
    });

    const session = await client.getSession();
    expect(session.authenticated).toBe(true);

    const updated = await client.updateMe({
      attestAdult: true,
      acceptAlphaPolicyVersion: "2026-12-alpha-1",
    });
    expect(updated.eligibility.adultAttestedAt).toBe(ISO_NOW);

    const [, patchInit] = getFetchCall(fetchFn, 1);
    expect(patchInit?.method).toBe("PATCH");
    expect(patchInit?.credentials).toBe("include");
    const patchHeaders = new Headers(patchInit?.headers);
    expect(patchHeaders.get("X-CSRF-Token")).toBe("session-csrf-token-123");
    expect(patchHeaders.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(patchInit?.body))).toEqual({
      attestAdult: true,
      acceptAlphaPolicyVersion: "2026-12-alpha-1",
    });

    const logoutResult = await client.logout();
    expect(logoutResult).toEqual({ revoked: true });
    const [, logoutInit] = getFetchCall(fetchFn, 2);
    expect(logoutInit?.method).toBe("POST");
    expect(new Headers(logoutInit?.headers).get("X-CSRF-Token")).toBe("session-csrf-token-123");
  });

  it("prefers fresh lector_csrf cookie over cached session csrfToken", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          data: makeAuthData({ csrfToken: "old-cached-token" }),
          meta: { requestId: REQUEST_ID },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: makeAuthData({ csrfToken: "rotated-csrf" }),
          meta: { requestId: REQUEST_ID },
        }),
      );

    const client = createAuthApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "lector_csrf=cookie-csrf-token-999",
    });

    await client.getSession();
    await client.refreshSession();

    const [, refreshInit] = getFetchCall(fetchFn, 1);
    expect(new Headers(refreshInit?.headers).get("X-CSRF-Token")).toBe("cookie-csrf-token-999");
  });

  it("prefers __Host-lector_csrf cookie over lector_csrf and cached session csrfToken", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          data: makeAuthData({ csrfToken: "old-cached-token" }),
          meta: { requestId: REQUEST_ID },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: makeAuthData({ csrfToken: "rotated-csrf" }),
          meta: { requestId: REQUEST_ID },
        }),
      );

    const client = createAuthApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: (name) =>
        name === "__Host-lector_csrf" ? "secure-cookie-token" : "insecure-cookie-token",
    });

    await client.getSession();
    await client.refreshSession();

    const [, refreshInit] = getFetchCall(fetchFn, 1);
    expect(new Headers(refreshInit?.headers).get("X-CSRF-Token")).toBe("secure-cookie-token");
  });

  it("sends X-CSRF-Protection: 1 and credentials include on POST /auth/google", async () => {
    const fakeIdToken = "eyJhbGciOiJSUzI1NiJ9.fake-payload.fake-signature";
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        data: makeAuthData(),
        meta: { requestId: REQUEST_ID },
      }),
    );

    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });
    const result = await client.signInWithGoogle({ idToken: fakeIdToken, platform: "web" });

    expect(result.authenticated).toBe(true);
    const [url, init] = getFetchCall(fetchFn, 0);
    expect(url).toBe("/api/v1/auth/google");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
    const headers = new Headers(init?.headers);
    expect(headers.get("X-CSRF-Protection")).toBe("1");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("clears cached csrfToken after logout", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          data: makeAuthData({ csrfToken: "token-to-clear" }),
          meta: { requestId: REQUEST_ID },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: { revoked: true }, meta: { requestId: REQUEST_ID } }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: makeUser(), meta: { requestId: REQUEST_ID } }));

    const client = createAuthApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "",
    });

    await client.getSession();
    await client.logout();
    await client.updateMe({ displayName: "After Logout" });

    const [, afterLogoutInit] = getFetchCall(fetchFn, 2);
    expect(new Headers(afterLogoutInit?.headers).get("X-CSRF-Token")).toBeNull();
  });

  it("rejects authority-spoofing fields in PATCH /users/me before calling fetch", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });

    const spoofed = {
      attestAdult: true,
      ownerId: "attacker-controlled-id",
    } as unknown as Parameters<typeof client.updateMe>[0];

    await expect(client.updateMe(spoofed)).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects malformed server responses failing Zod validation", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        data: { authenticated: true, user: { id: "not-a-uuid" } },
      }),
    );

    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });
    await expect(client.getSession()).rejects.toThrow();
  });

  it("extracts safe AuthApiError from error envelope without leaking raw tokens", async () => {
    const secretToken = "eyJhbGciOiJSUzI1NiJ9.super-secret-id-token.sig";
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "INVALID_ID_TOKEN",
            message: "Google ID token verification failed",
            requestId: REQUEST_ID,
          },
        },
        401,
      ),
    );

    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });
    let caught: unknown;
    try {
      await client.signInWithGoogle({ idToken: secretToken, platform: "web" });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AuthApiError);
    const apiErr = caught as AuthApiError;
    expect(apiErr.status).toBe(401);
    expect(apiErr.code).toBe("INVALID_ID_TOKEN");
    expect(apiErr.requestId).toBe(REQUEST_ID);
    expect(apiErr.message).not.toContain(secretToken);
  });

  it("returns generic safe AuthApiError for non-JSON error responses", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("<html>502 Bad Gateway</html>", { status: 502 }));

    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });
    await expect(client.getMe()).rejects.toMatchObject({
      status: 502,
      code: "REQUEST_FAILED",
    });
  });

  it("never exposes token fields when validating GET /users/me", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        data: {
          ...makeUser(),
          tokenHash: "leaked-hash",
        },
        meta: { requestId: REQUEST_ID },
      }),
    );

    const client = createAuthApiClient({ baseUrl: "/api/v1", fetchFn });
    await expect(client.getMe()).rejects.toThrow();
  });
});
