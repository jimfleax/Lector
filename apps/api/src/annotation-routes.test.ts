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
  AnnotationListEnvelopeSchema,
  AuthenticatedSessionEnvelopeSchema,
  BookEnvelopeSchema,
  ErrorEnvelopeSchema,
  TombstoneDeleteEnvelopeSchema,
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

function encodeCursor(updatedAt: Date, publicId: string): string {
  return Buffer.from(`${updatedAt.toISOString()}|${publicId}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string): { updatedAtMs: number; publicId: string } | null {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const sep = raw.indexOf("|");
    if (sep <= 0) return null;
    const ms = Date.parse(raw.slice(0, sep));
    const id = raw.slice(sep + 1);
    if (!Number.isFinite(ms) || id.length === 0) return null;
    return { updatedAtMs: ms, publicId: id };
  } catch {
    return null;
  }
}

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
    async listByOwner(ownerId, options = {}) {
      const limit = options.limit ?? 20;
      let items = Array.from(annotationsByKey.values()).filter((a) => a.ownerId === ownerId);
      if (!options.includeDeleted) {
        items = items.filter((a) => a.deletedAt === null || a.deletedAt === undefined);
      }
      if (options.bookId !== undefined) {
        items = items.filter((a) => a.bookId === options.bookId);
      }
      if (options.type !== undefined) {
        items = items.filter((a) => a.type === options.type);
      }
      if (options.anchorState !== undefined) {
        items = items.filter((a) => a.anchorState === options.anchorState);
      }
      if (options.query !== undefined) {
        const q = options.query.toLowerCase();
        items = items.filter(
          (a) =>
            (a.selectedText?.toLowerCase().includes(q) ?? false) ||
            (a.note?.toLowerCase().includes(q) ?? false),
        );
      }
      items.sort((a, b) => {
        const dt = b.updatedAt.getTime() - a.updatedAt.getTime();
        if (dt !== 0) return dt;
        return b.publicId.localeCompare(a.publicId);
      });
      if (options.cursor !== undefined) {
        const decoded = decodeCursor(options.cursor);
        if (decoded !== null) {
          items = items.filter((a) => {
            const ms = a.updatedAt.getTime();
            return (
              ms < decoded.updatedAtMs ||
              (ms === decoded.updatedAtMs && a.publicId.localeCompare(decoded.publicId) < 0)
            );
          });
        }
      }
      const page = items.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: page,
        nextCursor:
          items.length > limit && last ? encodeCursor(last.updatedAt, last.publicId) : null,
      };
    },
    async findByPublicId(ownerId, annotationId, options = {}) {
      const record = annotationsByKey.get(ownerKey(ownerId, annotationId));
      if (!record) return null;
      if (!options.includeDeleted && record.deletedAt instanceof Date) return null;
      return record;
    },
    async create(record) {
      const key = ownerKey(record.ownerId, record.publicId);
      if (annotationsByKey.has(key)) throw new ConflictError("Annotation already exists");
      annotationsByKey.set(key, record);
      return record;
    },
    async update(ownerId, annotationId, patch) {
      const key = ownerKey(ownerId, annotationId);
      const existing = annotationsByKey.get(key);
      if (!existing) return null;
      const next: AnnotationRecord = {
        ...existing,
        ...(patch.selectedText !== undefined ? { selectedText: patch.selectedText } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.location !== undefined ? { location: patch.location } : {}),
        ...(patch.color !== undefined ? { color: patch.color } : {}),
        ...(patch.anchorState !== undefined ? { anchorState: patch.anchorState } : {}),
        ...(patch.anchorConfidence !== undefined
          ? { anchorConfidence: patch.anchorConfidence }
          : {}),
        ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
        revision: patch.revision,
        updatedAt: patch.updatedAt,
      };
      annotationsByKey.set(key, next);
      return next;
    },
  };

  const vocabularyRepo: VocabularyEntryRepository = {
    async listByOwner() {
      return { items: Array.from(vocabByKey.values()), nextCursor: null };
    },
    async findByPublicId(ownerId, entryId) {
      return vocabByKey.get(ownerKey(ownerId, entryId)) ?? null;
    },
    async create(entry) {
      vocabByKey.set(ownerKey(entry.ownerId, entry.publicId), entry);
      return entry;
    },
    async update(ownerId, entryId, patch) {
      const existing = vocabByKey.get(ownerKey(ownerId, entryId));
      if (!existing) return null;
      const next: VocabularyEntryRecord = {
        ...existing,
        ...(patch.term !== undefined ? { term: patch.term } : {}),
        ...(patch.normalizedTerm !== undefined ? { normalizedTerm: patch.normalizedTerm } : {}),
        ...(patch.reviewStatus !== undefined ? { reviewStatus: patch.reviewStatus } : {}),
        ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
        revision: patch.revision,
        updatedAt: patch.updatedAt,
      };
      vocabByKey.set(ownerKey(ownerId, entryId), next);
      return next;
    },
  };

  const readingSessionRepo: ReadingSessionRepository = {
    async listByOwner(ownerId) {
      return Array.from(readingSessionsByKey.values()).filter((s) => s.ownerId === ownerId);
    },
    async listPageByOwner() {
      return { items: [], nextCursor: null };
    },
    async findByPublicId(ownerId, sessionId) {
      return readingSessionsByKey.get(ownerKey(ownerId, sessionId)) ?? null;
    },
    async create(session) {
      readingSessionsByKey.set(ownerKey(session.ownerId, session.publicId), session);
      return session;
    },
    async update(ownerId, sessionId, patch) {
      const existing = readingSessionsByKey.get(ownerKey(ownerId, sessionId));
      if (!existing) return null;
      const next = { ...existing, ...patch };
      readingSessionsByKey.set(ownerKey(ownerId, sessionId), next);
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
    annotationsByKey,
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

function makeTestApp(nowFn?: () => Date, omitPhase3Repos = false) {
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
    clock: { now: nowFn ?? (() => new Date("2026-12-27T10:00:00.000Z")) },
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

async function createBook(
  testApp: ReturnType<typeof makeTestApp>["testApp"],
  user: Awaited<ReturnType<typeof login>>,
  title: string,
) {
  const res = await testApp.request("/api/v1/books", {
    method: "POST",
    headers: user.headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ title, format: "epub" }),
  });
  return BookEnvelopeSchema.parse(await res.json()).data;
}

const epubLocation = {
  kind: "epub" as const,
  cfi: "epubcfi(/6/4!/4/2/1:0)",
};

describe("annotation routes (T3-07)", () => {
  it("rejects unauthenticated requests with 401 UNAUTHENTICATED", async () => {
    const { testApp } = makeTestApp();
    const id = randomUUID();
    const endpoints: Array<[string, string]> = [
      ["GET", "/api/v1/annotations"],
      ["GET", `/api/v1/books/${id}/annotations`],
      ["POST", "/api/v1/annotations"],
      ["PATCH", `/api/v1/annotations/${id}`],
      ["DELETE", `/api/v1/annotations/${id}`],
    ];

    for (const [method, path] of endpoints) {
      const res = await testApp.request(path, {
        method,
        ...(method === "POST" || method === "PATCH"
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }
          : {}),
      });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("rejects missing/mismatched CSRF on mutating verbs with 403 CSRF_REJECTED", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const id = randomUUID();
    const mutations: Array<[string, string, unknown?]> = [
      ["POST", "/api/v1/annotations", { bookId: id, type: "bookmark", location: epubLocation }],
      ["PATCH", `/api/v1/annotations/${id}`, { note: "Updated" }],
      ["DELETE", `/api/v1/annotations/${id}`],
    ];

    for (const [method, path, body] of mutations) {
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

  it("returns 503 CONFIG_UNAVAILABLE when MONGODB_URI is unset and annotation repos are not injected", async () => {
    const { testApp } = makeTestApp(undefined, true);
    const alice = await login(testApp, "valid-user-a");
    const res = await testApp.request("/api/v1/annotations", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(res.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("supports CRUD, cross-book filtering, cursor pagination, tombstone soft-delete, and includeDeleted", async () => {
    let now = new Date("2026-12-27T10:00:00.000Z");
    const { testApp } = makeTestApp(() => now);
    const alice = await login(testApp, "valid-user-a");
    const book1 = await createBook(testApp, alice, "Dune");
    const book2 = await createBook(testApp, alice, "Hyperion");

    const create1 = await testApp.request("/api/v1/annotations", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: book1.publicId,
        type: "highlight",
        selectedText: "Fear is the mind-killer",
        note: "Litany",
        color: "yellow",
        location: epubLocation,
      }),
    });
    expect(create1.status).toBe(201);
    const raw1 = await create1.text();
    expect(raw1).not.toContain("ownerId");
    const a1 = AnnotationEnvelopeSchema.parse(JSON.parse(raw1)).data;
    expect(a1.revision).toBe(1);
    expect(a1.deletedAt).toBeNull();

    now = new Date("2026-12-27T10:01:00.000Z");
    const create2 = await testApp.request("/api/v1/annotations", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: book2.publicId,
        type: "note",
        note: "Shrike passage",
        anchorState: "unresolved",
        location: epubLocation,
      }),
    });
    expect(create2.status).toBe(201);
    const a2 = AnnotationEnvelopeSchema.parse(await create2.json()).data;

    // Cross-book list with limit=1 cursor pagination
    const page1Res = await testApp.request("/api/v1/annotations?limit=1", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(page1Res.status).toBe(200);
    const page1 = AnnotationListEnvelopeSchema.parse(await page1Res.json());
    expect(page1.data).toHaveLength(1);
    expect(page1.data[0]?.publicId).toBe(a2.publicId);
    expect(page1.meta.nextCursor).toBeTruthy();

    const page2Res = await testApp.request(
      `/api/v1/annotations?limit=1&cursor=${encodeURIComponent(page1.meta.nextCursor ?? "")}`,
      { headers: { Cookie: cookieHeader(alice.cookies) } },
    );
    const page2 = AnnotationListEnvelopeSchema.parse(await page2Res.json());
    expect(page2.data[0]?.publicId).toBe(a1.publicId);

    // Filter by bookId, type, anchorState, q
    const book1Res = await testApp.request(`/api/v1/books/${book1.publicId}/annotations`, {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(book1Res.status).toBe(200);
    expect(
      AnnotationListEnvelopeSchema.parse(await book1Res.json()).data.map((x) => x.publicId),
    ).toEqual([a1.publicId]);

    const filterRes = await testApp.request(
      `/api/v1/annotations?type=note&anchorState=unresolved&q=shrike`,
      { headers: { Cookie: cookieHeader(alice.cookies) } },
    );
    expect(
      AnnotationListEnvelopeSchema.parse(await filterRes.json()).data.map((x) => x.publicId),
    ).toEqual([a2.publicId]);

    // PATCH with valid baseRevision
    const patchRes = await testApp.request(`/api/v1/annotations/${a1.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ note: "Updated litany", baseRevision: 1 }),
    });
    expect(patchRes.status).toBe(200);
    const updated = AnnotationEnvelopeSchema.parse(await patchRes.json()).data;
    expect(updated.revision).toBe(2);
    expect(updated.note).toBe("Updated litany");

    // PATCH with stale baseRevision -> 409 CONFLICT
    const staleRes = await testApp.request(`/api/v1/annotations/${a1.publicId}`, {
      method: "PATCH",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ note: "Stale edit", baseRevision: 1 }),
    });
    expect(staleRes.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await staleRes.json()).error.code).toBe("CONFLICT");

    // Soft-delete tombstone
    const delRes = await testApp.request(`/api/v1/annotations/${a1.publicId}?baseRevision=2`, {
      method: "DELETE",
      headers: alice.headers(),
    });
    expect(delRes.status).toBe(200);
    const tombstone = TombstoneDeleteEnvelopeSchema.parse(await delRes.json()).data;
    expect(tombstone.deleted).toBe(true);
    expect(tombstone.publicId).toBe(a1.publicId);
    expect(tombstone.revision).toBe(3);

    // Hidden by default
    const activeList = AnnotationListEnvelopeSchema.parse(
      await (
        await testApp.request(`/api/v1/books/${book1.publicId}/annotations`, {
          headers: { Cookie: cookieHeader(alice.cookies) },
        })
      ).json(),
    );
    expect(activeList.data).toHaveLength(0);

    // Returned with includeDeleted=true
    const withDeleted = AnnotationListEnvelopeSchema.parse(
      await (
        await testApp.request(`/api/v1/books/${book1.publicId}/annotations?includeDeleted=true`, {
          headers: { Cookie: cookieHeader(alice.cookies) },
        })
      ).json(),
    );
    expect(withDeleted.data).toHaveLength(1);
    expect(withDeleted.data[0]?.deletedAt).toBeTruthy();
  });

  it("enforces cross-user isolation with 404 and rejects strict/spoofing payloads with 400", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const bob = await login(testApp, "valid-user-b");
    const aliceBook = await createBook(testApp, alice, "Alice Book");

    // Spoofing ownerId / _id rejected
    for (const extra of [{ ownerId: randomUUID() }, { _id: "mongo-id" }]) {
      const spoofRes = await testApp.request("/api/v1/annotations", {
        method: "POST",
        headers: alice.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          bookId: aliceBook.publicId,
          type: "bookmark",
          location: epubLocation,
          ...extra,
        }),
      });
      expect(spoofRes.status).toBe(400);
      expect(ErrorEnvelopeSchema.parse(await spoofRes.json()).error.code).toBe("VALIDATION_ERROR");
    }

    const createRes = await testApp.request("/api/v1/annotations", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        bookId: aliceBook.publicId,
        type: "bookmark",
        location: epubLocation,
      }),
    });
    const annotation = AnnotationEnvelopeSchema.parse(await createRes.json()).data;

    // Bob cannot access Alice's book annotations, create on Alice's book, patch, or delete
    const bobChecks: Array<[string, string, unknown?]> = [
      ["GET", `/api/v1/books/${aliceBook.publicId}/annotations`],
      [
        "POST",
        "/api/v1/annotations",
        { bookId: aliceBook.publicId, type: "bookmark", location: epubLocation },
      ],
      ["PATCH", `/api/v1/annotations/${annotation.publicId}`, { note: "Steal" }],
      ["DELETE", `/api/v1/annotations/${annotation.publicId}`],
    ];

    for (const [method, path, body] of bobChecks) {
      const res = await testApp.request(path, {
        method,
        headers: bob.headers(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      expect(res.status, `Bob ${method} ${path}`).toBe(404);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("NOT_FOUND");
    }
  });
});
