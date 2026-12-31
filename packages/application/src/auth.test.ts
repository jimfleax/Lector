import type {
  ExternalIdentityProvider,
  ExternalIdentityRecord,
  PublicId,
  SessionRecord,
  UserRecord,
} from "@lector/domain";
import { describe, expect, it } from "vitest";
import {
  type Actor,
  type AuthzAction,
  authorize,
  type Clock,
  ConflictError,
  type ExternalIdentityMetadataPatch,
  type ExternalIdentityRepository,
  ForbiddenError,
  type GoogleIdTokenVerifier,
  getMyProfile,
  getSession,
  type IdGenerator,
  type LoggerPort,
  type LogMetadata,
  logout,
  NotFoundError,
  refreshSession,
  SESSION_TOUCH_INTERVAL_MS,
  SESSION_TTL_MS,
  type SessionRepository,
  type SessionTokenService,
  signInWithGoogle,
  UnauthorizedError,
  type UserRepository,
  type UserUpdatePatch,
  updateMyProfile,
  ValidationError,
  type VerifiedGoogleIdentity,
} from "./index.js";

class FakeClock implements Clock {
  private current: Date;

  constructor(initialIso = "2026-12-15T10:00:00.000Z") {
    this.current = new Date(initialIso);
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

class FakeIdGenerator implements IdGenerator {
  private counter = 0;

  generate(): PublicId {
    this.counter += 1;
    const suffix = this.counter.toString(16).padStart(12, "0");
    return `00000000-0000-4000-8000-${suffix}`;
  }
}

class FakeSessionTokenService implements SessionTokenService {
  private counter = 0;

  generateRawToken(): string {
    this.counter += 1;
    return `raw-token-${this.counter}`;
  }

  hashToken(rawToken: string): string {
    return `hash:${rawToken}`;
  }
}

class FakeLogger implements LoggerPort {
  readonly entries: Array<{ level: string; event: string; meta: LogMetadata | undefined }> = [];

  info(event: string, meta?: LogMetadata): void {
    this.entries.push({ level: "info", event, meta });
  }

  warn(event: string, meta?: LogMetadata): void {
    this.entries.push({ level: "warn", event, meta });
  }

  error(event: string, meta?: LogMetadata): void {
    this.entries.push({ level: "error", event, meta });
  }
}

class InMemoryUserRepository implements UserRepository {
  readonly items = new Map<PublicId, UserRecord>();

  async findByPublicId(ownerId: PublicId): Promise<UserRecord | null> {
    return this.items.get(ownerId) ?? null;
  }

  async create(user: UserRecord): Promise<UserRecord> {
    if (this.items.has(user.publicId)) {
      throw new ConflictError("User already exists");
    }
    this.items.set(user.publicId, user);
    return user;
  }

  async update(ownerId: PublicId, patch: UserUpdatePatch): Promise<UserRecord | null> {
    const existing = this.items.get(ownerId);
    if (!existing) return null;
    const nextPreferences =
      patch.preferences !== undefined
        ? {
            ...existing.preferences,
            ...patch.preferences,
            ...(patch.preferences.privacy !== undefined
              ? {
                  privacy: {
                    ...(existing.preferences.privacy ?? {}),
                    ...patch.preferences.privacy,
                  },
                }
              : {}),
          }
        : existing.preferences;
    const updated: UserRecord = {
      ...existing,
      displayName: patch.displayName !== undefined ? patch.displayName : existing.displayName,
      avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : existing.avatarUrl,
      interests: patch.interests !== undefined ? patch.interests : existing.interests,
      preferences: nextPreferences,
      updatedAt: patch.updatedAt,
    };
    this.items.set(ownerId, updated);
    return updated;
  }

  async delete(ownerId: PublicId): Promise<boolean> {
    return this.items.delete(ownerId);
  }
}

class InMemoryExternalIdentityRepository implements ExternalIdentityRepository {
  readonly items = new Map<string, ExternalIdentityRecord>();

  private key(provider: ExternalIdentityProvider, subject: string): string {
    return `${provider}:${subject}`;
  }

  async findByProviderSubject(
    provider: ExternalIdentityProvider,
    providerSubject: string,
  ): Promise<ExternalIdentityRecord | null> {
    return this.items.get(this.key(provider, providerSubject)) ?? null;
  }

  async create(identity: ExternalIdentityRecord): Promise<ExternalIdentityRecord> {
    const k = this.key(identity.provider, identity.providerSubject);
    if (this.items.has(k)) {
      throw new ConflictError("External identity already exists");
    }
    this.items.set(k, identity);
    return identity;
  }

  async updateMetadata(
    provider: ExternalIdentityProvider,
    providerSubject: string,
    patch: ExternalIdentityMetadataPatch,
  ): Promise<ExternalIdentityRecord | null> {
    const k = this.key(provider, providerSubject);
    const existing = this.items.get(k);
    if (!existing) return null;
    const updated: ExternalIdentityRecord = {
      ...existing,
      email: patch.email !== undefined ? patch.email : existing.email,
      emailVerified:
        patch.emailVerified !== undefined ? patch.emailVerified : existing.emailVerified,
      displayName: patch.displayName !== undefined ? patch.displayName : existing.displayName,
      avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : existing.avatarUrl,
      updatedAt: patch.updatedAt,
    };
    this.items.set(k, updated);
    return updated;
  }
}

class InMemorySessionRepository implements SessionRepository {
  readonly items = new Map<PublicId, SessionRecord>();

  async create(session: SessionRecord): Promise<SessionRecord> {
    for (const existing of this.items.values()) {
      if (existing.tokenHash === session.tokenHash) {
        throw new ConflictError("Duplicate token hash");
      }
    }
    this.items.set(session.publicId, session);
    return session;
  }

  async findByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    for (const session of this.items.values()) {
      if (session.tokenHash === tokenHash) return session;
    }
    return null;
  }

  async findByPublicId(ownerId: PublicId, sessionId: PublicId): Promise<SessionRecord | null> {
    const session = this.items.get(sessionId);
    if (!session || session.userId !== ownerId) return null;
    return session;
  }

  async touchLastUsed(ownerId: PublicId, sessionId: PublicId, lastUsedAt: Date): Promise<void> {
    const session = this.items.get(sessionId);
    if (!session || session.userId !== ownerId) return;
    this.items.set(sessionId, { ...session, lastUsedAt });
  }

  async revoke(ownerId: PublicId, sessionId: PublicId, revokedAt: Date): Promise<boolean> {
    const session = this.items.get(sessionId);
    if (!session || session.userId !== ownerId) return false;
    if (session.revokedAt !== undefined) return false;
    this.items.set(sessionId, { ...session, revokedAt });
    return true;
  }

  async revokeAllForUser(ownerId: PublicId, revokedAt: Date): Promise<number> {
    let count = 0;
    for (const [id, session] of this.items.entries()) {
      if (session.userId === ownerId && session.revokedAt === undefined) {
        this.items.set(id, { ...session, revokedAt });
        count += 1;
      }
    }
    return count;
  }
}

function createHarness(identities: Record<string, VerifiedGoogleIdentity> = {}) {
  const clock = new FakeClock();
  const idGenerator = new FakeIdGenerator();
  const sessionTokens = new FakeSessionTokenService();
  const logger = new FakeLogger();
  const users = new InMemoryUserRepository();
  const externalIdentities = new InMemoryExternalIdentityRepository();
  const sessions = new InMemorySessionRepository();

  const googleVerifier: GoogleIdTokenVerifier = {
    async verify(idToken: string): Promise<VerifiedGoogleIdentity> {
      const identity = identities[idToken];
      if (!identity) {
        throw new UnauthorizedError("Invalid Google ID token");
      }
      return identity;
    },
  };

  return {
    clock,
    idGenerator,
    sessionTokens,
    logger,
    users,
    externalIdentities,
    sessions,
    googleVerifier,
  };
}

describe("authorize", () => {
  const actorA: Actor = {
    userId: "user-a",
    sessionId: "sess-a",
    status: "active",
    platform: "web",
  };

  it("denies null or undefined actor with UnauthorizedError", () => {
    expect(() => authorize(null, "user:read_self", { ownerId: "user-a" })).toThrow(
      UnauthorizedError,
    );
    expect(() => authorize(undefined, "user:read_self", { ownerId: "user-a" })).toThrow(
      UnauthorizedError,
    );
  });

  it("denies non-active actors with ForbiddenError", () => {
    for (const status of ["deleting", "deleted", "suspended"] as const) {
      const actor: Actor = { ...actorA, status };
      expect(() => authorize(actor, "user:read_self", { ownerId: "user-a" })).toThrow(
        ForbiddenError,
      );
    }
  });

  it("denies unknown action by default with ForbiddenError", () => {
    expect(() =>
      authorize(actorA, "admin:delete_all" as AuthzAction, { ownerId: "user-a" }),
    ).toThrow(ForbiddenError);
  });

  it("denies missing resource or missing ownerId with ForbiddenError", () => {
    expect(() => authorize(actorA, "user:read_self")).toThrow(ForbiddenError);
    expect(() => authorize(actorA, "user:update_self", {})).toThrow(ForbiddenError);
  });

  it("denies cross-user read, update, and revoke with ForbiddenError", () => {
    expect(() => authorize(actorA, "user:read_self", { ownerId: "user-b" })).toThrow(
      ForbiddenError,
    );
    expect(() => authorize(actorA, "user:update_self", { ownerId: "user-b" })).toThrow(
      ForbiddenError,
    );
    expect(() => authorize(actorA, "session:revoke_self", { ownerId: "user-b" })).toThrow(
      ForbiddenError,
    );
  });

  it("allows owner-scoped self actions for active actor", () => {
    expect(() => authorize(actorA, "user:read_self", { ownerId: "user-a" })).not.toThrow();
    expect(() => authorize(actorA, "user:update_self", { ownerId: "user-a" })).not.toThrow();
    expect(() => authorize(actorA, "session:revoke_self", { ownerId: "user-a" })).not.toThrow();
  });
});

describe("signInWithGoogle", () => {
  it("creates a new user, external identity, and session for a new Google sub", async () => {
    const h = createHarness({
      "tok-new": {
        subject: "google-sub-1",
        email: "reader@example.com",
        emailVerified: true,
        displayName: "Reader One",
        avatarUrl: "https://example.com/a.png",
      },
    });

    const result = await signInWithGoogle(h, {
      idToken: "tok-new",
      platform: "web",
      deviceLabel: "Chrome Linux",
    });

    expect(result.user.status).toBe("active");
    expect(result.user.email).toBe("reader@example.com");
    expect(result.user.displayName).toBe("Reader One");
    expect(result.user.schemaVersion).toBe(1);
    expect(result.session.userId).toBe(result.user.publicId);
    expect(result.session.tokenHash).toBe(`hash:${result.rawToken}`);
    expect(result.session.deviceLabel).toBe("Chrome Linux");
    expect(result.session.expiresAt.getTime() - result.session.issuedAt.getTime()).toBe(
      SESSION_TTL_MS,
    );

    const logText = JSON.stringify(h.logger.entries);
    expect(logText).not.toContain("reader@example.com");
    expect(logText).not.toContain(result.rawToken);
    expect(logText).not.toContain(result.session.tokenHash);
  });

  it("reuses existing user for returning Google sub even when email changes", async () => {
    const h = createHarness({
      "tok-first": {
        subject: "google-sub-1",
        email: "old@example.com",
        emailVerified: true,
        displayName: "Reader One",
      },
      "tok-second": {
        subject: "google-sub-1",
        email: "new@example.com",
        emailVerified: true,
        displayName: "Reader One",
      },
    });

    const first = await signInWithGoogle(h, { idToken: "tok-first", platform: "web" });
    h.clock.advanceMs(60_000);
    const second = await signInWithGoogle(h, { idToken: "tok-second", platform: "web" });

    expect(second.user.publicId).toBe(first.user.publicId);
    expect(second.session.publicId).not.toBe(first.session.publicId);
    expect(h.users.items.size).toBe(1);
    const storedIdentity = await h.externalIdentities.findByProviderSubject(
      "google",
      "google-sub-1",
    );
    expect(storedIdentity?.email).toBe("new@example.com");
  });

  it("never merges accounts by email when providerSubject differs", async () => {
    const h = createHarness({
      "tok-sub-a": {
        subject: "google-sub-a",
        email: "shared@example.com",
        emailVerified: true,
      },
      "tok-sub-b": {
        subject: "google-sub-b",
        email: "shared@example.com",
        emailVerified: true,
      },
    });

    const first = await signInWithGoogle(h, { idToken: "tok-sub-a", platform: "web" });
    const second = await signInWithGoogle(h, { idToken: "tok-sub-b", platform: "web" });

    expect(second.user.publicId).not.toBe(first.user.publicId);
    expect(h.users.items.size).toBe(2);
    expect(h.externalIdentities.items.size).toBe(2);
  });

  it("does not store unverified email on new user", async () => {
    const h = createHarness({
      "tok-unverified": {
        subject: "google-sub-u",
        email: "unverified@example.com",
        emailVerified: false,
      },
    });

    const result = await signInWithGoogle(h, { idToken: "tok-unverified", platform: "web" });
    expect(result.user.email).toBeUndefined();
  });

  it("rejects blank idToken with ValidationError and invalid token with UnauthorizedError", async () => {
    const h = createHarness();
    await expect(signInWithGoogle(h, { idToken: "   ", platform: "web" })).rejects.toThrow(
      ValidationError,
    );
    await expect(signInWithGoogle(h, { idToken: "bad-token", platform: "web" })).rejects.toThrow(
      UnauthorizedError,
    );
  });

  it("rejects sign-in when existing user is not active", async () => {
    const h = createHarness({
      "tok-a": { subject: "google-sub-a", emailVerified: true },
    });
    const first = await signInWithGoogle(h, { idToken: "tok-a", platform: "web" });
    h.users.items.set(first.user.publicId, { ...first.user, status: "suspended" });

    await expect(signInWithGoogle(h, { idToken: "tok-a", platform: "web" })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it("deletes newly created user when externalIdentities.create throws a non-conflict error", async () => {
    const h = createHarness({
      "tok-err": { subject: "google-sub-err", email: "err@example.com", emailVerified: true },
    });
    const failingIdentities: ExternalIdentityRepository = {
      ...h.externalIdentities,
      async findByProviderSubject(provider, subject) {
        return h.externalIdentities.findByProviderSubject(provider, subject);
      },
      async create() {
        throw new Error("DB write failed");
      },
      async updateMetadata(provider, subject, patch) {
        return h.externalIdentities.updateMetadata(provider, subject, patch);
      },
    };

    await expect(
      signInWithGoogle({ ...h, externalIdentities: failingIdentities }, { idToken: "tok-err", platform: "web" }),
    ).rejects.toThrow("DB write failed");

    expect(h.users.items.size).toBe(0);
    expect(h.sessions.items.size).toBe(0);
  });

  it("cleans up losing user on concurrent first sign-in ConflictError race and returns raced user", async () => {
    const h = createHarness({
      "tok-race": { subject: "google-sub-race", email: "race@example.com", emailVerified: true },
    });
    const existing = await signInWithGoogle(h, { idToken: "tok-race", platform: "web" });
    expect(h.users.items.size).toBe(1);

    let firstFind = true;
    const racingIdentities: ExternalIdentityRepository = {
      async findByProviderSubject(provider, subject) {
        if (firstFind) {
          firstFind = false;
          return null;
        }
        return h.externalIdentities.findByProviderSubject(provider, subject);
      },
      async create() {
        throw new ConflictError("External identity already exists");
      },
      async updateMetadata(provider, subject, patch) {
        return h.externalIdentities.updateMetadata(provider, subject, patch);
      },
    };

    const raced = await signInWithGoogle(
      { ...h, externalIdentities: racingIdentities },
      { idToken: "tok-race", platform: "web" },
    );

    expect(raced.user.publicId).toBe(existing.user.publicId);
    expect(h.users.items.size).toBe(1);
  });
});

describe("getSession, refreshSession, and logout", () => {
  it("returns active session and throttles lastUsedAt updates", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const issuedAt = signedIn.session.lastUsedAt.getTime();

    h.clock.advanceMs(SESSION_TOUCH_INTERVAL_MS - 1_000);
    const activeEarly = await getSession(h, signedIn.rawToken);
    expect(activeEarly?.actor.userId).toBe(signedIn.user.publicId);
    expect(activeEarly?.session.lastUsedAt.getTime()).toBe(issuedAt);

    h.clock.advanceMs(2_000);
    const activeLater = await getSession(h, signedIn.rawToken);
    expect(activeLater?.session.lastUsedAt.getTime()).toBeGreaterThan(issuedAt);
  });

  it("returns null for missing, expired, or revoked session", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });

    expect(await getSession(h, "")).toBeNull();
    expect(await getSession(h, "unknown-token")).toBeNull();

    h.clock.advanceMs(SESSION_TTL_MS);
    expect(await getSession(h, signedIn.rawToken)).toBeNull();
  });

  it("rotates session on refresh and invalidates old token hash", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, {
      idToken: "tok-1",
      platform: "web",
      deviceLabel: "Firefox",
    });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    h.clock.advanceMs(60_000);
    const refreshed = await refreshSession(h, { actor });

    expect(refreshed.rawToken).not.toBe(signedIn.rawToken);
    expect(refreshed.session.publicId).not.toBe(signedIn.session.publicId);
    expect(refreshed.session.userId).toBe(signedIn.user.publicId);
    expect(refreshed.session.sessionVersion).toBe(2);
    expect(refreshed.session.deviceLabel).toBe("Firefox");
    expect(await getSession(h, signedIn.rawToken)).toBeNull();
    expect((await getSession(h, refreshed.rawToken))?.session.publicId).toBe(
      refreshed.session.publicId,
    );
  });

  it("creates rotated session before revoking old session and keeps old session valid if create fails", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    const failingSessions: SessionRepository = {
      findByTokenHash: (hash) => h.sessions.findByTokenHash(hash),
      findByPublicId: (o, s) => h.sessions.findByPublicId(o, s),
      touchLastUsed: (o, s, t) => h.sessions.touchLastUsed(o, s, t),
      revoke: (o, s, t) => h.sessions.revoke(o, s, t),
      revokeAllForUser: (o, t) => h.sessions.revokeAllForUser(o, t),
      async create() {
        throw new Error("create failed");
      },
    };

    await expect(
      refreshSession({ ...h, sessions: failingSessions }, { actor }),
    ).rejects.toThrow("create failed");

    // Old session remains active
    expect((await getSession(h, signedIn.rawToken))?.session.publicId).toBe(
      signedIn.session.publicId,
    );

    // Order check: create happens before revoke
    const order: string[] = [];
    const trackedSessions: SessionRepository = {
      findByTokenHash: (hash) => h.sessions.findByTokenHash(hash),
      findByPublicId: (o, s) => h.sessions.findByPublicId(o, s),
      touchLastUsed: (o, s, t) => h.sessions.touchLastUsed(o, s, t),
      revokeAllForUser: (o, t) => h.sessions.revokeAllForUser(o, t),
      async create(session) {
        order.push("create");
        return h.sessions.create(session);
      },
      async revoke(o, s, t) {
        order.push("revoke");
        return h.sessions.revoke(o, s, t);
      },
    };

    await refreshSession({ ...h, sessions: trackedSessions }, { actor });
    expect(order).toEqual(["create", "revoke"]);
  });

  it("ensures concurrent refreshSession loser revokes its minted token and throws UnauthorizedError", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    let createdCount = 0;
    let releaseBoth!: () => void;
    const bothCreated = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });

    const synchronizedSessions: SessionRepository = {
      findByTokenHash: (hash) => h.sessions.findByTokenHash(hash),
      findByPublicId: (o, s) => h.sessions.findByPublicId(o, s),
      touchLastUsed: (o, s, t) => h.sessions.touchLastUsed(o, s, t),
      revoke: (o, s, t) => h.sessions.revoke(o, s, t),
      revokeAllForUser: (o, t) => h.sessions.revokeAllForUser(o, t),
      async create(session) {
        const created = await h.sessions.create(session);
        createdCount += 1;
        if (createdCount === 2) {
          releaseBoth();
        }
        await bothCreated;
        return created;
      },
    };

    const results = await Promise.allSettled([
      refreshSession({ ...h, sessions: synchronizedSessions }, { actor }),
      refreshSession({ ...h, sessions: synchronizedSessions }, { actor }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(UnauthorizedError);

    const activeSessions = Array.from(h.sessions.items.values()).filter(
      (s) => s.revokedAt === undefined,
    );
    expect(activeSessions).toHaveLength(1);
  });

  it("revokes newly minted session if revoking old session throws", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    let revokeAttempts = 0;
    const flakeSessions: SessionRepository = {
      findByTokenHash: (hash) => h.sessions.findByTokenHash(hash),
      findByPublicId: (o, s) => h.sessions.findByPublicId(o, s),
      touchLastUsed: (o, s, t) => h.sessions.touchLastUsed(o, s, t),
      create: (s) => h.sessions.create(s),
      revokeAllForUser: (o, t) => h.sessions.revokeAllForUser(o, t),
      async revoke(o, s, t) {
        revokeAttempts += 1;
        if (revokeAttempts === 1) {
          throw new Error("revoke failed");
        }
        return h.sessions.revoke(o, s, t);
      },
    };

    await expect(
      refreshSession({ ...h, sessions: flakeSessions }, { actor }),
    ).rejects.toThrow("revoke failed");

    const activeSessions = Array.from(h.sessions.items.values()).filter(
      (s) => s.revokedAt === undefined,
    );
    expect(activeSessions.map((s) => s.publicId)).toEqual([signedIn.session.publicId]);
  });

  it("revokes session on logout so subsequent getSession returns null", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    const res = await logout(h, { actor });
    expect(res.revoked).toBe(true);
    expect(await getSession(h, signedIn.rawToken)).toBeNull();
  });
});

