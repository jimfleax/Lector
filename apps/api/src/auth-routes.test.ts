import { randomUUID } from "node:crypto";
import type {
  ExternalIdentityRepository,
  GoogleIdTokenVerifier,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "@lector/application";
import {
  AuthLogoutEnvelopeSchema,
  AuthSessionEnvelopeSchema,
  AuthenticatedSessionEnvelopeSchema,
  ErrorEnvelopeSchema,
  HealthEnvelopeSchema,
  UserProfileEnvelopeSchema,
} from "@lector/contracts";
import {
  ALPHA_POLICY_VERSION,
  type ExternalIdentityRecord,
  type SessionRecord,
  type UserRecord,
} from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import {
  CSRF_COOKIE_INSECURE,
  CSRF_COOKIE_SECURE,
  InvalidIdTokenError,
  SESSION_COOKIE_INSECURE,
  SESSION_COOKIE_SECURE,
  generateOpaqueToken,
  hashSessionToken,
} from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const SESSION_SECRET = "test-session-secret-with-at-least-32-chars!";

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
      const key = `${identity.provider}:${identity.providerSubject}`;
      identitiesByKey.set(key, identity);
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
      if (!session || session.userId !== ownerId) {
        return null;
      }
      return session;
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
      for (const [id, session] of sessionsById.entries()) {
        if (session.userId === ownerId && session.revokedAt === undefined) {
          sessionsById.set(id, { ...session, revokedAt });
          count += 1;
        }
      }
      return count;
    },
  };

  return { usersById, identitiesByKey, sessionsById, userRepo, identityRepo, sessionRepo };
}

function createFakeVerifier(): GoogleIdTokenVerifier {
  return {
    async verify(idToken) {
      if (idToken === "valid-user-a") {
        return {
          subject: "google-sub-a",
          email: "alice@example.com",
          emailVerified: true,
          displayName: "Alice",
          avatarUrl: "https://example.com/alice.png",
        };
      }
      if (idToken === "valid-user-b") {
        return {
          subject: "google-sub-b",
          email: "bob@example.com",
          emailVerified: true,
          displayName: "Bob",
        };
      }
      if (idToken === "expired-token") {
        throw new InvalidIdTokenError("TOKEN_EXPIRED", "Google ID token has expired");
      }
      if (idToken === "wrong-aud-token") {
        throw new InvalidIdTokenError("INVALID_AUDIENCE", "Google ID token audience mismatch");
      }
      throw new InvalidIdTokenError("VERIFICATION_FAILED", "Google ID token verification failed");
    },
  };
}

function createTestTokenService(): SessionTokenService {
  return {
    generateRawToken: () => generateOpaqueToken(),
    hashToken: (raw) => hashSessionToken(raw, SESSION_SECRET),
  };
}

function extractCookies(res: Response): Map<string, string> {
  const cookies = new Map<string, string>();
  const setCookies = res.headers.getSetCookie();
  for (const header of setCookies) {
    const firstPart = header.split(";")[0] ?? "";
    const eqIndex = firstPart.indexOf("=");
    if (eqIndex > 0) {
      const name = firstPart.slice(0, eqIndex).trim();
      const value = decodeURIComponent(firstPart.slice(eqIndex + 1).trim());
      cookies.set(name, value);
    }
  }
  return cookies;
}

function buildCookieHeader(cookies: Map<string, string>): string {
  return Array.from(cookies.entries())
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
}

function makeTestApp(options?: {
  nodeEnv?: "development" | "test" | "production";
  vercelEnv?: "development" | "preview" | "production";
  pingDb?: (timeoutMs: number) => Promise<"ok" | "unavailable">;
  now?: () => Date;
}) {
  const stores = createInMemoryStores();
  const noopLogger = { info: () => {}, warn: () => {}, error: () => {} };
  const testApp = createApp({
    config: {
      nodeEnv: options?.nodeEnv ?? "test",
      vercelEnv: options?.vercelEnv,
      webOrigin: WEB_ORIGIN,
      apiBaseUrl: "http://localhost:3001",
    },
    verifier: createFakeVerifier(),
    userRepo: stores.userRepo,
    identityRepo: stores.identityRepo,
    sessionRepo: stores.sessionRepo,
    tokenService: createTestTokenService(),
    pingDb: options?.pingDb,
    clock: { now: options?.now ?? (() => new Date("2026-12-27T10:00:00.000Z")) },
    idGenerator: { generate: () => randomUUID() },
    logger: noopLogger,
  });
  return { testApp, stores };
}

