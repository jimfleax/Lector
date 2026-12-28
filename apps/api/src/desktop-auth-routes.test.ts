import { randomUUID } from "node:crypto";
import type {
  ExternalIdentityRepository,
  GoogleIdTokenVerifier,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "@lector/application";
import { AuthenticatedSessionEnvelopeSchema, ErrorEnvelopeSchema } from "@lector/contracts";
import type { ExternalIdentityRecord, SessionRecord, UserRecord } from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import {
  DesktopOAuthExchangeError,
  GOOGLE_OAUTH_TOKEN_URL,
  exchangeGoogleDesktopAuthCode,
} from "./security/desktop-oauth.js";
import {
  CSRF_COOKIE_INSECURE,
  InvalidIdTokenError,
  SESSION_COOKIE_INSECURE,
  generateOpaqueToken,
  hashSessionToken,
} from "./security/index.js";

const SESSION_SECRET = "test-session-secret-with-at-least-32-chars!";
const DESKTOP_CLIENT_ID = "desktop-test-client.apps.googleusercontent.com";
const DESKTOP_CLIENT_SECRET = "desktop-test-secret-never-log-me";
const VALID_CODE = "4/0A-secret-auth-code-value";
const VALID_VERIFIER = "a".repeat(64);
const VALID_REDIRECT_URI = "http://127.0.0.1:49152/oauth/callback";
const VALID_STATE = "random-csrf-state-value";
const VALID_ID_TOKEN = "eyJhbGciOiJSUzI1NiJ9.valid-test-id-token.sig";

function createInMemoryStores() {
  const usersById = new Map<string, UserRecord>();
  const identitiesByKey = new Map<string, ExternalIdentityRecord>();
  const sessionsById = new Map<string, SessionRecord>();

  const userRepo: UserRepository = {
    async findByPublicId(ownerId) {
      return usersById.get(ownerId) ?? null;
    },
    async create(user) {
      usersById.set(user.publicId, user);
      return user;
    },
    async update(ownerId, patch: UserUpdatePatch) {
      const existing = usersById.get(ownerId);
      if (!existing) {
        return null;
      }
      const next: UserRecord = {
        ...existing,
        displayName: patch.displayName ?? existing.displayName,
        avatarUrl: patch.avatarUrl ?? existing.avatarUrl,
        interests: patch.interests ?? existing.interests,
        preferences: patch.preferences ?? existing.preferences,
        eligibility: patch.eligibility ?? existing.eligibility,
        updatedAt: patch.updatedAt,
      };
      usersById.set(ownerId, next);
      return next;
    },
  };

  const identityRepo: ExternalIdentityRepository = {
    async findByProviderSubject(provider, subject) {
      return identitiesByKey.get(`${provider}:${subject}`) ?? null;
    },
    async create(identity) {
      identitiesByKey.set(`${identity.provider}:${identity.providerSubject}`, identity);
      return identity;
    },
    async updateMetadata(provider, subject, patch) {
      const key = `${provider}:${subject}`;
      const existing = identitiesByKey.get(key);
      if (!existing) {
        return null;
      }
      const next: ExternalIdentityRecord = {
        ...existing,
        email: patch.email ?? existing.email,
        emailVerified: patch.emailVerified ?? existing.emailVerified,
        displayName: patch.displayName ?? existing.displayName,
        avatarUrl: patch.avatarUrl ?? existing.avatarUrl,
        updatedAt: patch.updatedAt,
      };
      identitiesByKey.set(key, next);
      return next;
    },
  };

  const sessionRepo: SessionRepository = {
    async create(session) {
      sessionsById.set(session.publicId, session);
      return session;
    },
    async findByTokenHash(tokenHash) {
      for (const session of sessionsById.values()) {
        if (session.tokenHash === tokenHash) {
          return session;
        }
      }
      return null;
    },
    async findByPublicId(ownerId, sessionId) {
      const session = sessionsById.get(sessionId);
      return session && session.userId === ownerId ? session : null;
    },
    async touchLastUsed(ownerId, sessionId, lastUsedAt) {
      const session = sessionsById.get(sessionId);
      if (session && session.userId === ownerId) {
        sessionsById.set(sessionId, { ...session, lastUsedAt });
      }
    },
    async revoke(ownerId, sessionId, revokedAt) {
      const session = sessionsById.get(sessionId);
      if (!session || session.userId !== ownerId || session.revokedAt !== undefined) {
        return false;
      }
      sessionsById.set(sessionId, { ...session, revokedAt });
      return true;
    },
    async revokeAllForUser(ownerId, revokedAt) {
      let count = 0;
      for (const [id, session] of sessionsById) {
        if (session.userId === ownerId && session.revokedAt === undefined) {
          sessionsById.set(id, { ...session, revokedAt });
          count += 1;
        }
      }
      return count;
    },
  };

  const tokenService: SessionTokenService = {
    generateRawToken: () => generateOpaqueToken(),
    hashToken: (rawToken) => hashSessionToken(rawToken, SESSION_SECRET),
  };

  return { userRepo, identityRepo, sessionRepo, tokenService };
}

function getSetCookies(res: Response): string[] {
  const fn = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof fn === "function") {
    return fn.call(res.headers);
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

function createDesktopTestApp(options?: {
  googleDesktopClientId?: string | undefined;
  googleDesktopClientSecret?: string | undefined;
  desktopCodeExchanger?:
    | ((input: {
        code: string;
        codeVerifier: string;
        redirectUri: string;
        clientId: string;
        clientSecret?: string | undefined;
      }) => Promise<{ idToken: string }>)
    | undefined;
  desktopVerifier?: GoogleIdTokenVerifier | undefined;
}) {
  const stores = createInMemoryStores();
  const loggedLines: string[] = [];
  const logger = {
    info: (event: string, meta?: Record<string, unknown>) => {
      loggedLines.push(JSON.stringify({ level: "info", event, meta }));
    },
    warn: (event: string, meta?: Record<string, unknown>) => {
      loggedLines.push(JSON.stringify({ level: "warn", event, meta }));
    },
    error: (event: string, meta?: Record<string, unknown>) => {
      loggedLines.push(JSON.stringify({ level: "error", event, meta }));
    },
  };

  const defaultVerifier: GoogleIdTokenVerifier = {
    async verify(idToken) {
      if (idToken !== VALID_ID_TOKEN) {
        throw new InvalidIdTokenError("VERIFICATION_FAILED", "bad token");
      }
      return {
        subject: "google-desktop-sub-123",
        email: "desktop@example.com",
        emailVerified: true,
        displayName: "Desktop Reader",
      };
    },
  };

  const app = createApp({
    config: {
      nodeEnv: "test",
      apiBaseUrl: "http://localhost:3001",
      webOrigin: "http://localhost:5173",
      sessionSecret: SESSION_SECRET,
      googleDesktopClientId: options?.googleDesktopClientId,
      googleDesktopClientSecret: options?.googleDesktopClientSecret,
      isSecureCookies: false,
    },
    userRepo: stores.userRepo,
    identityRepo: stores.identityRepo,
    sessionRepo: stores.sessionRepo,
    tokenService: stores.tokenService,
    desktopVerifier: options?.desktopVerifier ?? defaultVerifier,
    desktopCodeExchanger: options?.desktopCodeExchanger,
    clock: { now: () => new Date("2026-04-01T12:00:00.000Z") },
    idGenerator: { generate: () => randomUUID() },
    logger,
    rateLimiter: null,
  });

  return { app, loggedLines };
}

describe("POST /api/v1/auth/google/desktop-exchange", () => {
  it("returns 503 CONFIG_UNAVAILABLE when GOOGLE_DESKTOP_CLIENT_ID is unset", async () => {
    const { app } = createDesktopTestApp({ googleDesktopClientId: undefined });

    const res = await app.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: VALID_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
      }),
    });

    expect(res.status).toBe(503);
    const parsed = ErrorEnvelopeSchema.parse(await res.json());
    expect(parsed.error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("rejects non-loopback redirectUri and short codeVerifier with 400", async () => {
    const exchanger = vi.fn();
    const { app } = createDesktopTestApp({
      googleDesktopClientId: DESKTOP_CLIENT_ID,
      desktopCodeExchanger: exchanger,
    });

    const badRedirect = await app.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: VALID_VERIFIER,
        redirectUri: "https://evil.example.com/callback",
        state: VALID_STATE,
      }),
    });
    expect(badRedirect.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await badRedirect.json()).error.code).toBe("VALIDATION_ERROR");

    const shortVerifier = await app.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: "too-short",
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
      }),
    });
    expect(shortVerifier.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await shortVerifier.json()).error.code).toBe(
      "VALIDATION_ERROR",
    );
    expect(exchanger).not.toHaveBeenCalled();
  });

  it("returns 401 when upstream code exchange fails or returned id_token is invalid", async () => {
    const { app: badCodeApp } = createDesktopTestApp({
      googleDesktopClientId: DESKTOP_CLIENT_ID,
      desktopCodeExchanger: async () => {
        throw new DesktopOAuthExchangeError("CODE_EXCHANGE_FAILED", "denied");
      },
    });

    const badCodeRes = await badCodeApp.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: VALID_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
      }),
    });
    expect(badCodeRes.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await badCodeRes.json()).error.code).toBe("INVALID_ID_TOKEN");

    const { app: badTokenApp } = createDesktopTestApp({
      googleDesktopClientId: DESKTOP_CLIENT_ID,
      desktopCodeExchanger: async () => ({ idToken: "forged-id-token" }),
    });

    const badTokenRes = await badTokenApp.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: VALID_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
      }),
    });
    expect(badTokenRes.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await badTokenRes.json()).error.code).toBe("INVALID_ID_TOKEN");
  });

  it("exchanges code via form-urlencoded POST with redirect:error, sets cookies, and never logs secrets", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          access_token: "super-secret-access-token",
          id_token: VALID_ID_TOKEN,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const { app, loggedLines } = createDesktopTestApp({
      googleDesktopClientId: DESKTOP_CLIENT_ID,
      googleDesktopClientSecret: DESKTOP_CLIENT_SECRET,
      desktopCodeExchanger: (input) =>
        exchangeGoogleDesktopAuthCode({ ...input, fetchImpl: fetchMock }),
    });

    const res = await app.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: VALID_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: VALID_STATE,
        deviceName: "Linux Desktop",
      }),
    });

    expect(res.status).toBe(200);
    const parsed = AuthenticatedSessionEnvelopeSchema.parse(await res.json());
    expect(parsed.data.authenticated).toBe(true);
    expect(parsed.data.session.platform).toBe("desktop");
    expect(parsed.data.session.deviceLabel).toBe("Linux Desktop");
    expect(parsed.data.user.email).toBe("desktop@example.com");
    expect(parsed.data.csrfToken).toBeTruthy();

    const cookies = getSetCookies(res);
    expect(cookies.some((c) => c.startsWith(`${SESSION_COOKIE_INSECURE}=`))).toBe(true);
    expect(cookies.some((c) => c.startsWith(`${CSRF_COOKIE_INSECURE}=`))).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    if (!firstCall) {
      throw new Error("Expected fetch call");
    }
    const [url, init] = firstCall;
    expect(url).toBe(GOOGLE_OAUTH_TOKEN_URL);
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    const params = new URLSearchParams(String(init?.body));
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("code")).toBe(VALID_CODE);
    expect(params.get("code_verifier")).toBe(VALID_VERIFIER);
    expect(params.get("redirect_uri")).toBe(VALID_REDIRECT_URI);
    expect(params.get("client_id")).toBe(DESKTOP_CLIENT_ID);
    expect(params.get("client_secret")).toBe(DESKTOP_CLIENT_SECRET);

    const allLogs = loggedLines.join("\n");
    expect(allLogs).not.toContain(VALID_CODE);
    expect(allLogs).not.toContain(VALID_VERIFIER);
    expect(allLogs).not.toContain(DESKTOP_CLIENT_SECRET);
    expect(allLogs).not.toContain("super-secret-access-token");
    expect(allLogs).not.toContain(VALID_ID_TOKEN);
  });

  it("omits client_secret when GOOGLE_DESKTOP_CLIENT_SECRET is unset", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify({ id_token: VALID_ID_TOKEN }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const { app } = createDesktopTestApp({
      googleDesktopClientId: DESKTOP_CLIENT_ID,
      googleDesktopClientSecret: undefined,
      desktopCodeExchanger: (input) =>
        exchangeGoogleDesktopAuthCode({ ...input, fetchImpl: fetchMock }),
    });

    const res = await app.request("/api/v1/auth/google/desktop-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: VALID_CODE,
        codeVerifier: VALID_VERIFIER,
        redirectUri: "http://[::1]:50123/cb",
        state: VALID_STATE,
      }),
    });

    expect(res.status).toBe(200);
    const params = new URLSearchParams(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(params.has("client_secret")).toBe(false);
    expect(params.get("redirect_uri")).toBe("http://[::1]:50123/cb");
  });
});
