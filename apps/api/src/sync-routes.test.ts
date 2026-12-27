import { randomUUID } from "node:crypto";
import {
  type AnnotationRepository,
  type BookPreferencesRepository,
  type BookRepository,
  type CollectionMembershipRepository,
  type CollectionRepository,
  ConflictError,
  type ExternalIdentityRepository,
  type GoogleIdTokenVerifier,
  type ReadingGoalRepository,
  type ReadingProgressRepository,
  type ReadingSessionRepository,
  type SessionRepository,
  type SessionTokenService,
  type SyncConflictRecord,
  type SyncConflictRepository,
  type SyncPullEntityChange,
  type SyncPullRepository,
  type SyncReceiptRecord,
  type SyncReceiptRepository,
  type UserRepository,
  type UserUpdatePatch,
  type VocabularyEntryRepository,
} from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  ErrorEnvelopeSchema,
  SyncConflictListEnvelopeSchema,
  SyncConflictResolveEnvelopeSchema,
  SyncPullResponseEnvelopeSchema,
  SyncPushResponseEnvelopeSchema,
  SyncStatusResponseEnvelopeSchema,
} from "@lector/contracts";
import type {
  AnnotationRecord,
  BookPreferencesRecord,
  BookRecord,
  CollectionMembershipRecord,
  CollectionRecord,
  ExternalIdentityRecord,
  ReadingGoalRecord,
  ReadingProgressRecord,
  ReadingSessionRecord,
  SessionRecord,
  SyncEntityType,
  UserRecord,
  VocabularyEntryRecord,
} from "@lector/domain";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { CSRF_COOKIE_INSECURE, generateOpaqueToken, hashSessionToken } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const SESSION_SECRET = "test-session-secret-with-at-least-32-chars!";