describe("auth and user routes (T1.8)", () => {
  it("supports full lifecycle: login, session, refresh (rotates cookie), me, PATCH attestation, logout", async () => {
    const { testApp, stores } = makeTestApp();

    // 1. Logged-out session returns 200 { authenticated: false }
    const loggedOutRes = await testApp.request("/api/v1/auth/session");
    expect(loggedOutRes.status).toBe(200);
    const loggedOut = AuthSessionEnvelopeSchema.parse(await loggedOutRes.json());
    expect(loggedOut.data.authenticated).toBe(false);

    // 2. Login via POST /api/v1/auth/google
    const loginRes = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify({ idToken: "valid-user-a", platform: "web", deviceLabel: "Chrome" }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = AuthenticatedSessionEnvelopeSchema.parse(await loginRes.json());
    expect(loginBody.data.authenticated).toBe(true);
    expect(loginBody.data.user.email).toBe("alice@example.com");
    expect(loginBody.data.user.onboardingComplete).toBe(false);
    expect(loginBody.data.csrfToken).toBeTruthy();

    const setCookieHeaders = loginRes.headers.getSetCookie();
    expect(
      setCookieHeaders.some(
        (h) => h.startsWith(`${SESSION_COOKIE_INSECURE}=`) && h.includes("HttpOnly"),
      ),
    ).toBe(true);
    expect(setCookieHeaders.some((h) => h.startsWith(`${CSRF_COOKIE_INSECURE}=`))).toBe(true);

    const cookies1 = extractCookies(loginRes);
    const oldSessionCookie = cookies1.get(SESSION_COOKIE_INSECURE);
    const csrf1 = cookies1.get(CSRF_COOKIE_INSECURE);
    expect(oldSessionCookie).toBeTruthy();
    expect(csrf1).toBe(loginBody.data.csrfToken);

    // Raw token is never persisted in session repo
    for (const stored of stores.sessionsById.values()) {
      expect(stored.tokenHash).not.toBe(oldSessionCookie);
      expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    }

    // 3. GET /api/v1/auth/session while authenticated refreshes CSRF cookie
    const sessionRes = await testApp.request("/api/v1/auth/session", {
      headers: { Cookie: buildCookieHeader(cookies1) },
    });
    expect(sessionRes.status).toBe(200);
    const sessionBody = AuthSessionEnvelopeSchema.parse(await sessionRes.json());
    expect(sessionBody.data.authenticated).toBe(true);
    expect(
      sessionRes.headers.getSetCookie().some((h) => h.startsWith(`${CSRF_COOKIE_INSECURE}=`)),
    ).toBe(true);

    // 4. GET /api/v1/users/me
    const meRes = await testApp.request("/api/v1/users/me", {
      headers: { Cookie: buildCookieHeader(cookies1) },
    });
    expect(meRes.status).toBe(200);
    const meBody = UserProfileEnvelopeSchema.parse(await meRes.json());
    expect(meBody.data.id).toBe(loginBody.data.user.id);

    // 5. PATCH /api/v1/users/me with preferences + adult attestation
    const patchRes = await testApp.request("/api/v1/users/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: buildCookieHeader(cookies1),
        "X-CSRF-Token": csrf1 ?? "",
      },
      body: JSON.stringify({
        displayName: "Alice Reader",
        preferences: { theme: "dark", language: "en-IN" },
        attestAdult: true,
        acceptAlphaPolicyVersion: ALPHA_POLICY_VERSION,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = UserProfileEnvelopeSchema.parse(await patchRes.json());
    expect(patchBody.data.displayName).toBe("Alice Reader");
    expect(patchBody.data.preferences.theme).toBe("dark");
    expect(patchBody.data.onboardingComplete).toBe(true);
    expect(patchBody.data.eligibility.alphaPolicyVersion).toBe(ALPHA_POLICY_VERSION);

    // 6. POST /api/v1/auth/session/refresh rotates session token
    const refreshRes = await testApp.request("/api/v1/auth/session/refresh", {
      method: "POST",
      headers: {
        Origin: WEB_ORIGIN,
        Cookie: buildCookieHeader(cookies1),
        "X-CSRF-Token": csrf1 ?? "",
      },
    });
    expect(refreshRes.status).toBe(200);
    const refreshBody = AuthenticatedSessionEnvelopeSchema.parse(await refreshRes.json());
    expect(refreshBody.data.session.sessionId).not.toBe(loginBody.data.session.sessionId);

    const cookies2 = extractCookies(refreshRes);
    const newSessionCookie = cookies2.get(SESSION_COOKIE_INSECURE);
    const csrf2 = cookies2.get(CSRF_COOKIE_INSECURE);
    expect(newSessionCookie).not.toBe(oldSessionCookie);

    // Old rotated session cookie is now rejected
    const oldMeRes = await testApp.request("/api/v1/users/me", {
      headers: { Cookie: buildCookieHeader(cookies1) },
    });
    expect(oldMeRes.status).toBe(401);

    // 7. POST /api/v1/auth/logout revokes session and clears cookies
    const logoutRes = await testApp.request("/api/v1/auth/logout", {
      method: "POST",
      headers: {
        Origin: WEB_ORIGIN,
        Cookie: buildCookieHeader(cookies2),
        "X-CSRF-Token": csrf2 ?? "",
      },
    });
    expect(logoutRes.status).toBe(200);
    const logoutBody = AuthLogoutEnvelopeSchema.parse(await logoutRes.json());
    expect(logoutBody.data.revoked).toBe(true);
    const clearCookies = logoutRes.headers.getSetCookie();
    expect(
      clearCookies.some(
        (h) => h.startsWith(`${SESSION_COOKIE_INSECURE}=;`) && h.includes("Max-Age=0"),
      ),
    ).toBe(true);

    // Revoked session is rejected on /users/me and returns unauthenticated on /auth/session
    const revokedMe = await testApp.request("/api/v1/users/me", {
      headers: { Cookie: buildCookieHeader(cookies2) },
    });
    expect(revokedMe.status).toBe(401);

    const revokedSession = await testApp.request("/api/v1/auth/session", {
      headers: { Cookie: buildCookieHeader(cookies2) },
    });
    expect(revokedSession.status).toBe(200);
    expect(AuthSessionEnvelopeSchema.parse(await revokedSession.json()).data.authenticated).toBe(
      false,
    );
  });

  it("uses __Host- prefixed Secure cookies in production", async () => {
    const { testApp } = makeTestApp({ nodeEnv: "production" });
    const loginRes = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({ idToken: "valid-user-a" }),
    });
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers.getSetCookie();
    expect(
      setCookies.some(
        (h) =>
          h.startsWith(`${SESSION_COOKIE_SECURE}=`) &&
          h.includes("Secure") &&
          h.includes("HttpOnly"),
      ),
    ).toBe(true);
    expect(
      setCookies.some((h) => h.startsWith(`${CSRF_COOKIE_SECURE}=`) && h.includes("Secure")),
    ).toBe(true);
  });

  it("rejects wrong-aud, expired, and invalid Google ID tokens with 401 INVALID_ID_TOKEN", async () => {
    const { testApp } = makeTestApp();
    for (const badToken of ["wrong-aud-token", "expired-token", "totally-invalid"]) {
      const res = await testApp.request("/api/v1/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
        body: JSON.stringify({ idToken: badToken }),
      });
      expect(res.status).toBe(401);
      const parsed = ErrorEnvelopeSchema.parse(await res.json());
      expect(parsed.error.code).toBe("INVALID_ID_TOKEN");
      expect(parsed.error.message).not.toContain(badToken);
    }
  });

  it("never accepts Google ID token as Authorization: Bearer", async () => {
    const { testApp } = makeTestApp();

    const sessionRes = await testApp.request("/api/v1/auth/session", {
      headers: { Authorization: "Bearer valid-user-a" },
    });
    expect(sessionRes.status).toBe(200);
    expect(AuthSessionEnvelopeSchema.parse(await sessionRes.json()).data.authenticated).toBe(false);

    const meRes = await testApp.request("/api/v1/users/me", {
      headers: { Authorization: "Bearer valid-user-a" },
    });
    expect(meRes.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(await meRes.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects CSRF Origin mismatch and missing/mismatched double-submit token with 403", async () => {
    const { testApp } = makeTestApp();

    // Pre-auth Origin mismatch
    const badOriginLogin = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ idToken: "valid-user-a" }),
    });
    expect(badOriginLogin.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await badOriginLogin.json()).error.code).toBe("CSRF_REJECTED");

    // Login normally
    const loginRes = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({ idToken: "valid-user-a" }),
    });
    const cookies = extractCookies(loginRes);

    // PATCH without X-CSRF-Token
    const missingHeader = await testApp.request("/api/v1/users/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: buildCookieHeader(cookies),
      },
      body: JSON.stringify({ displayName: "Nope" }),
    });
    expect(missingHeader.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await missingHeader.json()).error.code).toBe("CSRF_REJECTED");

    // PATCH with mismatched X-CSRF-Token
    const mismatchHeader = await testApp.request("/api/v1/users/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: buildCookieHeader(cookies),
        "X-CSRF-Token": "wrong-csrf-token",
      },
      body: JSON.stringify({ displayName: "Nope" }),
    });
    expect(mismatchHeader.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await mismatchHeader.json()).error.code).toBe("CSRF_REJECTED");
  });

  it("enforces cross-user isolation and rejects spoofing fields on PATCH /api/v1/users/me", async () => {
    const { testApp } = makeTestApp();

    const loginA = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({ idToken: "valid-user-a" }),
    });
    const cookiesA = extractCookies(loginA);
    const bodyA = AuthenticatedSessionEnvelopeSchema.parse(await loginA.json());

    const loginB = await testApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({ idToken: "valid-user-b" }),
    });
    const cookiesB = extractCookies(loginB);
    const bodyB = AuthenticatedSessionEnvelopeSchema.parse(await loginB.json());
    expect(bodyA.data.user.id).not.toBe(bodyB.data.user.id);

    // Reject spoofing fields (ownerId, status, email, _id)
    for (const payload of [
      { ownerId: bodyB.data.user.id },
      { status: "suspended" },
      { email: "hacked@example.com" },
      { _id: "internal-id" },
    ]) {
      const spoofRes = await testApp.request("/api/v1/users/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB_ORIGIN,
          Cookie: buildCookieHeader(cookiesA),
          "X-CSRF-Token": cookiesA.get(CSRF_COOKIE_INSECURE) ?? "",
        },
        body: JSON.stringify(payload),
      });
      expect(spoofRes.status).toBe(400);
      expect(ErrorEnvelopeSchema.parse(await spoofRes.json()).error.code).toBe("VALIDATION_ERROR");
    }

    // User A updating own profile does not affect User B
    await testApp.request("/api/v1/users/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: buildCookieHeader(cookiesA),
        "X-CSRF-Token": cookiesA.get(CSRF_COOKIE_INSECURE) ?? "",
      },
      body: JSON.stringify({ displayName: "Only Alice" }),
    });

    const meB = await testApp.request("/api/v1/users/me", {
      headers: { Cookie: buildCookieHeader(cookiesB) },
    });
    expect(UserProfileEnvelopeSchema.parse(await meB.json()).data.displayName).toBe("Bob");
  });

  it("fails closed with 503 CONFIG_UNAVAILABLE when required env/deps are missing", async () => {
    const unconfiguredApp = createApp({
      config: {
        nodeEnv: "test",
        webOrigin: WEB_ORIGIN,
        mongodbUri: undefined,
        sessionSecret: undefined,
        googleClientId: undefined,
      },
    });

    const loginRes = await unconfiguredApp.request("/api/v1/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({ idToken: "some-token" }),
    });
    expect(loginRes.status).toBe(503);
    const loginText = await loginRes.text();
    expect(loginText).not.toContain("MONGODB_URI");
    expect(loginText).not.toContain("SESSION_SECRET");
    expect(loginText).not.toContain("GOOGLE_CLIENT_ID");
    expect(ErrorEnvelopeSchema.parse(JSON.parse(loginText)).error.code).toBe("CONFIG_UNAVAILABLE");

    const sessionRes = await unconfiguredApp.request("/api/v1/auth/session");
    expect(sessionRes.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await sessionRes.json()).error.code).toBe(
      "CONFIG_UNAVAILABLE",
    );

    const meRes = await unconfiguredApp.request("/api/v1/users/me");
    expect(meRes.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await meRes.json()).error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("reports /api/v1/health/ready for ok, unavailable, timeout, and unconfigured (prod vs non-prod)", async () => {
    // ok
    const okApp = makeTestApp({ pingDb: async () => "ok" }).testApp;
    const okRes = await okApp.request("/api/v1/health/ready");
    expect(okRes.status).toBe(200);
    expect(HealthEnvelopeSchema.parse(await okRes.json()).data.checks).toEqual({ database: "ok" });

    // unavailable
    const failApp = makeTestApp({ pingDb: async () => "unavailable" }).testApp;
    const failRes = await failApp.request("/api/v1/health/ready");
    expect(failRes.status).toBe(503);
    const failBody = HealthEnvelopeSchema.parse(await failRes.json());
    expect(failBody.data.status).toBe("degraded");
    expect(failBody.data.checks).toEqual({ database: "unavailable" });

    // throwing pingDb never leaks error details
    const errApp = makeTestApp({
      pingDb: async () => {
        throw new Error("mongodb+srv://super-secret-credentials@cluster");
      },
    }).testApp;
    const errRes = await errApp.request("/api/v1/health/ready");
    expect(errRes.status).toBe(503);
    const errText = await errRes.text();
    expect(errText).not.toContain("super-secret-credentials");
    expect(HealthEnvelopeSchema.parse(JSON.parse(errText)).data.checks).toEqual({
      database: "unavailable",
    });

    // timeout
    vi.useFakeTimers();
    try {
      const slowApp = makeTestApp({
        pingDb: () => new Promise<"ok">(() => {}),
      }).testApp;
      const slowPromise = slowApp.request("/api/v1/health/ready");
      await vi.advanceTimersByTimeAsync(5005);
      const slowRes = await slowPromise;
      expect(slowRes.status).toBe(503);
      expect(HealthEnvelopeSchema.parse(await slowRes.json()).data.checks).toEqual({
        database: "unavailable",
      });
    } finally {
      vi.useRealTimers();
    }

    // unconfigured in non-prod -> 200
    const nonProdApp = createApp({
      config: { nodeEnv: "test", mongodbUri: undefined },
    });
    const nonProdRes = await nonProdApp.request("/api/v1/health/ready");
    expect(nonProdRes.status).toBe(200);
    expect(HealthEnvelopeSchema.parse(await nonProdRes.json()).data.checks).toEqual({
      database: "unconfigured",
    });

    // unconfigured in preview -> 200
    const previewApp = createApp({
      config: { nodeEnv: "production", vercelEnv: "preview", mongodbUri: undefined },
    });
    const previewRes = await previewApp.request("/api/v1/health/ready");
    expect(previewRes.status).toBe(200);
    expect(HealthEnvelopeSchema.parse(await previewRes.json()).data.checks).toEqual({
      database: "unconfigured",
    });

    // unconfigured in strict prod -> 503
    const prodApp = createApp({
      config: { nodeEnv: "production", vercelEnv: "production", mongodbUri: undefined },
    });
    const prodRes = await prodApp.request("/api/v1/health/ready");
    expect(prodRes.status).toBe(503);
    const prodBody = HealthEnvelopeSchema.parse(await prodRes.json());
    expect(prodBody.data.status).toBe("degraded");
    expect(prodBody.data.checks).toEqual({ database: "unconfigured" });

    // shutting down -> 503 immediately without calling pingDb
    const pingSpy = vi.fn(async () => "ok" as const);
    const drainingApp = createApp({
      config: { nodeEnv: "test" },
      pingDb: pingSpy,
      isShuttingDown: () => true,
    });
    const drainingRes = await drainingApp.request("/api/v1/health/ready");
    expect(drainingRes.status).toBe(503);
    expect(HealthEnvelopeSchema.parse(await drainingRes.json()).data.checks).toEqual({
      database: "unavailable",
    });
    expect(pingSpy).not.toHaveBeenCalled();
  });
});
