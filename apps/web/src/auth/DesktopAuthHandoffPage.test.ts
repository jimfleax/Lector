import type { UserProfile } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { AuthApiError } from "./api-client.js";
import {
  DesktopAuthHandoffPage,
  isMatchingLoopbackRedirectUrl,
  parseDesktopHandoffParams,
  requestDesktopHandoff,
} from "./DesktopAuthHandoffPage.js";

const VALID_STATE = "state_token_123456";
const VALID_CHALLENGE = "a".repeat(43);
const VALID_REDIRECT_URI = "http://127.0.0.1:45678/callback";

function makeValidSearch(overrides: Record<string, string | undefined> = {}): string {
  const params = new URLSearchParams();
  const base: Record<string, string | undefined> = {
    redirect_uri: VALID_REDIRECT_URI,
    state: VALID_STATE,
    code_challenge: VALID_CHALLENGE,
    code_challenge_method: "S256",
    ...overrides,
  };
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined) {
      params.set(key, value);
    }
  }
  return `?${params.toString()}`;
}

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    status: "active",
    displayName: "Meera Nair",
    email: "meera@example.com",
    interests: [],
    preferences: { theme: "system" },
    createdAt: "2026-12-27T09:00:00.000Z",
    updatedAt: "2026-12-27T09:00:00.000Z",
    ...overrides,
  };
}

function renderPage(props: Parameters<typeof DesktopAuthHandoffPage>[0]): string {
  return renderToStaticMarkup(
    createElement(ContextMenuProvider, null, createElement(DesktopAuthHandoffPage, props)),
  );
}

describe("parseDesktopHandoffParams", () => {
  it("accepts valid IPv4 and IPv6 loopback redirect_uri with S256 PKCE", () => {
    const ipv4 = parseDesktopHandoffParams(makeValidSearch());
    expect(ipv4).toEqual({
      ok: true,
      params: {
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
        codeChallenge: VALID_CHALLENGE,
        codeChallengeMethod: "S256",
      },
    });

    const ipv6Uri = "http://[::1]:49152/oauth/callback";
    const ipv6 = parseDesktopHandoffParams(makeValidSearch({ redirect_uri: ipv6Uri }));
    expect(ipv6.ok).toBe(true);
    if (ipv6.ok) {
      expect(ipv6.params.redirectUri).toBe(ipv6Uri);
    }
  });

  it("rejects non-loopback, https, missing port, credentials, and hash in redirect_uri", () => {
    const badUris = [
      undefined,
      "",
      "https://127.0.0.1:45678/callback",
      "http://localhost:45678/callback",
      "http://evil.example.com:45678/callback",
      "http://127.0.0.1/callback",
      "http://127.0.0.1:0/callback",
      "http://127.0.0.1:70000/callback",
      "http://user:pass@127.0.0.1:45678/callback",
      "http://127.0.0.1:45678/callback#frag",
      "javascript:alert(1)",
    ];
    for (const uri of badUris) {
      const result = parseDesktopHandoffParams(makeValidSearch({ redirect_uri: uri }));
      expect(result.ok, `expected rejection for redirect_uri=${String(uri)}`).toBe(false);
    }
  });

  it("rejects plain or missing code_challenge_method", () => {
    expect(parseDesktopHandoffParams(makeValidSearch({ code_challenge_method: "plain" })).ok).toBe(
      false,
    );
    expect(
      parseDesktopHandoffParams(makeValidSearch({ code_challenge_method: undefined })).ok,
    ).toBe(false);
    expect(parseDesktopHandoffParams(makeValidSearch({ code_challenge_method: "s256" })).ok).toBe(
      false,
    );
  });

  it("rejects invalid state and code_challenge lengths or characters", () => {
    expect(parseDesktopHandoffParams(makeValidSearch({ state: "short" })).ok).toBe(false);
    expect(parseDesktopHandoffParams(makeValidSearch({ state: "s".repeat(513) })).ok).toBe(false);
    expect(parseDesktopHandoffParams(makeValidSearch({ code_challenge: "a".repeat(42) })).ok).toBe(
      false,
    );
    expect(parseDesktopHandoffParams(makeValidSearch({ code_challenge: "a".repeat(129) })).ok).toBe(
      false,
    );
    expect(
      parseDesktopHandoffParams(makeValidSearch({ code_challenge: `${"a".repeat(42)}!` })).ok,
    ).toBe(false);
  });
});

