import { randomBytes, randomUUID } from "node:crypto";
import type {
  BookRepository,
  DriveBookSourceRepository,
  DriveCredentialRepository,
  ExternalIdentityRepository,
  GoogleDriveProvider,
  GoogleIdTokenVerifier,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  BookEnvelopeSchema,
  DRIVE_FILE_SCOPE,
  DRIVE_PROVIDER,
  DriveConnectResponseEnvelopeSchema,
  DriveDeleteFileEnvelopeSchema,
  DriveDisconnectEnvelopeSchema,
  DriveDownloadTicketEnvelopeSchema,
  DriveFolderEnsureEnvelopeSchema,
  DriveStatusEnvelopeSchema,
  DriveUploadEnvelopeSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import type {
  BookRecord,
  DriveCredentialRecord,
  ExternalIdentityRecord,
  SessionRecord,
  UserRecord,
} from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { CSRF_COOKIE_INSECURE, generateOpaqueToken, hashSessionToken } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const SESSION_SECRET = "test-session-secret-with-at-least-32-chars!";
const TEST_ENCRYPTION_KEY_B64 = randomBytes(32).toString("base64");
const FAKE_GOOGLE_ACCESS_TOKEN = "ya29.super-secret-google-access-token-NEVER-LEAK";
const FAKE_GOOGLE_REFRESH_TOKEN = "1//super-secret-google-refresh-token-NEVER-LEAK";

function assertNoGoogleTokenLeak(text: string) {
  expect(text).not.toContain(FAKE_GOOGLE_ACCESS_TOKEN);
  expect(text).not.toContain(FAKE_GOOGLE_REFRESH_TOKEN);
  expect(text).not.toContain("encryptedRefreshToken");
  expect(text).not.toContain("ciphertext");
  expect(text).not.toContain("authTag");
}

function createInMemoryStores() {
  const usersById = new Map<string, UserRecord>();
  const identitiesByKey = new Map<string, ExternalIdentityRecord>();
  const sessionsById = new Map<string, SessionRecord>();
  const booksByKey = new Map<string, BookRecord>();
  const driveCredsByKey = new Map<string, DriveCredentialRecord>();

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
      const items = [...booksByKey.values()].filter((b) => b.ownerId === ownerId);
      return { items, nextCursor: null };
    },
    async findByPublicId(ownerId, bookId) {
      return booksByKey.get(ownerKey(ownerId, bookId)) ?? null;
    },
    async create(book) {
      booksByKey.set(ownerKey(book.ownerId, book.publicId), book);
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

  const driveBookSourceRepo: DriveBookSourceRepository = {
    async updateSources(ownerId, bookId, sources, updatedAt) {
      const key = ownerKey(ownerId, bookId);
      const existing = booksByKey.get(key);
      if (!existing) return null;
      const next: BookRecord = { ...existing, sources: [...sources], updatedAt };
      booksByKey.set(key, next);
      return next;
    },
  };

  const driveCredentialRepo: DriveCredentialRepository = {
    async findByUserProvider(userId, provider) {
      return driveCredsByKey.get(ownerKey(userId, provider)) ?? null;
    },
    async upsertConnected(input) {
      const record: DriveCredentialRecord = {
        userId: input.userId,
        provider: input.provider,
        encryptedRefreshToken: input.encryptedRefreshToken,
        grantedScopes: [...input.grantedScopes],
        status: "connected",
        connectedAt: input.connectedAt,
        updatedAt: input.updatedAt,
        revocationAttempts: 0,
        schemaVersion: input.schemaVersion,
      };
      driveCredsByKey.set(ownerKey(input.userId, input.provider), record);
      return record;
    },
    async updateFolders(userId, provider, folders) {
      const key = ownerKey(userId, provider);
      const existing = driveCredsByKey.get(key);
      if (!existing) return null;
      const next: DriveCredentialRecord = {
        ...existing,
        lectorFolderId: folders.lectorFolderId,
        lectorBooksFolderId: folders.lectorBooksFolderId,
        updatedAt: folders.updatedAt,
      };
      driveCredsByKey.set(key, next);
      return next;
    },
    async touchLastUsed(userId, provider, usedAt) {
      const key = ownerKey(userId, provider);
      const existing = driveCredsByKey.get(key);
      if (!existing) return;
      driveCredsByKey.set(key, { ...existing, lastUsedAt: usedAt, updatedAt: usedAt });
    },
    async markRevocationPending(userId, provider, requestedAt, errorCode) {
      const key = ownerKey(userId, provider);
      const existing = driveCredsByKey.get(key);
      if (!existing) return null;
      const next: DriveCredentialRecord = {
        ...existing,
        status: "revocation_pending",
        revocationRequestedAt: requestedAt,
        updatedAt: requestedAt,
        ...(errorCode !== undefined ? { lastRevocationErrorCode: errorCode } : {}),
      };
      driveCredsByKey.set(key, next);
      return next;
    },
    async incrementRevocationAttempt(userId, provider, attemptedAt, errorCode) {
      const key = ownerKey(userId, provider);
      const existing = driveCredsByKey.get(key);
      if (!existing) return null;
      const next: DriveCredentialRecord = {
        ...existing,
        status: "revocation_pending",
        revocationAttempts: existing.revocationAttempts + 1,
        lastRevocationErrorCode: errorCode,
        updatedAt: attemptedAt,
      };
      driveCredsByKey.set(key, next);
      return next;
    },
    async markError(userId, provider, updatedAt, errorCode) {
      const key = ownerKey(userId, provider);
      const existing = driveCredsByKey.get(key);
      if (!existing) return null;
      const next: DriveCredentialRecord = {
        ...existing,
        status: "error",
        lastErrorCode: errorCode,
        updatedAt,
      };
      driveCredsByKey.set(key, next);
      return next;
    },
    async deleteByUserProvider(userId, provider) {
      return driveCredsByKey.delete(ownerKey(userId, provider));
    },
    async listPendingRevocations(limit) {
      return [...driveCredsByKey.values()]
        .filter((r) => r.status === "revocation_pending")
        .slice(0, limit);
    },
  };

  return {
    userRepo,
    identityRepo,
    sessionRepo,
    bookRepo,
    driveBookSourceRepo,
    driveCredentialRepo,
    driveCredsByKey,
    booksByKey,
  };
}

function createTestHarness(options?: {
  driveConfigured?: boolean;
  clockNow?: () => Date;
  driveProviderOverrides?: Partial<GoogleDriveProvider>;
}) {
  const stores = createInMemoryStores();
  const tokenService: SessionTokenService = {
    generateRawToken: () => generateOpaqueToken(),
    hashToken: (raw) => hashSessionToken(raw, SESSION_SECRET),
  };

  const verifier: GoogleIdTokenVerifier = {
    async verify(idToken) {
      if (idToken === "alice-token") {
        return {
          subject: "google-sub-alice",
          email: "alice@example.com",
          emailVerified: true,
          displayName: "Alice",
        };
      }
      if (idToken === "bob-token") {
        return {
          subject: "google-sub-bob",
          email: "bob@example.com",
          emailVerified: true,
          displayName: "Bob",
        };
      }
      throw new Error("invalid token");
    },
  };

  const defaultProvider: GoogleDriveProvider = {
    buildAuthUrl: ({ state }) =>
      `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}&scope=${encodeURIComponent(DRIVE_FILE_SCOPE)}`,
    exchangeCode: vi.fn(async () => ({
      accessToken: FAKE_GOOGLE_ACCESS_TOKEN,
      refreshToken: FAKE_GOOGLE_REFRESH_TOKEN,
      grantedScopes: [DRIVE_FILE_SCOPE],
      expiresInSeconds: 3600,
    })),
    refreshAccessToken: vi.fn(async () => ({
      accessToken: FAKE_GOOGLE_ACCESS_TOKEN,
      expiresInSeconds: 3600,
    })),
    revokeToken: vi.fn(async () => ({ revoked: true, alreadyRevoked: false })),
    ensureFolder: vi.fn(async () => ({
      rootFolderId: "root-folder-1",
      booksFolderId: "books-folder-1",
      created: true,
    })),
    getFileMetadata: vi.fn(async (_accessToken, fileId) => ({
      id: fileId,
      name: "Dune.epub",
      mimeType: "application/epub+zip",
      sizeBytes: 1234,
      revisionId: "rev-1",
      trashed: false,
    })),
    downloadFileStream: vi.fn(async () => {
      const payload = new TextEncoder().encode("PK\x03\x04fake-epub-binary-content");
      return {
        stream: (async function* () {
          yield payload;
        })(),
        contentType: "application/epub+zip",
        contentLength: payload.byteLength,
      };
    }),
    uploadFile: vi.fn(async () => ({
      fileId: "managed-drive-file-1",
      revisionId: "rev-upload-1",
      sizeBytes: 12,
      mimeType: "application/epub+zip",
    })),
    deleteFile: vi.fn(async () => undefined),
    ...options?.driveProviderOverrides,
  };

  const configured = options?.driveConfigured ?? true;
  const app = createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      apiBaseUrl: "http://localhost:3001",
      sessionSecret: SESSION_SECRET,
      googleClientId: configured ? "test-client-id" : undefined,
      googleClientSecret: configured ? "test-client-secret" : undefined,
      googleDriveRedirectUri: configured
        ? "http://localhost:5173/integrations/google-drive/callback"
        : undefined,
      driveTokenEncryptionKey: configured ? TEST_ENCRYPTION_KEY_B64 : undefined,
      isSecureCookies: false,
    },
    verifier,
    userRepo: stores.userRepo,
    identityRepo: stores.identityRepo,
    sessionRepo: stores.sessionRepo,
    bookRepo: stores.bookRepo,
    driveBookSourceRepo: configured ? stores.driveBookSourceRepo : undefined,
    driveCredentialRepo: configured ? stores.driveCredentialRepo : undefined,
    driveProvider: configured ? defaultProvider : undefined,
    tokenService,
    clock: options?.clockNow ? { now: options.clockNow } : undefined,
  });

  async function signIn(idToken: "alice-token" | "bob-token") {
    const res = await app.request("/api/v1/auth/google", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: WEB_ORIGIN,
      },
      body: JSON.stringify({ idToken, platform: "web" }),
    });
    expect(res.status).toBe(200);
    const body = AuthenticatedSessionEnvelopeSchema.parse(await res.json());
    const setCookies = res.headers.getSetCookie();
    const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
    const csrfToken = body.data.csrfToken ?? "";
    return {
      userId: body.data.user.id,
      cookieHeader,
      csrfToken,
      authHeaders: {
        cookie: cookieHeader,
        origin: WEB_ORIGIN,
        "x-csrf-token": csrfToken,
      },
    };
  }

  async function connectDriveFor(session: Awaited<ReturnType<typeof signIn>>) {
    const beginRes = await app.request("/api/v1/integrations/google-drive/connect", {
      method: "POST",
      headers: { ...session.authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ mode: "begin", returnPath: "/settings" }),
    });
    expect(beginRes.status).toBe(200);
    const beginText = await beginRes.text();
    assertNoGoogleTokenLeak(beginText);
    const beginBody = DriveConnectResponseEnvelopeSchema.parse(JSON.parse(beginText));
    if (beginBody.data.mode !== "begin") throw new Error("expected begin mode");

    const completeRes = await app.request("/api/v1/integrations/google-drive/connect", {
      method: "POST",
      headers: { ...session.authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        mode: "complete",
        code: "auth-code-123",
        state: beginBody.data.state,
      }),
    });
    expect(completeRes.status).toBe(200);
    const completeText = await completeRes.text();
    assertNoGoogleTokenLeak(completeText);
    return DriveConnectResponseEnvelopeSchema.parse(JSON.parse(completeText));
  }

  return { app, stores, defaultProvider, signIn, connectDriveFor };
}

