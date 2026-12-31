import { createHash, randomUUID } from "node:crypto";
import type {
  ExternalIdentityRepository,
  GoogleIdTokenVerifier,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  DesktopHandoffEnvelopeSchema,
  DesktopHandoffExchangeEnvelopeSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import type { ExternalIdentityRecord, SessionRecord, UserRecord } from "@lector/domain";
import type { DesktopAuthHandoffRecord, DesktopAuthHandoffRepository } from "@lector/persistence";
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
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("vary")).toContain("Cookie");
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

function createInMemoryHandoffRepo(): {
  repo: DesktopAuthHandoffRepository;
  byHash: Map<string, DesktopAuthHandoffRecord>;
} {
  const byHash = new Map<string, DesktopAuthHandoffRecord>();
  const repo: DesktopAuthHandoffRepository = {
    async create(record) {
      if (byHash.has(record.codeHash)) {
        throw new Error("Duplicate codeHash");
      }
      byHash.set(record.codeHash, { ...record });
      return { ...record };
    },
    async consumeByCodeHash(codeHash) {
      const existing = byHash.get(codeHash);
      if (!existing) {
        return null;
      }
      byHash.delete(codeHash);
      return { ...existing };
    },
  };
  return { repo, byHash };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

async function createHandoffTestApp(options?: {
  now?: () => Date;
  omitHandoffRepo?: boolean;
  userStatus?: "active" | "suspended";
}) {
  const stores = createInMemoryStores();
  const handoffStore = createInMemoryHandoffRepo();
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

  let currentNow = new Date("2026-04-01T12:00:00.000Z");
  const clock = { now: options?.now ?? (() => currentNow) };
  const advanceTime = (ms: number) => {
    currentNow = new Date(currentNow.getTime() + ms);
  };

  const user: UserRecord = {
    publicId: randomUUID(),
    status: options?.userStatus ?? "active",
    displayName: "Web User",
    email: "web@example.com",
    interests: [],
    preferences: {},
    createdAt: currentNow,
    updatedAt: currentNow,
    schemaVersion: 1,
  };
  await stores.userRepo.create(user);

  const rawSessionToken = stores.tokenService.generateRawToken();
  const session: SessionRecord = {
    publicId: randomUUID(),
    tokenHash: stores.tokenService.hashToken(rawSessionToken),
    userId: user.publicId,
    platform: "web",
    sessionVersion: 1,
    issuedAt: currentNow,
    lastUsedAt: currentNow,
    expiresAt: new Date(currentNow.getTime() + 60 * 60 * 1000),
  };
  await stores.sessionRepo.create(session);
  const csrfToken = generateOpaqueToken();

  const app = createApp({
    config: {
      nodeEnv: "test",
      apiBaseUrl: "http://localhost:3001",
      webOrigin: "http://localhost:5173",
      sessionSecret: SESSION_SECRET,
      isSecureCookies: false,
    },
    userRepo: stores.userRepo,
    identityRepo: stores.identityRepo,
    sessionRepo: stores.sessionRepo,
    tokenService: stores.tokenService,
    ...(options?.omitHandoffRepo ? {} : { desktopAuthHandoffRepo: handoffStore.repo }),
    clock,
    idGenerator: { generate: () => randomUUID() },
    logger,
    rateLimiter: null,
  });

  const authCookie = `${SESSION_COOKIE_INSECURE}=${rawSessionToken}; ${CSRF_COOKIE_INSECURE}=${csrfToken}`;

  return {
    app,
    user,
    csrfToken,
    authCookie,
    handoffStore,
    loggedLines,
    advanceTime,
    setUserStatus: async (status: "active" | "suspended") => {
      const existing = await stores.userRepo.findByPublicId(user.publicId);
      if (existing) {
        await stores.userRepo.create({ ...existing, status });
      }
    },
  };
}

const HANDOFF_STATE = "handoff-state-1234567890abcdef";
const HANDOFF_VERIFIER = "v".repeat(64);
const HANDOFF_CHALLENGE = sha256Base64Url(HANDOFF_VERIFIER);

describe("POST /api/v1/auth/desktop/handoff and /api/v1/auth/desktop/exchange", () => {
  it("returns 503 when handoff repo / DB is unconfigured", async () => {
    const { app, authCookie, csrfToken } = await createHandoffTestApp({ omitHandoffRepo: true });

    const handoffRes = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: authCookie,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
      }),
    });
    expect(handoffRes.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await handoffRes.json()).error.code).toBe(
      "CONFIG_UNAVAILABLE",
    );

    const exchangeRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "a".repeat(43),
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
      }),
    });
    expect(exchangeRes.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await exchangeRes.json()).error.code).toBe(
      "CONFIG_UNAVAILABLE",
    );
  });

  it("returns 401 when handoff request is unauthenticated", async () => {
    const { app, csrfToken } = await createHandoffTestApp();

    const res = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
      }),
    });

    expect(res.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 403 when handoff CSRF check fails", async () => {
    const { app, authCookie } = await createHandoffTestApp();

    const missingHeader = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: authCookie,
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
      }),
    });
    expect(missingHeader.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await missingHeader.json()).error.code).toBe("CSRF_REJECTED");

    const badOrigin = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example.com",
        Cookie: authCookie,
        "x-csrf-token": "wrong",
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
      }),
    });
    expect(badOrigin.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await badOrigin.json()).error.code).toBe("CSRF_REJECTED");
  });

  it("returns 400 for non-loopback redirectUri or plain codeChallengeMethod", async () => {
    const { app, authCookie, csrfToken } = await createHandoffTestApp();

    const nonLoopback = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: authCookie,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        redirectUri: "https://evil.example.com/callback",
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
      }),
    });
    expect(nonLoopback.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await nonLoopback.json()).error.code).toBe("VALIDATION_ERROR");

    const plainMethod = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: authCookie,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "plain",
      }),
    });
    expect(plainMethod.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await plainMethod.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("mints a 120s hashed single-use code, exchanges it without browser CSRF, sets cookies, and rejects replay", async () => {
    const { app, user, authCookie, csrfToken, handoffStore, loggedLines } =
      await createHandoffTestApp();

    const handoffRes = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: authCookie,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
        deviceName: "Ubuntu Desktop",
      }),
    });

    expect(handoffRes.status).toBe(201);
    const handoffParsed = DesktopHandoffEnvelopeSchema.parse(await handoffRes.json());
    const { code, expiresAt, redirectUrl } = handoffParsed.data;
    expect(new Date(expiresAt).getTime()).toBe(
      new Date("2026-04-01T12:00:00.000Z").getTime() + 120_000,
    );

    const parsedRedirect = new URL(redirectUrl);
    expect(`${parsedRedirect.origin}${parsedRedirect.pathname}`).toBe(VALID_REDIRECT_URI);
    expect(parsedRedirect.searchParams.get("code")).toBe(code);
    expect(parsedRedirect.searchParams.get("state")).toBe(HANDOFF_STATE);

    // Raw code must never be stored; only SHA-256 hex digest.
    expect(handoffStore.byHash.has(code)).toBe(false);
    expect(handoffStore.byHash.has(sha256Hex(code))).toBe(true);

    // Pre-auth exchange (no Origin, no Cookie, no x-csrf-token).
    const exchangeRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        deviceName: "Ubuntu Desktop",
      }),
    });

    expect(exchangeRes.status).toBe(200);
    const exchangeParsed = DesktopHandoffExchangeEnvelopeSchema.parse(await exchangeRes.json());
    expect(exchangeParsed.data.authenticated).toBe(true);
    expect(exchangeParsed.data.user.id).toBe(user.publicId);
    expect(exchangeParsed.data.session.platform).toBe("desktop");
    expect(exchangeParsed.data.session.deviceLabel).toBe("Ubuntu Desktop");
    expect(exchangeParsed.data.csrfToken).toBeTruthy();
    expect(exchangeParsed.data.sessionToken).toBeTruthy();

    const cookies = getSetCookies(exchangeRes);
    expect(cookies.some((c) => c.startsWith(`${SESSION_COOKIE_INSECURE}=`))).toBe(true);
    expect(cookies.some((c) => c.startsWith(`${CSRF_COOKIE_INSECURE}=`))).toBe(true);

    // Replay must be rejected with 401.
    const replayRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
      }),
    });
    expect(replayRes.status).toBe(401);

    // Never log secrets.
    const allLogs = loggedLines.join("\n");
    expect(allLogs).not.toContain(code);
    expect(allLogs).not.toContain(HANDOFF_VERIFIER);
    expect(allLogs).not.toContain(exchangeParsed.data.sessionToken ?? "");
    expect(allLogs).not.toContain(exchangeParsed.data.csrfToken);
  });

  it("rejects expired code, wrong state, wrong redirectUri, and wrong codeVerifier with 401", async () => {
    const mint = async (
      app: ReturnType<typeof createApp>,
      authCookie: string,
      csrfToken: string,
    ) => {
      const res = await app.request("/api/v1/auth/desktop/handoff", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          Cookie: authCookie,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          redirectUri: VALID_REDIRECT_URI,
          state: HANDOFF_STATE,
          codeChallenge: HANDOFF_CHALLENGE,
          codeChallengeMethod: "S256",
        }),
      });
      return DesktopHandoffEnvelopeSchema.parse(await res.json()).data.code;
    };

    const { app, authCookie, csrfToken, advanceTime } = await createHandoffTestApp();

    // Expired code
    const expiredCode = await mint(app, authCookie, csrfToken);
    advanceTime(120_001);
    const expiredRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: expiredCode,
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
      }),
    });
    expect(expiredRes.status).toBe(401);

    // Wrong state
    const badStateCode = await mint(app, authCookie, csrfToken);
    const badStateRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: badStateCode,
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: "wrong-state-1234567890abcdef",
      }),
    });
    expect(badStateRes.status).toBe(401);

    // Wrong redirectUri
    const badRedirectCode = await mint(app, authCookie, csrfToken);
    const badRedirectRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: badRedirectCode,
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: "http://127.0.0.1:49999/oauth/callback",
        state: HANDOFF_STATE,
      }),
    });
    expect(badRedirectRes.status).toBe(401);

    // Wrong codeVerifier
    const badVerifierCode = await mint(app, authCookie, csrfToken);
    const badVerifierRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: badVerifierCode,
        codeVerifier: "x".repeat(64),
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
      }),
    });
    expect(badVerifierRes.status).toBe(401);
  });

  it("rejects exchange with 403 when user is no longer active", async () => {
    const { app, authCookie, csrfToken, setUserStatus } = await createHandoffTestApp();
    const res = await app.request("/api/v1/auth/desktop/handoff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: authCookie,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
        codeChallenge: HANDOFF_CHALLENGE,
        codeChallengeMethod: "S256",
      }),
    });
    const code = DesktopHandoffEnvelopeSchema.parse(await res.json()).data.code;

    await setUserStatus("suspended");

    const exchangeRes = await app.request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        codeVerifier: HANDOFF_VERIFIER,
        redirectUri: VALID_REDIRECT_URI,
        state: HANDOFF_STATE,
      }),
    });
    expect(exchangeRes.status).toBe(403);
  });
});