function createInMemoryStores() {
  const usersById = new Map<string, UserRecord>();
  const identitiesByKey = new Map<string, ExternalIdentityRecord>();
  const sessionsById = new Map<string, SessionRecord>();
  const booksByKey = new Map<string, BookRecord>();
  const prefsByKey = new Map<string, BookPreferencesRecord>();
  const collectionsByKey = new Map<string, CollectionRecord>();
  const membershipsByKey = new Map<string, CollectionMembershipRecord>();
  const progressByKey = new Map<string, ReadingProgressRecord>();
  const annotationsByKey = new Map<string, AnnotationRecord>();
  const vocabByKey = new Map<string, VocabularyEntryRecord>();
  const goalsByOwner = new Map<string, ReadingGoalRecord>();
  const readingSessionsByKey = new Map<string, ReadingSessionRecord>();
  const receiptsByKey = new Map<string, SyncReceiptRecord>();
  const conflictsByKey = new Map<string, SyncConflictRecord>();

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
    async findByPublicId(ownerId, publicId) {
      const found = booksByKey.get(ownerKey(ownerId, publicId)) ?? null;
      if (!found || found.deletedAt !== null) return null;
      return found;
    },
    async listByOwner(ownerId) {
      return {
        items: [...booksByKey.values()].filter(
          (b) => b.ownerId === ownerId && b.deletedAt === null,
        ),
        nextCursor: null,
      };
    },
    async create(book) {
      booksByKey.set(ownerKey(book.ownerId, book.publicId), book);
      return book;
    },
    async update(ownerId, publicId, patch) {
      const key = ownerKey(ownerId, publicId);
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
    async delete(ownerId, publicId) {
      return booksByKey.delete(ownerKey(ownerId, publicId));
    },
  };

  const bookPreferencesRepo: BookPreferencesRepository = {
    async findByBook(ownerId, bookId) {
      return prefsByKey.get(ownerKey(ownerId, bookId)) ?? null;
    },
    async upsert(ownerId, bookId, patch) {
      const key = ownerKey(ownerId, bookId);
      const next: BookPreferencesRecord = {
        ownerId,
        bookId,
        format: patch.format,
        updatedAt: patch.updatedAt,
        ...(patch.epubLayout !== undefined ? { epubLayout: patch.epubLayout } : {}),
        ...(patch.fontFamily !== undefined ? { fontFamily: patch.fontFamily } : {}),
        ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {}),
        ...(patch.lineHeight !== undefined ? { lineHeight: patch.lineHeight } : {}),
        ...(patch.margins !== undefined ? { margins: patch.margins } : {}),
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
      };
      prefsByKey.set(key, next);
      return next;
    },
    async deleteByBook(ownerId, bookId) {
      return prefsByKey.delete(ownerKey(ownerId, bookId));
    },
  };

  const collectionRepo: CollectionRepository = {
    async findByPublicId(ownerId, publicId) {
      const found = collectionsByKey.get(ownerKey(ownerId, publicId)) ?? null;
      if (!found || found.deletedAt !== null) return null;
      return found;
    },
    async listByOwner(ownerId) {
      return {
        items: [...collectionsByKey.values()].filter(
          (c) => c.ownerId === ownerId && c.deletedAt === null,
        ),
        nextCursor: null,
      };
    },
    async create(collection) {
      collectionsByKey.set(ownerKey(collection.ownerId, collection.publicId), collection);
      return collection;
    },
    async update(ownerId, publicId, patch) {
      const key = ownerKey(ownerId, publicId);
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
    async delete(ownerId, publicId) {
      return collectionsByKey.delete(ownerKey(ownerId, publicId));
    },
  };

  const collectionMembershipRepo: CollectionMembershipRepository = {
    async add(membership) {
      membershipsByKey.set(
        ownerKey(membership.ownerId, `${membership.collectionId}:${membership.bookId}`),
        membership,
      );
      return membership;
    },
    async remove(ownerId, collectionId, bookId) {
      return membershipsByKey.delete(ownerKey(ownerId, `${collectionId}:${bookId}`));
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
      return [...membershipsByKey.values()]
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

  const annotationRepo: AnnotationRepository = {
    async findByPublicId(ownerId, publicId, options) {
      const found = annotationsByKey.get(ownerKey(ownerId, publicId)) ?? null;
      if (!found) return null;
      if (!options?.includeDeleted && found.deletedAt !== null) return null;
      return found;
    },
    async listByOwner(ownerId, options) {
      return {
        items: [...annotationsByKey.values()].filter(
          (a) =>
            a.ownerId === ownerId &&
            (options?.includeDeleted || a.deletedAt === null) &&
            (options?.bookId === undefined || a.bookId === options.bookId),
        ),
        nextCursor: null,
      };
    },
    async create(annotation) {
      const key = ownerKey(annotation.ownerId, annotation.publicId);
      if (annotationsByKey.has(key)) throw new ConflictError("Duplicate annotation");
      annotationsByKey.set(key, annotation);
      return annotation;
    },
    async update(ownerId, publicId, patch) {
      const key = ownerKey(ownerId, publicId);
      const existing = annotationsByKey.get(key);
      if (!existing) return null;
      const next: AnnotationRecord = {
        ...existing,
        selectedText: patch.selectedText ?? existing.selectedText,
        note: patch.note ?? existing.note,
        location: patch.location ?? existing.location,
        color: patch.color ?? existing.color,
        anchorState: patch.anchorState ?? existing.anchorState,
        anchorConfidence: patch.anchorConfidence ?? existing.anchorConfidence,
        deletedAt: patch.deletedAt !== undefined ? patch.deletedAt : existing.deletedAt,
        revision: patch.revision,
        updatedAt: patch.updatedAt,
      };
      annotationsByKey.set(key, next);
      return next;
    },
  };

  const vocabularyRepo: VocabularyEntryRepository = {
    async findByPublicId(ownerId, publicId, options) {
      const found = vocabByKey.get(ownerKey(ownerId, publicId)) ?? null;
      if (!found) return null;
      if (!options?.includeDeleted && found.deletedAt !== null) return null;
      return found;
    },
    async listByOwner(ownerId) {
      return {
        items: [...vocabByKey.values()].filter(
          (v) => v.ownerId === ownerId && v.deletedAt === null,
        ),
        nextCursor: null,
      };
    },
    async create(entry) {
      vocabByKey.set(ownerKey(entry.ownerId, entry.publicId), entry);
      return entry;
    },
    async update(ownerId, publicId, patch) {
      const key = ownerKey(ownerId, publicId);
      const existing = vocabByKey.get(key);
      if (!existing) return null;
      const next: VocabularyEntryRecord = {
        ...existing,
        bookId: patch.bookId ?? existing.bookId,
        term: patch.term ?? existing.term,
        normalizedTerm: patch.normalizedTerm ?? existing.normalizedTerm,
        language: patch.language ?? existing.language,
        context: patch.context ?? existing.context,
        note: patch.note ?? existing.note,
        sourceAnnotationId: patch.sourceAnnotationId ?? existing.sourceAnnotationId,
        reviewStatus: patch.reviewStatus ?? existing.reviewStatus,
        deletedAt: patch.deletedAt !== undefined ? patch.deletedAt : existing.deletedAt,
        revision: patch.revision,
        updatedAt: patch.updatedAt,
      };
      vocabByKey.set(key, next);
      return next;
    },
  };

  const readingGoalRepo: ReadingGoalRepository = {
    async findByOwner(ownerId) {
      return goalsByOwner.get(ownerId) ?? null;
    },
    async upsert(goal) {
      goalsByOwner.set(goal.ownerId, goal);
      return goal;
    },
  };

  const readingSessionRepo: ReadingSessionRepository = {
    async findByPublicId(ownerId, publicId) {
      return readingSessionsByKey.get(ownerKey(ownerId, publicId)) ?? null;
    },
    async listByOwner(ownerId) {
      return [...readingSessionsByKey.values()].filter((s) => s.ownerId === ownerId);
    },
    async listPageByOwner(ownerId) {
      return {
        items: [...readingSessionsByKey.values()].filter((s) => s.ownerId === ownerId),
        nextCursor: null,
      };
    },
    async create(session) {
      readingSessionsByKey.set(ownerKey(session.ownerId, session.publicId), session);
      return session;
    },
    async update(ownerId, publicId, patch) {
      const key = ownerKey(ownerId, publicId);
      const existing = readingSessionsByKey.get(key);
      if (!existing) return null;
      const next: ReadingSessionRecord = {
        ...existing,
        endedAt: patch.endedAt !== undefined ? patch.endedAt : existing.endedAt,
        durationMs: patch.durationMs,
        activeEventCount: patch.activeEventCount,
        idleCapSeconds: patch.idleCapSeconds ?? existing.idleCapSeconds,
        startProgress: patch.startProgress ?? existing.startProgress,
        endProgress: patch.endProgress ?? existing.endProgress,
        pagesRead: patch.pagesRead ?? existing.pagesRead,
        updatedAt: patch.updatedAt,
      };
      readingSessionsByKey.set(key, next);
      return next;
    },
  };

  const syncReceiptRepo: SyncReceiptRepository = {
    async findByOwnerOperation(ownerId, operationId) {
      return receiptsByKey.get(ownerKey(ownerId, operationId)) ?? null;
    },
    async create(receipt) {
      const key = ownerKey(receipt.ownerId, receipt.operationId);
      if (receiptsByKey.has(key)) throw new ConflictError("Duplicate receipt");
      receiptsByKey.set(key, receipt);
      return receipt;
    },
    async getLatestAppliedAt(ownerId) {
      let latest: Date | null = null;
      for (const r of receiptsByKey.values()) {
        if (r.ownerId !== ownerId) continue;
        if (latest === null || r.completedAt > latest) {
          latest = r.completedAt;
        }
      }
      return latest;
    },
  };

  const syncConflictRepo: SyncConflictRepository = {
    async create(conflict) {
      conflictsByKey.set(ownerKey(conflict.ownerId, conflict.conflictId), conflict);
      return conflict;
    },
    async findByConflictId(ownerId, conflictId) {
      return conflictsByKey.get(ownerKey(ownerId, conflictId)) ?? null;
    },
    async listByOwner(ownerId, options) {
      const status = options?.status ?? "open";
      const items = [...conflictsByKey.values()]
        .filter((c) => c.ownerId === ownerId && c.status === status)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return { items: items.slice(0, options?.limit ?? 50), nextCursor: null };
    },
    async countOpenByOwner(ownerId) {
      let count = 0;
      for (const c of conflictsByKey.values()) {
        if (c.ownerId === ownerId && c.status === "open") count += 1;
      }
      return count;
    },
    async markResolved(ownerId, conflictId, patch) {
      const key = ownerKey(ownerId, conflictId);
      const existing = conflictsByKey.get(key);
      if (!existing) return null;
      const next: SyncConflictRecord = {
        ...existing,
        status: "resolved",
        resolution: patch.resolution,
        resolvedRevision: patch.resolvedRevision,
        resolvedAt: patch.resolvedAt,
        updatedAt: patch.updatedAt,
        expiresAt: patch.expiresAt,
      };
      conflictsByKey.set(key, next);
      return next;
    },
  };

  const syncPullRepo: SyncPullRepository = {
    async listEntityChangesAfter(ownerId, entityType: SyncEntityType, watermark, limit) {
      const results: SyncPullEntityChange[] = [];
      const after = (ts: Date, id: string) => {
        if (!watermark) return true;
        const wmMs = Date.parse(watermark.ts);
        if (ts.getTime() > wmMs) return true;
        if (ts.getTime() === wmMs && id > watermark.id) return true;
        return false;
      };

      if (entityType === "annotation") {
        for (const a of annotationsByKey.values()) {
          if (a.ownerId !== ownerId) continue;
          if (!after(a.updatedAt, a.publicId)) continue;
          results.push({
            entityType: "annotation",
            entityPublicId: a.publicId,
            operationType: a.deletedAt ? "delete" : "update",
            revision: a.revision,
            updatedAt: a.updatedAt,
            deletedAt: a.deletedAt,
            data: a.deletedAt
              ? null
              : {
                  publicId: a.publicId,
                  ownerId: a.ownerId,
                  _id: "internal-mongo-id",
                  schemaVersion: a.schemaVersion,
                  bookId: a.bookId,
                  type: a.type,
                  note: a.note,
                  color: a.color,
                  location: a.location,
                },
          });
        }
      }

      if (entityType === "book") {
        for (const b of booksByKey.values()) {
          if (b.ownerId !== ownerId) continue;
          if (!after(b.updatedAt, b.publicId)) continue;
          results.push({
            entityType: "book",
            entityPublicId: b.publicId,
            operationType: b.deletedAt ? "delete" : "update",
            revision: 1,
            updatedAt: b.updatedAt,
            deletedAt: b.deletedAt,
            data: { publicId: b.publicId, title: b.title, ownerId: b.ownerId },
          });
        }
      }

      results.sort((a, b) => {
        const diff = a.updatedAt.getTime() - b.updatedAt.getTime();
        if (diff !== 0) return diff;
        return a.entityPublicId.localeCompare(b.entityPublicId);
      });
      return results.slice(0, limit);
    },
  };

  const verifier: GoogleIdTokenVerifier = {
    async verify(idToken) {
      return {
        provider: "google",
        subject: `sub-${idToken}`,
        email: `${idToken}@example.com`,
        emailVerified: true,
        displayName: `Reader ${idToken}`,
      };
    },
  };

  const tokenService: SessionTokenService = {
    generateRawToken: () => generateOpaqueToken(),
    hashToken: (raw) => hashSessionToken(raw, SESSION_SECRET),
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
    readingGoalRepo,
    readingSessionRepo,
    syncReceiptRepo,
    syncConflictRepo,
    syncPullRepo,
    verifier,
    tokenService,
    annotationsByKey,
    booksByKey,
    receiptsByKey,
    conflictsByKey,
  };
}

function setupApp(stores: ReturnType<typeof createInMemoryStores>, nowRef?: { value: Date }) {
  return createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      apiBaseUrl: "http://localhost:3001",
      sessionSecret: SESSION_SECRET,
      googleClientId: "test-client-id",
      isSecureCookies: false,
    },
    clock: { now: () => nowRef?.value ?? new Date("2026-04-01T12:00:00.000Z") },
    idGenerator: { generate: () => randomUUID() },
    ...stores,
  });
}