describe("Google Drive API routes", () => {
  it("returns 401 when unauthenticated", async () => {
    const { app } = createTestHarness();
    const res = await app.request("/api/v1/integrations/google-drive/status");
    expect(res.status).toBe(401);
    const body = ErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 403 CSRF_REJECTED on mutating requests missing CSRF token", async () => {
    const { app, signIn } = createTestHarness();
    const alice = await signIn("alice-token");

    const res = await app.request("/api/v1/integrations/google-drive/connect", {
      method: "POST",
      headers: {
        cookie: alice.cookieHeader.replace(new RegExp(`${CSRF_COOKIE_INSECURE}=[^;]+;?`), ""),
        origin: WEB_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({ mode: "begin" }),
    });
    expect(res.status).toBe(403);
    const body = ErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe("CSRF_REJECTED");
  });

  it("returns 503 CONFIG_UNAVAILABLE when Drive env is unconfigured", async () => {
    const { app, signIn } = createTestHarness({ driveConfigured: false });
    const alice = await signIn("alice-token");

    const res = await app.request("/api/v1/integrations/google-drive/status", {
      headers: { cookie: alice.cookieHeader },
    });
    expect(res.status).toBe(503);
    const body = ErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("rejects non-drive.file scope with 403 DRIVE_SCOPE_DENIED", async () => {
    const { app, signIn } = createTestHarness({
      driveProviderOverrides: {
        exchangeCode: vi.fn(async () => ({
          accessToken: FAKE_GOOGLE_ACCESS_TOKEN,
          refreshToken: FAKE_GOOGLE_REFRESH_TOKEN,
          grantedScopes: ["https://www.googleapis.com/auth/drive"],
          expiresInSeconds: 3600,
        })),
      },
    });
    const alice = await signIn("alice-token");

    const beginRes = await app.request("/api/v1/integrations/google-drive/connect", {
      method: "POST",
      headers: { ...alice.authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ mode: "begin" }),
    });
    expect(beginRes.headers.get("cache-control")).toBe("private, no-store");
    expect(beginRes.headers.get("pragma")).toBe("no-cache");
    expect(beginRes.headers.get("vary")).toContain("Cookie");
    const beginBody = DriveConnectResponseEnvelopeSchema.parse(await beginRes.json());
    if (beginBody.data.mode !== "begin") throw new Error("expected begin mode");

    const completeRes = await app.request("/api/v1/integrations/google-drive/connect", {
      method: "POST",
      headers: { ...alice.authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        mode: "complete",
        code: "code-broad-scope",
        state: beginBody.data.state,
      }),
    });
    expect(completeRes.status).toBe(403);
    const text = await completeRes.text();
    assertNoGoogleTokenLeak(text);
    const body = ErrorEnvelopeSchema.parse(JSON.parse(text));
    expect(body.error.code).toBe("DRIVE_SCOPE_DENIED");
  });

  it("connects, reports status, ensures folder, imports file, issues ticket, and streams bytes with no token leaks", async () => {
    const { app, signIn, connectDriveFor } = createTestHarness();
    const alice = await signIn("alice-token");

    const connected = await connectDriveFor(alice);
    expect(connected.data.mode).toBe("complete");
    if (connected.data.mode === "complete") {
      expect(connected.data.connection.status).toBe("connected");
      expect(connected.data.connection.hasRequiredScope).toBe(true);
      expect(connected.data.connection.scopes).toEqual([DRIVE_FILE_SCOPE]);
    }

    const statusRes = await app.request("/api/v1/integrations/google-drive/status", {
      headers: { cookie: alice.cookieHeader },
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get("cache-control")).toBe("private, no-store");
    expect(statusRes.headers.get("pragma")).toBe("no-cache");
    expect(statusRes.headers.get("vary")).toContain("Cookie");
    const statusText = await statusRes.text();
    assertNoGoogleTokenLeak(statusText);
    const statusBody = DriveStatusEnvelopeSchema.parse(JSON.parse(statusText));
    expect(statusBody.data.provider).toBe(DRIVE_PROVIDER);
    expect(statusBody.data.status).toBe("connected");

    const folderRes = await app.request("/api/v1/integrations/google-drive/folder/ensure", {
      method: "POST",
      headers: alice.authHeaders,
    });
    expect(folderRes.status).toBe(200);
    const folderBody = DriveFolderEnsureEnvelopeSchema.parse(await folderRes.json());
    expect(folderBody.data).toEqual({
      rootFolderId: "root-folder-1",
      booksFolderId: "books-folder-1",
      created: true,
    });

    const importRes = await app.request("/api/v1/integrations/google-drive/imports", {
      method: "POST",
      headers: { ...alice.authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        driveFileId: "picked-file-1",
        fileName: "Dune.epub",
        mimeType: "application/epub+zip",
        sizeBytes: 1234,
      }),
    });
    expect(importRes.status).toBe(201);
    const importText = await importRes.text();
    assertNoGoogleTokenLeak(importText);
    const importedBook = BookEnvelopeSchema.parse(JSON.parse(importText));
    expect(importedBook.data.sources[0]?.driveFileId).toBe("picked-file-1");
    expect(importedBook.data.sources[0]?.isLectorManaged).toBe(false);

    const ticketRes = await app.request(
      `/api/v1/integrations/google-drive/books/${importedBook.data.publicId}/download-ticket`,
      {
        method: "POST",
        headers: alice.authHeaders,
      },
    );
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.headers.get("cache-control")).toBe("private, no-store");
    expect(ticketRes.headers.get("pragma")).toBe("no-cache");
    expect(ticketRes.headers.get("vary")).toContain("Cookie");
    const ticketText = await ticketRes.text();
    assertNoGoogleTokenLeak(ticketText);
    const ticketBody = DriveDownloadTicketEnvelopeSchema.parse(JSON.parse(ticketText));
    expect(ticketBody.data.downloadPath).toBe(
      `/api/v1/integrations/google-drive/downloads/${ticketBody.data.ticket}`,
    );

    const streamRes = await app.request(ticketBody.data.downloadPath, {
      headers: { cookie: alice.cookieHeader },
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("cache-control")).toBe("private, no-store");
    expect(streamRes.headers.get("pragma")).toBe("no-cache");
    expect(streamRes.headers.get("vary")).toContain("Cookie");
    expect(streamRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(streamRes.headers.get("content-type")).toBe("application/epub+zip");
    const streamedText = await streamRes.text();
    expect(streamedText).toBe("PK\x03\x04fake-epub-binary-content");
    assertNoGoogleTokenLeak(streamedText);
  });

  it("rejects cross-user and expired download tickets with 403", async () => {
    let now = new Date("2026-12-27T12:00:00Z");
    const { app, signIn, connectDriveFor } = createTestHarness({ clockNow: () => now });
    const alice = await signIn("alice-token");
    const bob = await signIn("bob-token");
    await connectDriveFor(alice);

    const importRes = await app.request("/api/v1/integrations/google-drive/imports", {
      method: "POST",
      headers: { ...alice.authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        driveFileId: "alice-file-1",
        fileName: "Secret.epub",
        mimeType: "application/epub+zip",
      }),
    });
    const book = BookEnvelopeSchema.parse(await importRes.json()).data;

    const ticketRes = await app.request(
      `/api/v1/integrations/google-drive/books/${book.publicId}/download-ticket`,
      { method: "POST", headers: alice.authHeaders },
    );
    const ticket = DriveDownloadTicketEnvelopeSchema.parse(await ticketRes.json()).data;

    // Cross-user attempt by Bob
    const bobRes = await app.request(ticket.downloadPath, {
      headers: { cookie: bob.cookieHeader },
    });
    expect(bobRes.status).toBe(403);

    // Expired ticket attempt by Alice
    now = new Date("2026-12-27T12:10:00Z");
    const expiredRes = await app.request(ticket.downloadPath, {
      headers: { cookie: alice.cookieHeader },
    });
    expect(expiredRes.status).toBe(403);
  });

  it("uploads binary marking isLectorManaged: true and allows confirmed delete only for managed files", async () => {
    const { app, stores, signIn, connectDriveFor } = createTestHarness();
    const alice = await signIn("alice-token");
    await connectDriveFor(alice);

    // Seed a book for Alice with an unmanaged Picker source
    const bookId = randomUUID();
    stores.booksByKey.set(`${alice.userId}:${bookId}`, {
      publicId: bookId,
      ownerId: alice.userId,
      title: "Managed Test Book",
      authors: [],
      format: "epub",
      sources: [
        {
          kind: "google_drive",
          driveFileId: "unmanaged-file-1",
          isLectorManaged: false,
          importedAt: new Date("2026-12-27T10:00:00Z"),
        },
      ],
      status: "want_to_read",
      createdAt: new Date("2026-12-27T10:00:00Z"),
      updatedAt: new Date("2026-12-27T10:00:00Z"),
      schemaVersion: 1,
    });

    // Reject deleting non-managed file
    const deleteUnmanagedRes = await app.request(
      "/api/v1/integrations/google-drive/files/unmanaged-file-1",
      {
        method: "DELETE",
        headers: { ...alice.authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true }),
      },
    );
    expect(deleteUnmanagedRes.status).toBe(403);
    const unmanagedErr = ErrorEnvelopeSchema.parse(await deleteUnmanagedRes.json());
    expect(unmanagedErr.error.code).toBe("FORBIDDEN_MANAGED_ONLY");

    // Upload binary -> marks isLectorManaged: true
    const form = new FormData();
    form.append(
      "file",
      new File([new Uint8Array([1, 2, 3, 4])], "book.epub", { type: "application/epub+zip" }),
    );
    const uploadRes = await app.request(
      `/api/v1/integrations/google-drive/books/${bookId}/upload`,
      {
        method: "POST",
        headers: alice.authHeaders,
        body: form,
      },
    );
    expect(uploadRes.status).toBe(200);
    const uploadText = await uploadRes.text();
    assertNoGoogleTokenLeak(uploadText);
    const uploadBody = DriveUploadEnvelopeSchema.parse(JSON.parse(uploadText));
    expect(uploadBody.data.isLectorManaged).toBe(true);
    expect(uploadBody.data.driveFileId).toBe("managed-drive-file-1");

    // Reject missing/false confirmation
    const unconfirmedRes = await app.request(
      "/api/v1/integrations/google-drive/files/managed-drive-file-1",
      {
        method: "DELETE",
        headers: { ...alice.authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ confirmed: false }),
      },
    );
    expect(unconfirmedRes.status).toBe(400);

    // Delete managed file with confirmed: true
    const deleteRes = await app.request(
      "/api/v1/integrations/google-drive/files/managed-drive-file-1",
      {
        method: "DELETE",
        headers: { ...alice.authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true }),
      },
    );
    expect(deleteRes.status).toBe(200);
    const deleteBody = DriveDeleteFileEnvelopeSchema.parse(await deleteRes.json());
    expect(deleteBody.data).toEqual({
      driveFileId: "managed-drive-file-1",
      deleted: true,
      isLectorManaged: true,
    });
  });

  it("disconnects immediately and sets revocation_pending when remote revoke fails", async () => {
    const { app, stores, signIn, connectDriveFor } = createTestHarness({
      driveProviderOverrides: {
        revokeToken: vi.fn(async () => ({ revoked: false, errorCode: "UPSTREAM_503" })),
      },
    });
    const alice = await signIn("alice-token");
    await connectDriveFor(alice);

    const res = await app.request("/api/v1/integrations/google-drive/connection", {
      method: "DELETE",
      headers: alice.authHeaders,
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    assertNoGoogleTokenLeak(text);
    const body = DriveDisconnectEnvelopeSchema.parse(JSON.parse(text));
    expect(body.data).toEqual({
      status: "revocation_pending",
      remoteRevoked: false,
      credentialsDeleted: false,
      revocationPending: true,
    });

    const stored = stores.driveCredsByKey.get(`${alice.userId}:${DRIVE_PROVIDER}`);
    expect(stored?.status).toBe("revocation_pending");
  });

  it("deletes credentials on disconnect when remote revoke succeeds", async () => {
    const { app, stores, signIn, connectDriveFor } = createTestHarness();
    const alice = await signIn("alice-token");
    await connectDriveFor(alice);

    const res = await app.request("/api/v1/integrations/google-drive/connection", {
      method: "DELETE",
      headers: alice.authHeaders,
    });
    expect(res.status).toBe(200);
    const body = DriveDisconnectEnvelopeSchema.parse(await res.json());
    expect(body.data).toEqual({
      status: "disconnected",
      remoteRevoked: true,
      credentialsDeleted: true,
      revocationPending: false,
    });

    expect(stores.driveCredsByKey.get(`${alice.userId}:${DRIVE_PROVIDER}`)).toBeUndefined();
  });

  it("redirects GET OAuth callback cleanly to webOrigin/drive without requiring session", async () => {
    const { app } = createTestHarness();

    const okRes = await app.request(
      "/api/v1/integrations/google-drive/callback?code=auth-code-1&state=signed-state-1",
      { method: "GET", redirect: "manual" },
    );
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get("location")).toBe(
      "http://localhost:5173/drive?drive_code=auth-code-1&drive_state=signed-state-1",
    );
    expect(okRes.headers.get("cache-control")).toBe("private, no-store");
    expect(okRes.headers.get("pragma")).toBe("no-cache");
    expect(okRes.headers.get("vary")).toContain("Cookie");

    const deniedRes = await app.request(
      "/api/v1/integrations/google-drive/callback?error=access_denied",
      { method: "GET", redirect: "manual" },
    );
    expect(deniedRes.status).toBe(302);
    expect(deniedRes.headers.get("location")).toBe(
      "http://localhost:5173/drive?drive_error=access_denied",
    );
    expect(deniedRes.headers.get("cache-control")).toBe("private, no-store");
    expect(deniedRes.headers.get("pragma")).toBe("no-cache");
    expect(deniedRes.headers.get("vary")).toContain("Cookie");

    const missingRes = await app.request("/api/v1/integrations/google-drive/callback", {
      method: "GET",
      redirect: "manual",
    });
    expect(missingRes.status).toBe(302);
    expect(missingRes.headers.get("location")).toBe(
      "http://localhost:5173/drive?drive_error=missing_code",
    );
    expect(missingRes.headers.get("cache-control")).toBe("private, no-store");
    expect(missingRes.headers.get("pragma")).toBe("no-cache");
    expect(missingRes.headers.get("vary")).toContain("Cookie");
  });

  it("rejects oversized Drive uploads pre-buffer with 413 PAYLOAD_TOO_LARGE ErrorEnvelope", async () => {
    const { app, stores, signIn, connectDriveFor } = createTestHarness();
    const alice = await signIn("alice-token");
    await connectDriveFor(alice);
    const bookId = randomUUID();
    stores.booksByKey.set(`${alice.userId}:${bookId}`, {
      publicId: bookId,
      ownerId: alice.userId,
      title: "Large Book",
      authors: [],
      format: "epub",
      sources: [],
      status: "want_to_read",
      createdAt: new Date("2026-12-27T10:00:00Z"),
      updatedAt: new Date("2026-12-27T10:00:00Z"),
      schemaVersion: 1,
    });

    const res = await app.request(`/api/v1/integrations/google-drive/books/${bookId}/upload`, {
      method: "POST",
      headers: {
        ...alice.authHeaders,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(52 * 1024 * 1024),
      },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(res.status).toBe(413);
    const body = ErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });
});