describe("getMyProfile and updateMyProfile", () => {
  it("returns owner profile and throws NotFoundError when user missing", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", email: "a@example.com", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    const profile = await getMyProfile(h, actor);
    expect(profile.publicId).toBe(signedIn.user.publicId);

    const ghostActor: Actor = { ...actor, userId: "ghost-user" };
    await expect(getMyProfile(h, ghostActor)).rejects.toThrow(NotFoundError);
  });

  it("updates preferences without altering email/id/status", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", email: "a@example.com", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    h.clock.advanceMs(5_000);
    const updated = await updateMyProfile(h, {
      actor,
      displayName: "New Name",
      interests: ["history", "sci-fi"],
      preferences: {
        theme: "dark",
        language: "en-IN",
        defaultReaderSettings: { fontSize: 18 },
        privacy: { analytics: false },
      },
    });

    expect(updated.publicId).toBe(signedIn.user.publicId);
    expect(updated.email).toBe("a@example.com");
    expect(updated.status).toBe("active");
    expect(updated.displayName).toBe("New Name");
    expect(updated.interests).toEqual(["history", "sci-fi"]);
    expect(updated.preferences.theme).toBe("dark");
    expect(updated.preferences.language).toBe("en-IN");
  });

  it("updates driveAutoUpload to false, true, and preserves prior value when omitted", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", email: "a@example.com", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    const disabled = await updateMyProfile(h, {
      actor,
      preferences: { driveAutoUpload: false },
    });
    expect(disabled.preferences.driveAutoUpload).toBe(false);

    const preservedFalse = await updateMyProfile(h, {
      actor,
      preferences: { theme: "dark" },
    });
    expect(preservedFalse.preferences.driveAutoUpload).toBe(false);
    expect(preservedFalse.preferences.theme).toBe("dark");

    const enabled = await updateMyProfile(h, {
      actor,
      preferences: { driveAutoUpload: true },
    });
    expect(enabled.preferences.driveAutoUpload).toBe(true);
    expect(enabled.preferences.theme).toBe("dark");

    const preservedTrue = await updateMyProfile(h, {
      actor,
      preferences: { language: "en-IN" },
    });
    expect(preservedTrue.preferences.driveAutoUpload).toBe(true);
    expect(preservedTrue.preferences.language).toBe("en-IN");
  });

  it("sends only modified preferences keys from updateMyProfile so concurrent privacy updates are not clobbered", async () => {
    const h = createHarness({
      "tok-1": { subject: "sub-1", email: "a@example.com", emailVerified: true },
    });
    const signedIn = await signInWithGoogle(h, { idToken: "tok-1", platform: "web" });
    const actor: Actor = {
      userId: signedIn.user.publicId,
      sessionId: signedIn.session.publicId,
      status: "active",
      platform: "web",
    };

    await updateMyProfile(h, {
      actor,
      preferences: { privacy: { personalizedHome: false } },
    });

    const patches: UserUpdatePatch[] = [];
    const spyingUsers: UserRepository = {
      findByPublicId: (id) => h.users.findByPublicId(id),
      create: (u) => h.users.create(u),
      async update(ownerId, patch) {
        patches.push(patch);
        // Simulate a concurrent privacy flag flip between read and write.
        const current = h.users.items.get(ownerId);
        if (current) {
          h.users.items.set(ownerId, {
            ...current,
            preferences: {
              ...current.preferences,
              privacy: {
                ...(current.preferences.privacy ?? {}),
                includeAiHistoryInExport: true,
              },
            },
          });
        }
        return h.users.update(ownerId, patch);
      },
    };

    const updated = await updateMyProfile(
      { ...h, users: spyingUsers },
      { actor, preferences: { theme: "dark" } },
    );

    expect(patches).toHaveLength(1);
    expect(patches[0]?.preferences).toEqual({ theme: "dark" });
    expect(updated.preferences.theme).toBe("dark");
    expect(updated.preferences.privacy).toEqual({
      personalizedHome: false,
      includeAiHistoryInExport: true,
    });
  });
});
