import { randomUUID } from "node:crypto";
import {
  type AnnotationRepository,
  type BookRepository,
  ConflictError,
  type ExternalIdentityRepository,
  type GoogleIdTokenVerifier,
  type ReadingGoalRepository,
  type ReadingSessionRepository,
  type SessionRepository,
  type SessionTokenService,
  type UserRepository,
  type UserUpdatePatch,
  type VocabularyEntryRepository,
} from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  BookEnvelopeSchema,
  ErrorEnvelopeSchema,
  ReadingActivityEnvelopeSchema,
  ReadingGoalEnvelopeSchema,
  ReadingSessionEnvelopeSchema,
} from "@lector/contracts";
import type {
  AnnotationRecord,
  BookRecord,
  ExternalIdentityRecord,
  ReadingGoalRecord,
  ReadingSessionRecord,
  SessionRecord,
  UserRecord,
  VocabularyEntryRecord,
} from "@lector/domain";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import {
  CSRF_COOKIE_INSECURE,
  InvalidIdTokenError,
  generateOpaqueToken,
  hashSessionToken,
} from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const SESSION_SECRET = "test-session-secret-with-at-least-32-chars!";

function createInMemoryStores() {
  const usersById = new Map<string, UserRecord>();
  const identitiesByKey = new Map<string, ExternalIdentityRecord>();
  const sessionsById = new Map<string, SessionRecord>();
  const booksByKey = new Map<string, BookRecord>();
  const annotationsByKey = new Map<string, AnnotationRecord>();
  const vocabByKey = new Map<string, VocabularyEntryRecord>();
  const readingSessionsByKey = new Map<string, ReadingSessionRecord>();
  const goalsByOwner = new Map<string, ReadingGoalRecord>();

  const ownerKey = (ownerId: string, id: string) => `${ownerId}:${id}`;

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
      if (!existing) return null;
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
      if (!existing) return null;
      const next: ExternalIdentityRecord = { ...existing, ...patch };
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
        if (session.tokenHash === tokenHash) return session;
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
      if (!session || session.userId !== ownerId || session.revokedAt !== undefined) return false;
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

  const bookRepo: BookRepository = {
    async listByOwner(ownerId) {
      return {
        items: Array.from(booksByKey.values()).filter((b) => b.ownerId === ownerId),
        nextCursor: null,
      };
    },
    async findByPublicId(ownerId, bookId) {
      return booksByKey.get(ownerKey(ownerId, bookId)) ?? null;
    },
    async create(book) {
      booksByKey.set(ownerKey(book.ownerId, book.publicId), book);
      return book;
    },
    async update(ownerId, bookId, patch) {
      const existing = booksByKey.get(ownerKey(ownerId, bookId));
      if (!existing) return null;
      const next: BookRecord = {
        ...existing,
        title: patch.title ?? existing.title,
        authors: patch.authors ?? existing.authors,
        status: patch.status ?? existing.status,
        updatedAt: patch.updatedAt,
      };
      booksByKey.set(ownerKey(ownerId, bookId), next);
      return next;
    },
    async delete(ownerId, bookId) {
      return booksByKey.delete(ownerKey(ownerId, bookId));
    },
  };

  const annotationRepo: AnnotationRepository = {
    async listByOwner() {
      return { items: [], nextCursor: null };
    },
    async findByPublicId() {
      return null;
    },
    async create(record) {
      annotationsByKey.set(ownerKey(record.ownerId, record.publicId), record);
      return record;
    },
    async update() {
      return null;
    },
  };

  const vocabularyRepo: VocabularyEntryRepository = {
    async listByOwner() {
      return { items: [], nextCursor: null };
    },
    async findByPublicId() {
      return null;
    },
    async create(entry) {
      vocabByKey.set(ownerKey(entry.ownerId, entry.publicId), entry);
      return entry;
    },
    async update() {
      return null;
    },
  };

  const readingSessionRepo: ReadingSessionRepository = {
    async listByOwner(ownerId, options = {}) {
      let items = Array.from(readingSessionsByKey.values()).filter((s) => s.ownerId === ownerId);
      if (options.bookId !== undefined) {
        items = items.filter((s) => s.bookId === options.bookId);
      }
      const { from, to } = options;
      if (from !== undefined) {
        items = items.filter((s) => s.startedAt.getTime() >= from.getTime());
      }
      if (to !== undefined) {
        items = items.filter((s) => s.startedAt.getTime() <= to.getTime());
      }
      items.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
      return items;
    },
    async listPageByOwner(ownerId, options = {}) {
      const limit = options.limit ?? 20;
      const all = await this.listByOwner(ownerId, options);
      return { items: all.slice(0, limit), nextCursor: null };
    },
    async findByPublicId(ownerId, sessionId) {
      return readingSessionsByKey.get(ownerKey(ownerId, sessionId)) ?? null;
    },
    async create(session) {
      const key = ownerKey(session.ownerId, session.publicId);
      if (readingSessionsByKey.has(key)) throw new ConflictError("Reading session already exists");
      readingSessionsByKey.set(key, session);
      return session;
    },
    async update(ownerId, sessionId, patch) {
      const key = ownerKey(ownerId, sessionId);
      const existing = readingSessionsByKey.get(key);
      if (!existing) return null;
      const next: ReadingSessionRecord = { ...existing, ...patch };
      readingSessionsByKey.set(key, next);
      return next;
    },
  };

  const readingGoalRepo: ReadingGoalRepository = {
    async findByOwner(ownerId) {
      return goalsByOwner.get(ownerId) ?? null;
    },
    async upsert(record) {
      goalsByOwner.set(record.ownerId, record);
      return record;
    },
  };

  const bookPreferencesRepo = {
    async findByBook() {
      return null;
    },
    async upsert() {
      throw new Error("unused");
    },
    async deleteByBook() {
      return false;
    },
  };
  const collectionRepo = {
    async listByOwner() {
      return { items: [], nextCursor: null };
    },
    async findByPublicId() {
      return null;
    },
    async create() {
      throw new Error("unused");
    },
    async update() {
      return null;
    },
    async delete() {
      return false;
    },
  };
  const collectionMembershipRepo = {
    async add() {
      throw new Error("unused");
    },
    async remove() {
      return false;
    },
    async deleteByCollection() {
      return 0;
    },
    async deleteByBook() {
      return 0;
    },
    async listBookIdsByCollection() {
      return [];
    },
  };
  const readingProgressRepo = {
    async findByBook() {
      return null;
    },
    async upsert() {
      throw new Error("unused");
    },
    async deleteByBook() {
      return false;
    },
  };

  return {
    userRepo,
    identityRepo,
    sessionRepo,
    bookRepo,
    bookPreferencesRepo,
    collectionRepo,
    collectionMembershipRepo,
    readingProgressRepo,
    annotationRepo,
    vocabularyRepo,
    readingSessionRepo,
    readingGoalRepo,
  };
}

