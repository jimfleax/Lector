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
  AnnotationEnvelopeSchema,
  AuthenticatedSessionEnvelopeSchema,
  BookEnvelopeSchema,
  ErrorEnvelopeSchema,
  TombstoneDeleteEnvelopeSchema,
  VocabularyEnvelopeSchema,
  VocabularyListEnvelopeSchema,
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
    async listByOwner(ownerId) {
      return {
        items: Array.from(annotationsByKey.values()).filter((a) => a.ownerId === ownerId),
        nextCursor: null,
      };
    },
    async findByPublicId(ownerId, annotationId, options = {}) {
      const record = annotationsByKey.get(ownerKey(ownerId, annotationId));
      if (!record) return null;
      if (!options.includeDeleted && record.deletedAt instanceof Date) return null;
      return record;
    },
    async create(record) {
      annotationsByKey.set(ownerKey(record.ownerId, record.publicId), record);
      return record;
    },
    async update(ownerId, annotationId, patch) {
      const existing = annotationsByKey.get(ownerKey(ownerId, annotationId));
      if (!existing) return null;
      const next: AnnotationRecord = {
        ...existing,
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
        revision: patch.revision,
        updatedAt: patch.updatedAt,
      };
      annotationsByKey.set(ownerKey(ownerId, annotationId), next);
      return next;
    },
  };

  const vocabularyRepo: VocabularyEntryRepository = {
    async listByOwner(ownerId, options = {}) {
      const limit = options.limit ?? 20;
      let items = Array.from(vocabByKey.values()).filter((v) => v.ownerId === ownerId);
      if (!options.includeDeleted) {
        items = items.filter((v) => v.deletedAt === null || v.deletedAt === undefined);
      }
      if (options.bookId !== undefined) {
        items = items.filter((v) => v.bookId === options.bookId);
      }
      if (options.reviewStatus !== undefined) {
        items = items.filter((v) => v.reviewStatus === options.reviewStatus);
      }
      if (options.query !== undefined) {
        const q = options.query.toLowerCase();
        items = items.filter(
          (v) =>
            v.normalizedTerm.includes(q) ||
            (v.context?.toLowerCase().includes(q) ?? false) ||
            (v.note?.toLowerCase().includes(q) ?? false),
        );
      }
      return { items: items.slice(0, limit), nextCursor: null };
    },
    async findByPublicId(ownerId, entryId, options = {}) {
      const record = vocabByKey.get(ownerKey(ownerId, entryId));
      if (!record) return null;
      if (!options.includeDeleted && record.deletedAt instanceof Date) return null;
      return record;
    },
    async create(entry) {
      const key = ownerKey(entry.ownerId, entry.publicId);
      if (vocabByKey.has(key)) throw new ConflictError("Vocabulary entry already exists");
      vocabByKey.set(key, entry);
      return entry;
    },
    async update(ownerId, entryId, patch) {
      const key = ownerKey(ownerId, entryId);
      const existing = vocabByKey.get(key);
      if (!existing) return null;
      const base: VocabularyEntryRecord = {
        ...existing,
        ...(patch.bookId !== undefined ? { bookId: patch.bookId } : {}),
        ...(patch.term !== undefined ? { term: patch.term } : {}),
        ...(patch.normalizedTerm !== undefined ? { normalizedTerm: patch.normalizedTerm } : {}),
        ...(patch.language !== undefined ? { language: patch.language } : {}),
        ...(patch.context !== undefined ? { context: patch.context } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.sourceAnnotationId !== undefined
          ? { sourceAnnotationId: patch.sourceAnnotationId }
          : {}),
        ...(patch.reviewStatus !== undefined ? { reviewStatus: patch.reviewStatus } : {}),
        ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
        revision: patch.revision,
        updatedAt: patch.updatedAt,
      };
      const next: VocabularyEntryRecord =
        patch.aiDefinition === null
          ? (({ aiDefinition: _removed, ...rest }) => rest)(base)
          : patch.aiDefinition !== undefined
            ? { ...base, aiDefinition: patch.aiDefinition }
            : base;
      vocabByKey.set(key, next);
      return next;
    },
  };

  const readingSessionRepo: ReadingSessionRepository = {
    async listByOwner() {
      return Array.from(readingSessionsByKey.values());
    },
    async listPageByOwner() {
      return { items: [], nextCursor: null };
    },
    async findByPublicId() {
      return null;
    },
    async create(session) {
      readingSessionsByKey.set(ownerKey(session.ownerId, session.publicId), session);
      return session;
    },
    async update() {
      return null;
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
    clock: { now: () => new Date("2026-12-27T10:00:00.000Z") },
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

describe("vocabulary routes (T3-07)", () => {
  it("rejects unauthenticated requests with 401 and missing CSRF with 403", async () => {
    const { testApp } = makeTestApp();
    const id = randomUUID();

    for (const [method, path] of [
      ["GET", "/api/v1/vocabulary"],
      ["POST", "/api/v1/vocabulary"],
      ["PATCH", `/api/v1/vocabulary/${id}`],
      ["DELETE", `/api/v1/vocabulary/${id}`],
    ] as const) {
      const res = await testApp.request(path, {
        method,
        ...(method === "POST" || method === "PATCH"
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }
          : {}),
      });
      expect(res.status).toBe(401);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("UNAUTHENTICATED");
    }

    const alice = await login(testApp, "valid-user-a");
    for (const [method, path, body] of [
      ["POST", "/api/v1/vocabulary", { term: "ephemeral" }],
      ["PATCH", `/api/v1/vocabulary/${id}`, { reviewStatus: "saved" }],
      ["DELETE", `/api/v1/vocabulary/${id}`, undefined],
    ] as const) {
      const res = await testApp.request(path, {
        method,
        headers: {
          Origin: WEB_ORIGIN,
          Cookie: cookieHeader(alice.cookies),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      expect(res.status).toBe(403);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CSRF_REJECTED");
    }
  });

  it("returns 503 CONFIG_UNAVAILABLE when MONGODB_URI is unset and vocabulary repo is not injected", async () => {
    const { testApp } = makeTestApp(true);
    const alice = await login(testApp, "valid-user-a");
    const res = await testApp.request("/api/v1/vocabulary", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(res.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("supports CRUD, book/annotation links, filtering, 409 stale baseRevision, tombstone soft-delete, and includeDeleted", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");

    const bookRes = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title: "Neuromancer", format: "epub" }),
    });
    const book = BookEnvelopeSchema.parse(await bookRes.json()).data;

    const annRes = await testApp.request("/api/v1/annotations", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: book.publicId,
        type: "highlight",
        selectedText: "cyberspace",
        location: { kind: "epub", cfi: "epubcfi(/6/2!/4/2:0)" },
      }),
    });
    const ann = AnnotationEnvelopeSchema.parse(await annRes.json()).data;

    const createRes = await testApp.request("/api/v1/vocabulary", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: book.publicId,
        sourceAnnotationId: ann.publicId,
        term: "Ephemeral",
        language: "en",
        context: "An ephemeral signal",
        note: "Lasting for a very short time",
      }),
    });
    expect(createRes.status).toBe(201);
    const raw = await createRes.text();
    expect(raw).not.toContain("ownerId");
    const entry = VocabularyEnvelopeSchema.parse(JSON.parse(raw)).data;
    expect(entry.normalizedTerm).toBe("ephemeral");
    expect(entry.reviewStatus).toBe("new");
    expect(entry.revision).toBe(1);

    // PATCH reviewStatus + optimistic concurrency
    const patchRes = await testApp.request(`/api/v1/vocabulary/${entry.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ reviewStatus: "learning", baseRevision: 1 }),
    });
    expect(patchRes.status).toBe(200);
    const updated = VocabularyEnvelopeSchema.parse(await patchRes.json()).data;
    expect(updated.revision).toBe(2);
    expect(updated.reviewStatus).toBe("learning");

    // Stale baseRevision -> 409 CONFLICT
    const staleRes = await testApp.request(`/api/v1/vocabulary/${entry.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ reviewStatus: "saved", baseRevision: 1 }),
    });
    expect(staleRes.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await staleRes.json()).error.code).toBe("CONFLICT");

    // Filter by bookId, reviewStatus, q
    const listRes = await testApp.request(
      `/api/v1/vocabulary?bookId=${book.publicId}&reviewStatus=learning&q=EPHEM`,
      { headers: { Cookie: cookieHeader(alice.cookies) } },
    );
    expect(VocabularyListEnvelopeSchema.parse(await listRes.json()).data).toHaveLength(1);

    // Soft-delete tombstone
    const delRes = await testApp.request(`/api/v1/vocabulary/${entry.publicId}`, {
      method: "DELETE",
      headers: alice.headers(),
    });
    expect(delRes.status).toBe(200);
    const tombstone = TombstoneDeleteEnvelopeSchema.parse(await delRes.json()).data;
    expect(tombstone.deleted).toBe(true);
    expect(tombstone.revision).toBe(3);

    const activeList = VocabularyListEnvelopeSchema.parse(
      await (
        await testApp.request("/api/v1/vocabulary", {
          headers: { Cookie: cookieHeader(alice.cookies) },
        })
      ).json(),
    );
    expect(activeList.data).toHaveLength(0);

    const deletedList = VocabularyListEnvelopeSchema.parse(
      await (
        await testApp.request("/api/v1/vocabulary?includeDeleted=true", {
          headers: { Cookie: cookieHeader(alice.cookies) },
        })
      ).json(),
    );
    expect(deletedList.data).toHaveLength(1);
    expect(deletedList.data[0]?.deletedAt).toBeTruthy();
  });

  it("creates, updates, and clears optional aiDefinition via POST and PATCH", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");

    const createRes = await testApp.request("/api/v1/vocabulary", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        term: "Ephemeral",
        aiDefinition: "  Lasting for a very short time.  ",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = VocabularyEnvelopeSchema.parse(await createRes.json()).data;
    expect(created.aiDefinition).toBe("Lasting for a very short time.");

    const updateRes = await testApp.request(`/api/v1/vocabulary/${created.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        aiDefinition: "  Short-lived.  ",
        baseRevision: 1,
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = VocabularyEnvelopeSchema.parse(await updateRes.json()).data;
    expect(updated.aiDefinition).toBe("Short-lived.");

    const clearRes = await testApp.request(`/api/v1/vocabulary/${created.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        aiDefinition: null,
        baseRevision: 2,
      }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = VocabularyEnvelopeSchema.parse(await clearRes.json()).data;
    expect(cleared.aiDefinition).toBeUndefined();
    expect("aiDefinition" in cleared).toBe(false);
  });

  it("enforces cross-user isolation (404) and rejects strict/spoofing payloads (400)", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const bob = await login(testApp, "valid-user-b");

    const spoofRes = await testApp.request("/api/v1/vocabulary", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ term: "spoof", ownerId: randomUUID() }),
    });
    expect(spoofRes.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await spoofRes.json()).error.code).toBe("VALIDATION_ERROR");

    const created = VocabularyEnvelopeSchema.parse(
      await (
        await testApp.request("/api/v1/vocabulary", {
          method: "POST",
          headers: alice.headers({ "Content-Type": "application/json" }),
          body: JSON.stringify({ term: "secret" }),
        })
      ).json(),
    ).data;

    for (const [method, path, body] of [
      ["PATCH", `/api/v1/vocabulary/${created.publicId}`, { note: "hijack" }],
      ["DELETE", `/api/v1/vocabulary/${created.publicId}`, undefined],
    ] as const) {
      const res = await testApp.request(path, {
        method,
        headers: bob.headers(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      expect(res.status).toBe(404);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("NOT_FOUND");
    }
  });
});
