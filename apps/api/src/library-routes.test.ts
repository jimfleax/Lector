import { randomUUID } from "node:crypto";
import {
  type BookPreferencesRepository,
  type BookRepository,
  type CollectionMembershipRepository,
  type CollectionRepository,
  ConflictError,
  DuplicateBookError,
  type ExternalIdentityRepository,
  type GoogleIdTokenVerifier,
  type ReadingProgressRepository,
  type SessionRepository,
  type SessionTokenService,
  type UserRepository,
  type UserUpdatePatch,
} from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  BookEnvelopeSchema,
  BookListEnvelopeSchema,
  BookPreferencesEnvelopeSchema,
  CollectionEnvelopeSchema,
  CollectionMembershipEnvelopeSchema,
  ErrorEnvelopeSchema,
  ReadingProgressEnvelopeSchema,
} from "@lector/contracts";
import type {
  BookPreferencesRecord,
  BookRecord,
  CollectionMembershipRecord,
  CollectionRecord,
  ExternalIdentityRecord,
  ReadingProgressRecord,
  SessionRecord,
  UserRecord,
} from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { mapErrorToHttp } from "./mappers.js";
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
  const prefsByKey = new Map<string, BookPreferencesRecord>();
  const collectionsByKey = new Map<string, CollectionRecord>();
  const membershipsByKey = new Map<string, CollectionMembershipRecord>();
  const progressByKey = new Map<string, ReadingProgressRecord>();

  const ownerKey = (ownerId: string, id: string) => `${ownerId}:${id}`;
  const membershipKey = (ownerId: string, collectionId: string, bookId: string) =>
    `${ownerId}:${collectionId}:${bookId}`;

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
    async listByOwner(ownerId, options = {}) {
      const limit = options.limit ?? 20;
      let items = Array.from(booksByKey.values()).filter((b) => b.ownerId === ownerId);
      if (options.status !== undefined) {
        items = items.filter((b) => b.status === options.status);
      }
      if (options.format !== undefined) {
        items = items.filter((b) => b.format === options.format);
      }
      if (options.collectionId !== undefined) {
        const ids = new Set(
          Array.from(membershipsByKey.values())
            .filter((m) => m.ownerId === ownerId && m.collectionId === options.collectionId)
            .map((m) => m.bookId),
        );
        items = items.filter((b) => ids.has(b.publicId));
      }
      if (options.search !== undefined) {
        const q = options.search.toLowerCase();
        items = items.filter(
          (b) =>
            b.title.toLowerCase().includes(q) || b.authors.some((a) => a.toLowerCase().includes(q)),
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
          items = items.filter((b) => {
            const ms = b.updatedAt.getTime();
            return (
              ms < decoded.updatedAtMs ||
              (ms === decoded.updatedAtMs && b.publicId.localeCompare(decoded.publicId) < 0)
            );
          });
        }
      }
      const page = items.slice(0, limit);
      const hasMore = items.length > limit;
      const last = page[page.length - 1];
      return {
        items: page,
        nextCursor: hasMore && last ? encodeCursor(last.updatedAt, last.publicId) : null,
      };
    },
    async findByPublicId(ownerId, bookId) {
      return booksByKey.get(ownerKey(ownerId, bookId)) ?? null;
    },
    async create(book) {
      const key = ownerKey(book.ownerId, book.publicId);
      if (booksByKey.has(key)) {
        throw new ConflictError("Book already exists");
      }
      booksByKey.set(key, book);
      return book;
    },
    async update(ownerId, bookId, patch) {
      const key = ownerKey(ownerId, bookId);
      const existing = booksByKey.get(key);
      if (!existing) return null;
      const next: BookRecord = {
        ...existing,
        title: patch.title ?? existing.title,
        authors: patch.authors ?? existing.authors,
        description: patch.description ?? existing.description,
        language: patch.language ?? existing.language,
        cover: patch.cover ?? existing.cover,
        status: patch.status ?? existing.status,
        updatedAt: patch.updatedAt,
      };
      booksByKey.set(key, next);
      return next;
    },
    async delete(ownerId, bookId) {
      return booksByKey.delete(ownerKey(ownerId, bookId));
    },
  };

  const bookPreferencesRepo: BookPreferencesRepository = {
    async findByBook(ownerId, bookId) {
      return prefsByKey.get(ownerKey(ownerId, bookId)) ?? null;
    },
    async upsert(ownerId, bookId, patch) {
      const key = ownerKey(ownerId, bookId);
      const existing = prefsByKey.get(key);
      const next: BookPreferencesRecord = {
        ownerId,
        bookId,
        format: patch.format,
        epubLayout: patch.epubLayout ?? existing?.epubLayout,
        fontFamily: patch.fontFamily ?? existing?.fontFamily,
        fontSize: patch.fontSize ?? existing?.fontSize,
        lineHeight: patch.lineHeight ?? existing?.lineHeight,
        margins: patch.margins ?? existing?.margins,
        theme: patch.theme ?? existing?.theme,
        pdfZoom: patch.pdfZoom ?? existing?.pdfZoom,
        pdfPageFit: patch.pdfPageFit ?? existing?.pdfPageFit,
        updatedAt: patch.updatedAt,
      };
      prefsByKey.set(key, next);
      return next;
    },
    async deleteByBook(ownerId, bookId) {
      return prefsByKey.delete(ownerKey(ownerId, bookId));
    },
  };

  const collectionRepo: CollectionRepository = {
    async listByOwner(ownerId, options = {}) {
      const limit = options.limit ?? 20;
      let items = Array.from(collectionsByKey.values()).filter((c) => c.ownerId === ownerId);
      items.sort((a, b) => {
        const dt = b.updatedAt.getTime() - a.updatedAt.getTime();
        if (dt !== 0) return dt;
        return b.publicId.localeCompare(a.publicId);
      });
      if (options.cursor !== undefined) {
        const decoded = decodeCursor(options.cursor);
        if (decoded !== null) {
          items = items.filter((c) => {
            const ms = c.updatedAt.getTime();
            return (
              ms < decoded.updatedAtMs ||
              (ms === decoded.updatedAtMs && c.publicId.localeCompare(decoded.publicId) < 0)
            );
          });
        }
      }
      const page = items.slice(0, limit);
      const hasMore = items.length > limit;
      const last = page[page.length - 1];
      return {
        items: page,
        nextCursor: hasMore && last ? encodeCursor(last.updatedAt, last.publicId) : null,
      };
    },
    async findByPublicId(ownerId, collectionId) {
      return collectionsByKey.get(ownerKey(ownerId, collectionId)) ?? null;
    },
    async create(collection) {
      const key = ownerKey(collection.ownerId, collection.publicId);
      if (collectionsByKey.has(key)) {
        throw new ConflictError("Collection already exists");
      }
      collectionsByKey.set(key, collection);
      return collection;
    },
    async update(ownerId, collectionId, patch) {
      const key = ownerKey(ownerId, collectionId);
      const existing = collectionsByKey.get(key);
      if (!existing) return null;
      const next: CollectionRecord = {
        ...existing,
        name: patch.name ?? existing.name,
        description: patch.description ?? existing.description,
        updatedAt: patch.updatedAt,
      };
      collectionsByKey.set(key, next);
      return next;
    },
    async delete(ownerId, collectionId) {
      return collectionsByKey.delete(ownerKey(ownerId, collectionId));
    },
  };

  const collectionMembershipRepo: CollectionMembershipRepository = {
    async add(membership) {
      const key = membershipKey(membership.ownerId, membership.collectionId, membership.bookId);
      const existing = membershipsByKey.get(key);
      if (existing) return existing;
      membershipsByKey.set(key, membership);
      return membership;
    },
    async remove(ownerId, collectionId, bookId) {
      return membershipsByKey.delete(membershipKey(ownerId, collectionId, bookId));
    },
    async deleteByCollection(ownerId, collectionId) {
      let count = 0;
      for (const [k, m] of membershipsByKey.entries()) {
        if (m.ownerId === ownerId && m.collectionId === collectionId) {
          membershipsByKey.delete(k);
          count += 1;
        }
      }
      return count;
    },
    async deleteByBook(ownerId, bookId) {
      let count = 0;
      for (const [k, m] of membershipsByKey.entries()) {
        if (m.ownerId === ownerId && m.bookId === bookId) {
          membershipsByKey.delete(k);
          count += 1;
        }
      }
      return count;
    },
    async listBookIdsByCollection(ownerId, collectionId) {
      return Array.from(membershipsByKey.values())
        .filter((m) => m.ownerId === ownerId && m.collectionId === collectionId)
        .map((m) => m.bookId);
    },
  };

  const readingProgressRepo: ReadingProgressRepository = {
    async findByBook(ownerId, bookId) {
      return progressByKey.get(ownerKey(ownerId, bookId)) ?? null;
    },
    async upsert(record) {
      progressByKey.set(ownerKey(record.ownerId, record.bookId), record);
      return record;
    },
    async deleteByBook(ownerId, bookId) {
      return progressByKey.delete(ownerKey(ownerId, bookId));
    },
  };

  return {
    booksByKey,
    prefsByKey,
    collectionsByKey,
    membershipsByKey,
    progressByKey,
    userRepo,
    identityRepo,
    sessionRepo,
    bookRepo,
    bookPreferencesRepo,
    collectionRepo,
    collectionMembershipRepo,
    readingProgressRepo,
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

function makeTestApp(nowFn?: () => Date) {
  const stores = createInMemoryStores();
  const noopLogger = { info: () => {}, warn: () => {}, error: () => {} };
  const testApp = createApp({
    config: { nodeEnv: "test", webOrigin: WEB_ORIGIN, apiBaseUrl: "http://localhost:3001" },
    verifier: createFakeVerifier(),
    userRepo: stores.userRepo,
    identityRepo: stores.identityRepo,
    sessionRepo: stores.sessionRepo,
    bookRepo: stores.bookRepo,
    bookPreferencesRepo: stores.bookPreferencesRepo,
    collectionRepo: stores.collectionRepo,
    collectionMembershipRepo: stores.collectionMembershipRepo,
    readingProgressRepo: stores.readingProgressRepo,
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
    csrf: cookies.get(CSRF_COOKIE_INSECURE) ?? "",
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

describe("library, preferences, collections, and progress routes (T2-11)", () => {
  it("rejects unauthenticated requests with 401 UNAUTHENTICATED", async () => {
    const { testApp } = makeTestApp();
    const id = randomUUID();
    const endpoints: Array<[string, string]> = [
      ["GET", "/api/v1/books"],
      ["POST", "/api/v1/books"],
      ["GET", `/api/v1/books/${id}`],
      ["PATCH", `/api/v1/books/${id}`],
      ["DELETE", `/api/v1/books/${id}`],
      ["GET", `/api/v1/books/${id}/preferences`],
      ["PUT", `/api/v1/books/${id}/preferences`],
      ["GET", "/api/v1/collections"],
      ["POST", "/api/v1/collections"],
      ["PATCH", `/api/v1/collections/${id}`],
      ["DELETE", `/api/v1/collections/${id}`],
      ["PUT", `/api/v1/collections/${id}/books/${id}`],
      ["DELETE", `/api/v1/collections/${id}/books/${id}`],
      ["GET", `/api/v1/books/${id}/progress`],
      ["PUT", `/api/v1/books/${id}/progress`],
    ];

    for (const [method, path] of endpoints) {
      const init: RequestInit = { method };
      if (method !== "GET" && method !== "DELETE") {
        init.headers = { "Content-Type": "application/json" };
        init.body = JSON.stringify({});
      }
      const res = await testApp.request(path, init);
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("rejects missing or mismatched CSRF on all mutating verbs with 403 CSRF_REJECTED", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const id = randomUUID();

    const mutations: Array<[string, string, unknown]> = [
      ["POST", "/api/v1/books", { title: "T", format: "epub" }],
      ["PATCH", `/api/v1/books/${id}`, { title: "T2" }],
      ["DELETE", `/api/v1/books/${id}`, undefined],
      ["PUT", `/api/v1/books/${id}/preferences`, { fontSize: 16 }],
      ["POST", "/api/v1/collections", { name: "Favs" }],
      ["PATCH", `/api/v1/collections/${id}`, { name: "Favs2" }],
      ["DELETE", `/api/v1/collections/${id}`, undefined],
      ["PUT", `/api/v1/collections/${id}/books/${id}`, undefined],
      ["DELETE", `/api/v1/collections/${id}/books/${id}`, undefined],
      ["PUT", `/api/v1/books/${id}/progress`, { progress: 0.5 }],
    ];

    for (const [method, path, body] of mutations) {
      const missingInit: RequestInit = {
        method,
        headers: {
          Origin: WEB_ORIGIN,
          Cookie: cookieHeader(alice.cookies),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
      };
      if (body !== undefined) {
        missingInit.body = JSON.stringify(body);
      }
      const missingRes = await testApp.request(path, missingInit);
      expect(missingRes.status, `missing CSRF ${method} ${path}`).toBe(403);
      expect(ErrorEnvelopeSchema.parse(await missingRes.json()).error.code).toBe("CSRF_REJECTED");

      const badInit: RequestInit = {
        method,
        headers: {
          Origin: WEB_ORIGIN,
          Cookie: cookieHeader(alice.cookies),
          "X-CSRF-Token": "mismatch-token",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
      };
      if (body !== undefined) {
        badInit.body = JSON.stringify(body);
      }
      const badRes = await testApp.request(path, badInit);
      expect(badRes.status, `mismatch CSRF ${method} ${path}`).toBe(403);
      expect(ErrorEnvelopeSchema.parse(await badRes.json()).error.code).toBe("CSRF_REJECTED");
    }
  });

  it("rejects ownerId, _id, and localPath spoofing with 400 VALIDATION_ERROR", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");

    const spoofBodies = [
      { title: "Dune", format: "epub", ownerId: randomUUID() },
      { title: "Dune", format: "epub", _id: "mongo-id" },
      { title: "Dune", format: "epub", localPath: "/etc/passwd" },
    ];

    for (const payload of spoofBodies) {
      const res = await testApp.request("/api/v1/books", {
        method: "POST",
        headers: alice.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
      expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("VALIDATION_ERROR");
    }

    const badCol = await testApp.request("/api/v1/collections", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: "Spoof", ownerId: randomUUID() }),
    });
    expect(badCol.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await badCol.json()).error.code).toBe("VALIDATION_ERROR");

    // Invalid UUID param
    const badParam = await testApp.request("/api/v1/books/not-a-uuid", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(badParam.status).toBe(400);

    // Unsupported sepia theme on preferences
    const created = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title: "Dune", format: "epub" }),
    });
    const book = BookEnvelopeSchema.parse(await created.json()).data;
    const sepiaRes = await testApp.request(`/api/v1/books/${book.publicId}/preferences`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ theme: "sepia" }),
    });
    expect(sepiaRes.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(await sepiaRes.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces cross-owner isolation with 404 NOT_FOUND and zero data leak", async () => {
    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const bob = await login(testApp, "valid-user-b");

    const createBookRes = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ title: "Alice Secret Book", format: "epub" }),
    });
    expect(createBookRes.status).toBe(201);
    const aliceBook = BookEnvelopeSchema.parse(await createBookRes.json()).data;

    const createColRes = await testApp.request("/api/v1/collections", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: "Alice Shelf" }),
    });
    expect(createColRes.status).toBe(201);
    const aliceCol = CollectionEnvelopeSchema.parse(await createColRes.json()).data;

    // Bob cannot read, update, delete, or query preferences/progress of Alice's book
    const bobChecks: Array<[string, string, unknown?]> = [
      ["GET", `/api/v1/books/${aliceBook.publicId}`],
      ["PATCH", `/api/v1/books/${aliceBook.publicId}`, { title: "Stolen" }],
      ["DELETE", `/api/v1/books/${aliceBook.publicId}`],
      ["GET", `/api/v1/books/${aliceBook.publicId}/preferences`],
      ["PUT", `/api/v1/books/${aliceBook.publicId}/preferences`, { fontSize: 18 }],
      ["GET", `/api/v1/books/${aliceBook.publicId}/progress`],
      ["PUT", `/api/v1/books/${aliceBook.publicId}/progress`, { progress: 0.9, revision: 1 }],
      ["PATCH", `/api/v1/collections/${aliceCol.publicId}`, { name: "Stolen" }],
      ["DELETE", `/api/v1/collections/${aliceCol.publicId}`],
      ["PUT", `/api/v1/collections/${aliceCol.publicId}/books/${aliceBook.publicId}`],
      ["DELETE", `/api/v1/collections/${aliceCol.publicId}/books/${aliceBook.publicId}`],
    ];

    for (const [method, path, body] of bobChecks) {
      const init: RequestInit = {
        method,
        headers: bob.headers(body !== undefined ? { "Content-Type": "application/json" } : {}),
      };
      if (body !== undefined) {
        init.body = JSON.stringify(body);
      }
      const res = await testApp.request(path, init);
      expect(res.status, `Bob ${method} ${path}`).toBe(404);
      const text = await res.text();
      expect(text).not.toContain("Alice Secret Book");
      expect(ErrorEnvelopeSchema.parse(JSON.parse(text)).error.code).toBe("NOT_FOUND");
    }

    // Bob's list only contains Bob's books
    const bobListRes = await testApp.request("/api/v1/books", {
      headers: { Cookie: cookieHeader(bob.cookies) },
    });
    expect(bobListRes.status).toBe(200);
    expect(BookListEnvelopeSchema.parse(await bobListRes.json()).data).toEqual([]);
  });

  it("supports idempotent collection membership, metadata-only book delete, and collection delete preserving books", async () => {
    const { testApp, stores } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");

    const bookRes = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        title: "Foundation",
        authors: ["Isaac Asimov"],
        format: "pdf",
        sources: [
          { kind: "google_drive", driveFileId: "drv-123", importedAt: "2026-12-27T10:00:00.000Z" },
        ],
      }),
    });
    const book = BookEnvelopeSchema.parse(await bookRes.json()).data;

    // Default preferences returned cleanly when none exist yet
    const defaultPrefRes = await testApp.request(`/api/v1/books/${book.publicId}/preferences`, {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(defaultPrefRes.status).toBe(200);
    expect(BookPreferencesEnvelopeSchema.parse(await defaultPrefRes.json()).data.bookId).toBe(
      book.publicId,
    );

    // Save preferences
    const putPrefRes = await testApp.request(`/api/v1/books/${book.publicId}/preferences`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ layout: "scroll", margin: 24, fontSize: 16, theme: "dark" }),
    });
    expect(putPrefRes.status).toBe(200);
    const savedPref = BookPreferencesEnvelopeSchema.parse(await putPrefRes.json()).data;
    expect(savedPref.layout).toBe("scroll");
    expect(savedPref.margin).toBe(24);
    expect(savedPref.theme).toBe("dark");

    // Create collection and add book twice (idempotent)
    const colRes = await testApp.request("/api/v1/collections", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: "Sci-Fi" }),
    });
    const col = CollectionEnvelopeSchema.parse(await colRes.json()).data;

    const add1 = await testApp.request(
      `/api/v1/collections/${col.publicId}/books/${book.publicId}`,
      {
        method: "PUT",
        headers: alice.headers(),
      },
    );
    const add2 = await testApp.request(
      `/api/v1/collections/${col.publicId}/books/${book.publicId}`,
      {
        method: "PUT",
        headers: alice.headers(),
      },
    );
    expect(add1.status).toBe(200);
    expect(add2.status).toBe(200);
    expect(CollectionMembershipEnvelopeSchema.parse(await add1.json()).data.bookId).toBe(
      book.publicId,
    );
    expect(stores.membershipsByKey.size).toBe(1);

    // Filter books by collectionId
    const filtered = await testApp.request(`/api/v1/books?collectionId=${col.publicId}`, {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(BookListEnvelopeSchema.parse(await filtered.json()).data.map((b) => b.publicId)).toEqual(
      [book.publicId],
    );

    // Delete collection preserves book
    const delCol = await testApp.request(`/api/v1/collections/${col.publicId}`, {
      method: "DELETE",
      headers: alice.headers(),
    });
    expect(delCol.status).toBe(200);
    expect(stores.membershipsByKey.size).toBe(0);
    expect(stores.booksByKey.size).toBe(1);

    // Save progress, then delete book metadata-only (cascades prefs/progress)
    await testApp.request(`/api/v1/books/${book.publicId}/progress`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ progress: 0.4, revision: 1 }),
    });
    expect(stores.progressByKey.size).toBe(1);

    const delBook = await testApp.request(`/api/v1/books/${book.publicId}`, {
      method: "DELETE",
      headers: alice.headers(),
    });
    expect(delBook.status).toBe(200);
    expect(stores.booksByKey.size).toBe(0);
    expect(stores.prefsByKey.size).toBe(0);
    expect(stores.progressByKey.size).toBe(0);
  });

  it("handles progress PUT replay idempotently and cursor pagination ties deterministically", async () => {
    let now = new Date("2026-12-27T10:00:00.000Z");
    const { testApp, stores } = makeTestApp(() => now);
    const alice = await login(testApp, "valid-user-a");

    // Create 3 books with identical updatedAt to test tie-breaking
    const createdIds: string[] = [];
    for (const title of ["Book 1", "Book 2", "Book 3"]) {
      const res = await testApp.request("/api/v1/books", {
        method: "POST",
        headers: alice.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ title, format: "epub" }),
      });
      createdIds.push(BookEnvelopeSchema.parse(await res.json()).data.publicId);
    }

    const page1Res = await testApp.request("/api/v1/books?limit=2", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    const page1 = BookListEnvelopeSchema.parse(await page1Res.json());
    expect(page1.data).toHaveLength(2);
    expect(page1.meta.nextCursor).toBeTruthy();

    const page2Res = await testApp.request(
      `/api/v1/books?limit=2&cursor=${encodeURIComponent(page1.meta.nextCursor ?? "")}`,
      { headers: { Cookie: cookieHeader(alice.cookies) } },
    );
    const page2 = BookListEnvelopeSchema.parse(await page2Res.json());
    expect(page2.data).toHaveLength(1);
    expect(page2.meta.nextCursor).toBeNull();

    const allReturned = [...page1.data, ...page2.data].map((b) => b.publicId).sort();
    expect(allReturned).toEqual(createdIds.sort());

    // Invalid limit rejected
    const badLimit = await testApp.request("/api/v1/books?limit=101", {
      headers: { Cookie: cookieHeader(alice.cookies) },
    });
    expect(badLimit.status).toBe(400);

    // Progress replay idempotency
    const bookId = createdIds[0];
    if (!bookId) {
      throw new Error("Expected created bookId");
    }
    const p1 = await testApp.request(`/api/v1/books/${bookId}/progress`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        progress: 0.25,
        revision: 1,
        anchor: { kind: "epub", cfi: "epubcfi(/6/2)" },
      }),
    });
    expect(p1.status).toBe(200);
    expect(ReadingProgressEnvelopeSchema.parse(await p1.json()).data.progress).toBe(0.25);

    // Replay same revision at same timestamp -> no overwrite
    const replay = await testApp.request(`/api/v1/books/${bookId}/progress`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ progress: 0.8, revision: 1 }),
    });
    expect(replay.status).toBe(200);
    expect(ReadingProgressEnvelopeSchema.parse(await replay.json()).data.progress).toBe(0.25);

    // Stale revision ignored even later
    now = new Date("2026-12-27T10:01:00.000Z");
    const stale = await testApp.request(`/api/v1/books/${bookId}/progress`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ progress: 0.1, revision: 0 }),
    });
    expect(stale.status).toBe(200);
    expect(ReadingProgressEnvelopeSchema.parse(await stale.json()).data.progress).toBe(0.25);

    // Higher revision advances
    const advance = await testApp.request(`/api/v1/books/${bookId}/progress`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ progress: 0.6, revision: 2 }),
    });
    expect(advance.status).toBe(200);
    expect(ReadingProgressEnvelopeSchema.parse(await advance.json()).data.progress).toBe(0.6);

    // Omitted revision auto-advances
    const autoAdvance = await testApp.request(`/api/v1/books/${bookId}/progress`, {
      method: "PUT",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ progress: 0.75 }),
    });
    expect(autoAdvance.status).toBe(200);
    const autoBody = ReadingProgressEnvelopeSchema.parse(await autoAdvance.json()).data;
    expect(autoBody.progress).toBe(0.75);
    expect(autoBody.revision).toBe(3);

    // Omitted revision retries once when a concurrent write bumps the revision mid-flight (C2A-11)
    const origFindByBook = stores.readingProgressRepo.findByBook.bind(stores.readingProgressRepo);
    let racedOnce = false;
    let findCalls = 0;
    const findSpy = vi
      .spyOn(stores.readingProgressRepo, "findByBook")
      .mockImplementation(async (ownerId, id) => {
        findCalls += 1;
        const found = await origFindByBook(ownerId, id);
        if (!racedOnce && findCalls === 1 && found !== null) {
          // Simulate a concurrent writer committing revision 4 right after our pre-read returned 3.
          racedOnce = true;
          await stores.readingProgressRepo.upsert({ ...found, revision: 4, progress: 0.8 });
        }
        return found;
      });
    try {
      const retryRes = await testApp.request(`/api/v1/books/${bookId}/progress`, {
        method: "PUT",
        headers: alice.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ progress: 0.85 }),
      });
      expect(retryRes.status).toBe(200);
      const retryBody = ReadingProgressEnvelopeSchema.parse(await retryRes.json()).data;
      expect(retryBody.progress).toBe(0.85);
      expect(retryBody.revision).toBe(5);
    } finally {
      findSpy.mockRestore();
    }
  });

  it("maps ConflictError to 409 CONFLICT on library routes without breaking auth mapping", async () => {
    expect(mapErrorToHttp(new ConflictError("dup"))).toEqual({
      status: 409,
      code: "ACCOUNT_UNAVAILABLE",
      message: "We couldn't update your account right now. Please refresh and try again.",
    });
    expect(mapErrorToHttp(new ConflictError("dup"), "library")).toEqual({
      status: 409,
      code: "CONFLICT",
      message: "This item changed elsewhere. Please refresh and try again.",
    });
    expect(mapErrorToHttp(new DuplicateBookError(), "library")).toEqual({
      status: 409,
      code: "CONFLICT",
      message: "This book is already in your library.",
    });

    const { testApp } = makeTestApp();
    const alice = await login(testApp, "valid-user-a");
    const fixedId = randomUUID();

    const first = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ publicId: fixedId, title: "One", format: "txt" }),
    });
    expect(first.status).toBe(201);

    const dup = await testApp.request("/api/v1/books", {
      method: "POST",
      headers: alice.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ publicId: fixedId, title: "Two", format: "txt" }),
    });
    expect(dup.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await dup.json()).error.code).toBe("CONFLICT");
  });

  it("returns 503 CONFIG_UNAVAILABLE when MONGODB_URI is unset", async () => {
    const unconfigured = createApp({
      config: {
        nodeEnv: "test",
        webOrigin: WEB_ORIGIN,
        mongodbUri: undefined,
        sessionSecret: undefined,
        googleClientId: undefined,
      },
    });

    const res = await unconfigured.request("/api/v1/books");
    expect(res.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CONFIG_UNAVAILABLE");

    const colRes = await unconfigured.request("/api/v1/collections");
    expect(colRes.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await colRes.json()).error.code).toBe("CONFIG_UNAVAILABLE");
  });
});