function createFakeVerifier(): GoogleIdTokenVerifier {
  return {
    async verify(idToken) {
      if (idToken === "valid-user-a") {
        return { subject: "google-sub-a", email: "alice@example.com", emailVerified: true };
      }
      if (idToken === "valid-user-b") {
        return { subject: "google-sub-b", email: "bob@example.com", emailVerified: true };
      }
      throw new InvalidIdTokenError("VERIFICATION_FAILED", "Invalid token");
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
  for (const header of res.headers.getSetCookie()) {
    const firstPart = header.split(";")[0] ?? "";
    const eqIndex = firstPart.indexOf("=");
    if (eqIndex > 0) {
      cookies.set(
        firstPart.slice(0, eqIndex).trim(),
        decodeURIComponent(firstPart.slice(eqIndex + 1).trim()),
      );
    }
  }
  return cookies;
}

function cookieHeader(cookies: Map<string, string>): string {
  return Array.from(cookies.entries())
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
}

function makeTestApp(omitPhase3Repos = false) {
  const stores = createInMemoryStores();
  const noopLogger = { info: () => {}, warn: () => {}, error: () => {} };
  const testApp = createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      apiBaseUrl: "http://localhost:3001",
      mongodbUri: undefined,
    },
    verifier: createFakeVerifier(),
    userRepo: stores.userRepo,
    identityRepo: stores.identityRepo,
    sessionRepo: stores.sessionRepo,
    bookRepo: stores.bookRepo,
    bookPreferencesRepo: stores.bookPreferencesRepo,
    collectionRepo: stores.collectionRepo,
    collectionMembershipRepo: stores.collectionMembershipRepo,
    readingProgressRepo: stores.readingProgressRepo,
    ...(omitPhase3Repos
      ? {}
      : {
          annotationRepo: stores.annotationRepo,
          vocabularyRepo: stores.vocabularyRepo,
          readingSessionRepo: stores.readingSessionRepo,
          readingGoalRepo: stores.readingGoalRepo,
        }),
    tokenService: createTestTokenService(),
    clock: { now: () => new Date("2026-12-27T12:00:00.000Z") },
    idGenerator: { generate: () => randomUUID() },
    logger: noopLogger,
  });
  return { testApp, stores };
}