describe("isMatchingLoopbackRedirectUrl", () => {
  it("accepts loopback response URL matching requested origin and pathname", () => {
    expect(
      isMatchingLoopbackRedirectUrl(
        `${VALID_REDIRECT_URI}?code=handoff_code_123456&state=${VALID_STATE}`,
        VALID_REDIRECT_URI,
      ),
    ).toBe(true);
  });

  it("rejects mismatched origin, port, pathname, or non-loopback URLs", () => {
    expect(
      isMatchingLoopbackRedirectUrl(
        "http://127.0.0.1:9999/callback?code=abc&state=123",
        VALID_REDIRECT_URI,
      ),
    ).toBe(false);
    expect(
      isMatchingLoopbackRedirectUrl(
        "http://127.0.0.1:45678/other?code=abc&state=123",
        VALID_REDIRECT_URI,
      ),
    ).toBe(false);
    expect(
      isMatchingLoopbackRedirectUrl("https://evil.example/callback?code=abc", VALID_REDIRECT_URI),
    ).toBe(false);
  });
});

describe("requestDesktopHandoff", () => {
  it("POSTs to /auth/desktop/handoff with credentials and x-csrf-token and validates redirectUrl", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              code: "c".repeat(32),
              expiresAt: "2026-12-30T10:02:00.000Z",
              redirectUrl: `${VALID_REDIRECT_URI}?code=${"c".repeat(32)}&state=${VALID_STATE}`,
            },
            meta: { requestId: "11111111-1111-4111-8111-111111111111" },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    const redirectUrl = await requestDesktopHandoff({
      apiBaseUrl: "https://api.lector.test/api/v1/",
      params: {
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
        codeChallenge: VALID_CHALLENGE,
        codeChallengeMethod: "S256",
      },
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-secret" : undefined),
    });

    expect(redirectUrl).toBe(`${VALID_REDIRECT_URI}?code=${"c".repeat(32)}&state=${VALID_STATE}`);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchFn as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.lector.test/api/v1/auth/desktop/handoff");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-CSRF-Token")).toBe("csrf-secret");
  });

  it("rejects mismatched redirectUrl returned from API", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              code: "c".repeat(32),
              expiresAt: "2026-12-30T10:02:00.000Z",
              redirectUrl: "http://127.0.0.1:9999/callback?code=evil",
            },
            meta: { requestId: "22222222-2222-4222-8222-222222222222" },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    await expect(
      requestDesktopHandoff({
        apiBaseUrl: "https://api.lector.test/api/v1",
        params: {
          redirectUri: VALID_REDIRECT_URI,
          state: VALID_STATE,
          codeChallenge: VALID_CHALLENGE,
          codeChallengeMethod: "S256",
        },
        fetchFn,
        getCookie: () => "csrf-secret",
      }),
    ).rejects.toThrow(/redirect/i);
  });

  it("throws AuthApiError with status and code on HTTP failure", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "UNAUTHENTICATED",
              message: "Please sign in first.",
              requestId: "33333333-3333-4333-8333-333333333333",
            },
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    await expect(
      requestDesktopHandoff({
        apiBaseUrl: "https://api.lector.test/api/v1",
        params: {
          redirectUri: VALID_REDIRECT_URI,
          state: VALID_STATE,
          codeChallenge: VALID_CHALLENGE,
          codeChallengeMethod: "S256",
        },
        fetchFn,
      }),
    ).rejects.toBeInstanceOf(AuthApiError);
  });
});

describe("DesktopAuthHandoffPage", () => {
  it("renders crisp error card with home link when query params are invalid", () => {
    const html = renderPage({ search: "?redirect_uri=https://evil.example/cb" });
    expect(html).toContain("Invalid desktop sign-in link");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("Continue to Lector Desktop");
    expect(html.toLowerCase()).not.toContain("unsigned_alpha");
  });

  it("renders embedded AuthPanel with desktop heading when signed out", () => {
    const html = renderPage({
      search: makeValidSearch(),
      authView: "signed_out",
      user: null,
      autoLoadSession: false,
      googleClientId: "12345.apps.googleusercontent.com",
    });
    expect(html).toContain("Sign in to connect Lector Desktop");
    expect(html).toContain("Sign in with Google");
    expect(html).not.toContain("Continue to Lector Desktop");
  });

  it("renders confirmation card with user details and Continue/Cancel buttons when signed in", () => {
    const html = renderPage({
      search: makeValidSearch(),
      authView: "ready",
      user: makeUser(),
      autoLoadSession: false,
    });
    expect(html).toContain("Connect Lector Desktop?");
    expect(html).toContain("Meera Nair");
    expect(html).toContain("meera@example.com");
    expect(html).toContain("Continue to Lector Desktop");
    expect(html).toContain("Cancel");
    expect(html).toContain('aria-label="Ambient background"');
    expect(html).not.toContain('<aside aria-hidden="true"');
    expect(html.toLowerCase()).not.toContain("unsigned_alpha");
  });
});