function parseSetCookies(res: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const header of res.headers.getSetCookie()) {
    const pair = header.split(";")[0];
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    cookies[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return cookies;
}

async function signIn(app: ReturnType<typeof createApp>, token = "alice") {
  const res = await app.request("/api/v1/auth/google", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_ORIGIN,
    },
    body: JSON.stringify({ idToken: token, platform: "web" }),
  });
  expect(res.status).toBe(200);
  const parsed = AuthenticatedSessionEnvelopeSchema.parse(await res.json());
  const cookies = parseSetCookies(res);
  const cookieHeader = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const csrfToken = cookies[CSRF_COOKIE_INSECURE] ?? parsed.data.csrfToken ?? "";
  return { userId: parsed.data.user.id, cookieHeader, csrfToken };
}

function seedBook(
  stores: ReturnType<typeof createInMemoryStores>,
  ownerId: string,
  bookId: string,
) {
  const now = new Date("2026-04-01T10:00:00.000Z");
  stores.booksByKey.set(`${ownerId}:${bookId}`, {
    publicId: bookId,
    ownerId,
    title: "Test Book",
    authors: ["Author"],
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: now }],
    status: "want_to_read",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    schemaVersion: 1,
  });
}

describe("sync routes (/api/v1/sync/*)", () => {
  it("returns 401 when unauthenticated across all 5 sync routes", async () => {
    const stores = createInMemoryStores();
    const app = setupApp(stores);
    const conflictId = randomUUID();

    const calls = [
      app.request("/api/v1/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
        body: JSON.stringify({ operations: [] }),
      }),
      app.request("/api/v1/sync/pull"),
      app.request("/api/v1/sync/status"),
      app.request("/api/v1/sync/conflicts"),
      app.request(`/api/v1/sync/conflicts/${conflictId}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
        body: JSON.stringify({ choice: "keep_server", expectedServerRevision: 1 }),
      }),
    ];

    for (const p of calls) {
      const res = await p;
      expect(res.status).toBe(401);
      const body = ErrorEnvelopeSchema.parse(await res.json());
      expect(body.error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("returns 404 for POST /api/v1/sync/ack (Gate 0 A2)", async () => {
    const stores = createInMemoryStores();
    const app = setupApp(stores);
    const { cookieHeader, csrfToken } = await signIn(app);

    const res = await app.request("/api/v1/sync/ack", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ cursor: "abc" }),
    });
    expect(res.status).toBe(404);
    const body = ErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("returns 403 CSRF_REJECTED on POST /sync/push and POST /sync/conflicts/:id/resolve without CSRF token", async () => {
    const stores = createInMemoryStores();
    const app = setupApp(stores);
    const { cookieHeader } = await signIn(app);

    const pushRes = await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ operations: [] }),
    });
    expect(pushRes.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await pushRes.json()).error.code).toBe("CSRF_REJECTED");

    const resolveRes = await app.request(`/api/v1/sync/conflicts/${randomUUID()}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ choice: "keep_server", expectedServerRevision: 1 }),
    });
    expect(resolveRes.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await resolveRes.json()).error.code).toBe("CSRF_REJECTED");
  });

  it("returns 413 when POST /api/v1/sync/push payload exceeds 1 MiB", async () => {
    const stores = createInMemoryStores();
    const app = setupApp(stores);
    const { cookieHeader, csrfToken } = await signIn(app);

    const oversizedBody = JSON.stringify({
      operations: [],
      padding: "x".repeat(1024 * 1024 + 100),
    });

    const res = await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: oversizedBody,
    });
    expect(res.status).toBe(413);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("returns 503 CONFIG_UNAVAILABLE when MONGODB_URI is unset", async () => {
    const stores = createInMemoryStores();
    const app = createApp({
      config: {
        nodeEnv: "test",
        webOrigin: WEB_ORIGIN,
        apiBaseUrl: "http://localhost:3001",
        sessionSecret: SESSION_SECRET,
        googleClientId: "test-client-id",
        isSecureCookies: false,
        mongodbUri: undefined,
      },
      userRepo: stores.userRepo,
      identityRepo: stores.identityRepo,
      sessionRepo: stores.sessionRepo,
      verifier: stores.verifier,
      tokenService: stores.tokenService,
    });
    const { cookieHeader } = await signIn(app);

    const res = await app.request("/api/v1/sync/status", {
      headers: { Cookie: cookieHeader },
    });
    expect(res.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("handles duplicate retries idempotently and merges independent multi-device annotations", async () => {
    const nowRef = { value: new Date("2026-04-01T12:00:00.000Z") };
    const stores = createInMemoryStores();
    const app = setupApp(stores, nowRef);
    const { userId, cookieHeader, csrfToken } = await signIn(app);
    const bookId = randomUUID();
    seedBook(stores, userId, bookId);

    const opA = {
      operationId: randomUUID(),
      deviceId: "device-a",
      sequence: 1,
      entityType: "annotation" as const,
      entityPublicId: randomUUID(),
      operationType: "create" as const,
      baseRevision: null,
      payload: {
        bookId,
        type: "highlight",
        selectedText: "Alpha",
        note: "From device A",
        color: "yellow",
        location: { kind: "epub_cfi", cfi: "epubcfi(/6/2!/4/2)" },
      },
      createdAt: "2026-04-01T12:00:00.000Z",
    };

    const push1 = await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ operations: [opA] }),
    });
    expect(push1.status).toBe(200);
    const body1 = SyncPushResponseEnvelopeSchema.parse(await push1.json());
    expect(body1.data.results[0]?.status).toBe("applied");
    expect(body1.data.results[0]?.serverRevision).toBe(1);

    // Retry same operationId -> duplicate, zero duplicate rows
    const retry = await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ operations: [opA] }),
    });
    expect(retry.status).toBe(200);
    const retryBody = SyncPushResponseEnvelopeSchema.parse(await retry.json());
    expect(retryBody.data.results[0]?.status).toBe("duplicate");
    expect(stores.annotationsByKey.size).toBe(1);

    // Device B creates independent annotation
    nowRef.value = new Date("2026-04-01T12:05:00.000Z");
    const opB = {
      operationId: randomUUID(),
      deviceId: "device-b",
      sequence: 1,
      entityType: "annotation" as const,
      entityPublicId: randomUUID(),
      operationType: "create" as const,
      baseRevision: null,
      payload: {
        bookId,
        type: "note",
        note: "From device B",
        color: "blue",
        location: { kind: "pdf_page", page: 5 },
      },
      createdAt: "2026-04-01T12:05:00.000Z",
    };

    const pushB = await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ operations: [opB] }),
    });
    expect(pushB.status).toBe(200);
    expect(SyncPushResponseEnvelopeSchema.parse(await pushB.json()).data.results[0]?.status).toBe(
      "applied",
    );
    expect(stores.annotationsByKey.size).toBe(2);

    // Pull strips ownerId / _id / schemaVersion
    const pullRes = await app.request("/api/v1/sync/pull?limit=50", {
      headers: { Cookie: cookieHeader },
    });
    expect(pullRes.status).toBe(200);
    const pullBody = SyncPullResponseEnvelopeSchema.parse(await pullRes.json());
    const annotationItems = pullBody.data.items.filter((i) => i.entityType === "annotation");
    expect(annotationItems).toHaveLength(2);
    for (const item of annotationItems) {
      expect(item.data).not.toHaveProperty("ownerId");
      expect(item.data).not.toHaveProperty("_id");
      expect(item.data).not.toHaveProperty("schemaVersion");
    }
    expect(pullBody.data.nextCursor).toBeTruthy();
  });

  it("preserves both versions on same-note conflict, rejects stale resolve with 409, and resolves cleanly", async () => {
    const stores = createInMemoryStores();
    const app = setupApp(stores);
    const { userId, cookieHeader, csrfToken } = await signIn(app);
    const bookId = randomUUID();
    const annId = randomUUID();
    seedBook(stores, userId, bookId);

    // Create initial annotation (rev 1)
    await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        operations: [
          {
            operationId: randomUUID(),
            deviceId: "device-a",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: annId,
            operationType: "create",
            baseRevision: null,
            payload: {
              bookId,
              type: "note",
              note: "Initial note",
              location: { kind: "pdf_page", page: 1 },
            },
            createdAt: "2026-04-01T12:00:00.000Z",
          },
        ],
      }),
    });

    // Device A updates to rev 2
    await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        operations: [
          {
            operationId: randomUUID(),
            deviceId: "device-a",
            sequence: 2,
            entityType: "annotation",
            entityPublicId: annId,
            operationType: "update",
            baseRevision: 1,
            payload: { note: "Server edit from A" },
            createdAt: "2026-04-01T12:01:00.000Z",
          },
        ],
      }),
    });

    // Device B pushes stale baseRevision 1 -> conflict
    const conflictPush = await app.request("/api/v1/sync/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        operations: [
          {
            operationId: randomUUID(),
            deviceId: "device-b",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: annId,
            operationType: "update",
            baseRevision: 1,
            payload: { note: "Offline edit from B" },
            createdAt: "2026-04-01T12:02:00.000Z",
          },
        ],
      }),
    });
    expect(conflictPush.status).toBe(200);
    const conflictPushBody = SyncPushResponseEnvelopeSchema.parse(await conflictPush.json());
    expect(conflictPushBody.data.results[0]?.status).toBe("conflict");
    const conflictId = conflictPushBody.data.results[0]?.conflictId;
    expect(conflictId).toBeTruthy();

    // Status reflects 1 open conflict
    const statusBefore = await app.request("/api/v1/sync/status", {
      headers: { Cookie: cookieHeader },
    });
    expect(statusBefore.status).toBe(200);
    const statusBeforeBody = SyncStatusResponseEnvelopeSchema.parse(await statusBefore.json());
    expect(statusBeforeBody.data.openConflictCount).toBe(1);
    expect(statusBeforeBody.data.lastAppliedAt).toBeTruthy();

    // List conflicts returns both versions cleanly stripped
    const listRes = await app.request("/api/v1/sync/conflicts?status=open", {
      headers: { Cookie: cookieHeader },
    });
    expect(listRes.status).toBe(200);
    const listBody = SyncConflictListEnvelopeSchema.parse(await listRes.json());
    expect(listBody.data).toHaveLength(1);
    expect(listBody.data[0]?.serverSnapshot).toMatchObject({ note: "Server edit from A" });
    expect(listBody.data[0]?.clientPayload).toMatchObject({ note: "Offline edit from B" });
    expect(listBody.data[0]).not.toHaveProperty("ownerId");
    expect(listBody.data[0]).not.toHaveProperty("schemaVersion");

    // Stale expectedServerRevision -> 409
    const staleRes = await app.request(`/api/v1/sync/conflicts/${conflictId}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        choice: "manual_merge",
        expectedServerRevision: 1,
        mergedPayload: { note: "Merged A + B" },
      }),
    });
    expect(staleRes.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await staleRes.json()).error.code).toBe("CONFLICT");

    // Valid resolve round-trip with expectedServerRevision = 2
    const resolveRes = await app.request(`/api/v1/sync/conflicts/${conflictId}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        choice: "manual_merge",
        expectedServerRevision: 2,
        mergedPayload: { note: "Merged A + B" },
      }),
    });
    expect(resolveRes.status).toBe(200);
    const resolvedBody = SyncConflictResolveEnvelopeSchema.parse(await resolveRes.json());
    expect(resolvedBody.data.status).toBe("resolved");
    expect(resolvedBody.data.resolution).toBe("manual_merge");
    expect(stores.annotationsByKey.get(`${userId}:${annId}`)?.note).toBe("Merged A + B");
    expect(stores.annotationsByKey.get(`${userId}:${annId}`)?.revision).toBe(3);

    // Status reflects 0 open conflicts
    const statusAfter = await app.request("/api/v1/sync/status", {
      headers: { Cookie: cookieHeader },
    });
    expect(
      SyncStatusResponseEnvelopeSchema.parse(await statusAfter.json()).data.openConflictCount,
    ).toBe(0);
  });
});