async function login(testApp: ReturnType<typeof makeTestApp>["testApp"], token: string) {
  const res = await testApp.request("/api/v1/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
    body: JSON.stringify({ idToken: token }),
  });
  const body = AuthenticatedSessionEnvelopeSchema.parse(await res.json());
  const cookies = extractCookies(res);
  return {
    userId: body.data.user.id,
    cookies,
    headers(extra?: Record<string, string>) {
      return {
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader(cookies),
        "X-CSRF-Token": cookies.get(CSRF_COOKIE_INSECURE) ?? "",
        ...extra,
      };
    },
  };
}

describe("reading session, activity, and goal routes (T3-07)", () => {
  it("rejects unauthenticated requests with 401 and missing CSRF with 403", async () => {
    const { testApp } = makeTestApp();
    const id = randomUUID();

    for (const [method, path] of [
      ["POST", "/api/v1/reading-sessions"],
      ["PATCH", `/api/v1/reading-sessions/${id}`],
      ["GET", "/api/v1/reading-activity"],
      ["GET", "/api/v1/reading-goals"],
      ["PUT", "/api/v1/reading-goals"],
    ] as const) {
      const res = await testApp.request(path, {
        method,
        ...(method === "POST" || method === "PATCH" || method === "PUT"
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }
          : {}),
      });
      expect(res.status).toBe(401);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("UNAUTHENTICATED");
    }

    const alice = await login(testApp, "valid-user-a");
    for (const [method, path, body] of [
      ["POST", "/api/v1/reading-sessions", { bookId: id, source: "web" }],
      ["PATCH", `/api/v1/reading-sessions/${id}`, { activeEventCount: 1 }],
      ["PUT", "/api/v1/reading-goals", { dailyTargetMinutes: 30 }],
    ] as const) {
      const res = await testApp.request(path, {
        method,
        headers: {
          Origin: WEB_ORIGIN,
          Cookie: cookieHeader(alice.cookies),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(403);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CSRF_REJECTED");
    }
  });

  it("returns 503 CONFIG_UNAVAILABLE when MONGODB_URI is unset and activity repos are not injected", async () => {
    const { testApp } = makeTestApp(true);
    const alice = await login(testApp, "valid-user-a");
    const res = await testApp.request("/api/v1/reading-activity", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(res.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("clamps idle-gap duration in sessions and activity stats, and manages reading goals", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");

    const bookRes = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title: "Snow Crash", format: "epub" }),
    });
    const book = BookEnvelopeSchema.parse(await bookRes.json()).data;

    // Default goals strip ownerId and schemaVersion
    const defaultGoalsRes = await testApp.request("/api/v1/reading-goals", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(defaultGoalsRes.status).toBe(200);
    const rawDefaultGoals = await defaultGoalsRes.text();
    expect(rawDefaultGoals).not.toContain("ownerId");
    expect(rawDefaultGoals).not.toContain("schemaVersion");
    expect(ReadingGoalEnvelopeSchema.parse(JSON.parse(rawDefaultGoals)).data.revision).toBe(0);

    // Upsert goals
    const putGoalsRes = await testApp.request("/api/v1/reading-goals", {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        dailyTargetMinutes: 5,
        weeklyTargetMinutes: 30,
        timezone: "UTC",
      }),
    });
    expect(putGoalsRes.status).toBe(200);
    const savedGoals = ReadingGoalEnvelopeSchema.parse(await putGoalsRes.json()).data;
    expect(savedGoals.revision).toBe(1);
    expect(savedGoals.dailyTargetMinutes).toBe(5);

    // Idle session with 0 active events -> durationMs MUST clamp to 0
    const idleRes = await testApp.request("/api/v1/reading-sessions", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: book.publicId,
        source: "web",
        startedAt: "2026-12-27T10:00:00.000Z",
        endedAt: "2026-12-27T11:00:00.000Z",
        durationMs: 3_600_000,
        activeEventCount: 0,
        idleCapSeconds: 60,
      }),
    });
    expect(idleRes.status).toBe(201);
    const idleSession = ReadingSessionEnvelopeSchema.parse(await idleRes.json()).data;
    expect(idleSession.durationMs).toBe(0);

    // Active session claiming 1 hour with 2 events & 60s cap -> clamped to 120_000 ms (2 min)
    const activeRes = await testApp.request("/api/v1/reading-sessions", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: book.publicId,
        source: "web",
        startedAt: "2026-12-27T10:00:00.000Z",
        durationMs: 3_600_000,
        activeEventCount: 2,
        idleCapSeconds: 60,
        startProgress: 0.1,
      }),
    });
    expect(activeRes.status).toBe(201);
    const rawSession = await activeRes.text();
    expect(rawSession).not.toContain("ownerId");
    const activeSession = ReadingSessionEnvelopeSchema.parse(JSON.parse(rawSession)).data;
    expect(activeSession.durationMs).toBe(120_000);

    // PATCH session to 5 events & 60s cap -> clamped to 300_000 ms (5 min)
    const patchRes = await testApp.request(`/api/v1/reading-sessions/${activeSession.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        endedAt: "2026-12-27T11:00:00.000Z",
        durationMs: 3_600_000,
        activeEventCount: 5,
        idleCapSeconds: 60,
        endProgress: 0.35,
        pagesRead: 12,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = ReadingSessionEnvelopeSchema.parse(await patchRes.json()).data;
    expect(patched.durationMs).toBe(300_000);

    // GET /api/v1/reading-activity aggregates strictly clamped active session (ignores 0-event idle)
    const activityRes = await testApp.request(
      `/api/v1/reading-activity?from=2026-12-26&to=2026-12-27&bookId=${book.publicId}`,
      { headers: { Cookie: cookieHeader(alice.cookies) } },
    );
    expect(activityRes.status).toBe(200);
    const activity = ReadingActivityEnvelopeSchema.parse(await activityRes.json()).data;
    expect(activity.summary.totalDurationMs).toBe(300_000);
    expect(activity.summary.totalSessions).toBe(1);
    expect(activity.summary.totalPagesRead).toBe(12);
    expect(activity.summary.totalProgressDelta).toBeCloseTo(0.25, 6);
    expect(activity.summary.goalProgress.dailyMinutes?.met).toBe(true);
    expect(activity.summary.goalProgress.dailyMinutes?.actual).toBe(5);
  });

  it("enforces cross-user isolation (404) and rejects strict/spoofing payloads (400)", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const bob = await login(testApp, "valid-user-b");

    const bookRes = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title: "Alice Book", format: "epub" }),
    });
    const aliceBook = BookEnvelopeSchema.parse(await bookRes.json()).data;

    // Spoofing ownerId rejected
    const spoofRes = await testApp.request("/api/v1/reading-sessions", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: aliceBook.publicId,
        source: "web",
        ownerId: randomUUID(),
      }),
    });
    expect(spoofRes.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await spoofRes.json()).error.code).toBe("VALIDATION_ERROR");

    const session = ReadingSessionEnvelopeSchema.parse(
      await (
        await testApp.request("/api/v1/reading-sessions", {
          method: "POST",
          headers: alice.headers({ "Content-Type": "application/json" }),
          body: JSON.stringify({ bookId: aliceBook.publicId, source: "web" }),
        })
      ).json(),
    ).data;

    // Bob cannot patch Alice's session or query activity for Alice's book
    const bobPatch = await testApp.request(`/api/v1/reading-sessions/${session.publicId}`, {
      method: "PATCH",
      headers: bob.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ activeEventCount: 3 }),
    });
    expect(bobPatch.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(await bobPatch.json()).error.code).toBe("NOT_FOUND");

    const bobActivity = await testApp.request(
      `/api/v1/reading-activity?bookId=${aliceBook.publicId}`,
      { headers: { Cookie: cookieHeader(bob.cookies) } },
    );
    expect(bobActivity.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(await bobActivity.json()).error.code).toBe("NOT_FOUND");
  });

  it("clears explicitly null reading goal targets while preserving omitted ones", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");

    const createRes = await testApp.request("/api/v1/reading-goals", {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        dailyTargetMinutes: 30,
        weeklyTargetMinutes: 180,
        dailyTargetPages: 25,
        weeklyTargetPages: 150,
        timezone: "UTC",
      }),
    });
    expect(createRes.status).toBe(200);
    const created = ReadingGoalEnvelopeSchema.parse(await createRes.json()).data;
    expect(created.revision).toBe(1);

    const clearRes = await testApp.request("/api/v1/reading-goals", {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        dailyTargetMinutes: null,
        weeklyTargetPages: null,
      }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = ReadingGoalEnvelopeSchema.parse(await clearRes.json()).data;
    expect(cleared.revision).toBe(2);
    expect(cleared.dailyTargetMinutes).toBeUndefined();
    expect(cleared.weeklyTargetPages).toBeUndefined();
    expect(cleared.weeklyTargetMinutes).toBe(180);
    expect(cleared.dailyTargetPages).toBe(25);
    expect(cleared.timezone).toBe("UTC");

    const getRes = await testApp.request("/api/v1/reading-goals", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(getRes.status).toBe(200);
    const fetched = ReadingGoalEnvelopeSchema.parse(await getRes.json()).data;
    expect(fetched.dailyTargetMinutes).toBeUndefined();
    expect(fetched.weeklyTargetPages).toBeUndefined();
    expect(fetched.weeklyTargetMinutes).toBe(180);
    expect(fetched.dailyTargetPages).toBe(25);
    expect(fetched.timezone).toBe("UTC");
  });
});
