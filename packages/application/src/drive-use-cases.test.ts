import { describe, expect, it, vi } from "vitest";
import {
  DRIVE_FILE_SCOPE,
  DRIVE_MAX_BINARY_BYTES,
  DRIVE_PROVIDER_GOOGLE,
  type BookRecord,
  type BookSource,
  type DownloadTicketClaims,
  type DriveCredentialRecord,
  type DriveFolderInfo,
  type DriveProvider,
  type EncryptedTokenEnvelope,
  type PublicId,
} from "@lector/domain";
import type { Actor } from "./authz.js";
import type {
  DriveAccessTokenResult,
  DriveAuthUrlInput,
  DriveBookSourceRepository,
  DriveCredentialRepository,
  DriveDownloadOptions,
  DriveDownloadStreamResult,
  DriveDownloadTicketService,
  DriveDownloadTicketVerifyResult,
  DriveExchangeCodeInput,
  DriveFileMetadata,
  DriveOAuthStatePayload,
  DriveOAuthStateService,
  DriveOAuthStateVerifyResult,
  DriveRevokeResult,
  DriveTokenCipher,
  DriveTokenExchangeResult,
  DriveUploadedFileResult,
  DriveUploadFileInput,
  GoogleDriveProvider,
  UpdateDriveFoldersInput,
  UpsertConnectedDriveCredentialInput,
} from "./drive-ports.js";
import {
  beginDriveConnect,
  completeDriveConnect,
  createDriveDownloadTicket,
  deleteManagedDriveFile,
  disconnectDrive,
  ensureDriveFolder,
  getDriveStatus,
  importDriveFile,
  retryDriveRevocation,
  streamDriveDownload,
  uploadBookToDrive,
  type DriveUseCaseDeps,
} from "./drive-use-cases.js";
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "./errors.js";
import type {
  BookRepository,
  BookUpdatePatch,
  CursorPage,
  ListBooksOptions,
} from "./library-ports.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";

const RAW_REFRESH_TOKEN = "1//super-secret-refresh-token-value";
const RAW_ACCESS_TOKEN = "ya29.super-secret-access-token-value";

function makeActor(userId: PublicId = "user-a", sessionId: PublicId = "sess-a"): Actor {
  return { userId, sessionId, status: "active", platform: "web" };
}

class FakeClock implements Clock {
  private ms: number;
  constructor(iso = "2026-07-01T10:00:00.000Z") {
    this.ms = Date.parse(iso);
  }
  now(): Date {
    return new Date(this.ms);
  }
  advanceSeconds(seconds: number): void {
    this.ms += seconds * 1000;
  }
}

class FakeIdGenerator implements IdGenerator {
  private n = 0;
  generate(): PublicId {
    this.n += 1;
    return `id-${this.n}`;
  }
}

class FakeLogger implements LoggerPort {
  readonly events: Array<{
    level: string;
    event: string;
    meta?: Readonly<Record<string, unknown>>;
  }> = [];
  info(event: string, meta?: Readonly<Record<string, unknown>>): void {
    this.events.push(
      meta === undefined ? { level: "info", event } : { level: "info", event, meta },
    );
  }
  warn(event: string, meta?: Readonly<Record<string, unknown>>): void {
    this.events.push(
      meta === undefined ? { level: "warn", event } : { level: "warn", event, meta },
    );
  }
  error(event: string, meta?: Readonly<Record<string, unknown>>): void {
    this.events.push(
      meta === undefined ? { level: "error", event } : { level: "error", event, meta },
    );
  }
}

class FakeDriveCredentialRepo implements DriveCredentialRepository {
  readonly records = new Map<string, DriveCredentialRecord>();

  private key(userId: PublicId, provider: DriveProvider): string {
    return `${userId}:${provider}`;
  }

  async findByUserProvider(
    userId: PublicId,
    provider: DriveProvider,
  ): Promise<DriveCredentialRecord | null> {
    return this.records.get(this.key(userId, provider)) ?? null;
  }

  async upsertConnected(
    input: UpsertConnectedDriveCredentialInput,
  ): Promise<DriveCredentialRecord> {
    const rec: DriveCredentialRecord = {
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
    this.records.set(this.key(input.userId, input.provider), rec);
    return rec;
  }

  async updateFolders(
    userId: PublicId,
    provider: DriveProvider,
    folders: UpdateDriveFoldersInput,
  ): Promise<DriveCredentialRecord | null> {
    const existing = this.records.get(this.key(userId, provider));
    if (!existing) return null;
    const updated: DriveCredentialRecord = {
      ...existing,
      lectorFolderId: folders.lectorFolderId,
      lectorBooksFolderId: folders.lectorBooksFolderId,
      updatedAt: folders.updatedAt,
    };
    this.records.set(this.key(userId, provider), updated);
    return updated;
  }

  async touchLastUsed(userId: PublicId, provider: DriveProvider, usedAt: Date): Promise<void> {
    const existing = this.records.get(this.key(userId, provider));
    if (!existing) return;
    this.records.set(this.key(userId, provider), {
      ...existing,
      lastUsedAt: usedAt,
      updatedAt: usedAt,
    });
  }

  async markRevocationPending(
    userId: PublicId,
    provider: DriveProvider,
    requestedAt: Date,
    errorCode?: string | undefined,
  ): Promise<DriveCredentialRecord | null> {
    const existing = this.records.get(this.key(userId, provider));
    if (!existing) return null;
    const updated: DriveCredentialRecord = {
      ...existing,
      status: "revocation_pending",
      revocationRequestedAt: existing.revocationRequestedAt ?? requestedAt,
      updatedAt: requestedAt,
      ...(errorCode !== undefined ? { lastRevocationErrorCode: errorCode } : {}),
    };
    this.records.set(this.key(userId, provider), updated);
    return updated;
  }

  async incrementRevocationAttempt(
    userId: PublicId,
    provider: DriveProvider,
    attemptedAt: Date,
    errorCode: string,
  ): Promise<DriveCredentialRecord | null> {
    const existing = this.records.get(this.key(userId, provider));
    if (!existing) return null;
    const updated: DriveCredentialRecord = {
      ...existing,
      status: "revocation_pending",
      revocationAttempts: existing.revocationAttempts + 1,
      lastRevocationErrorCode: errorCode,
      updatedAt: attemptedAt,
    };
    this.records.set(this.key(userId, provider), updated);
    return updated;
  }

  async markError(
    userId: PublicId,
    provider: DriveProvider,
    updatedAt: Date,
    errorCode: string,
  ): Promise<DriveCredentialRecord | null> {
    const existing = this.records.get(this.key(userId, provider));
    if (!existing) return null;
    const updated: DriveCredentialRecord = {
      ...existing,
      status: "error",
      lastErrorCode: errorCode,
      updatedAt,
    };
    this.records.set(this.key(userId, provider), updated);
    return updated;
  }

  async deleteByUserProvider(userId: PublicId, provider: DriveProvider): Promise<boolean> {
    return this.records.delete(this.key(userId, provider));
  }

  async listPendingRevocations(limit: number): Promise<readonly DriveCredentialRecord[]> {
    return [...this.records.values()]
      .filter((r) => r.status === "revocation_pending")
      .slice(0, limit);
  }
}

class FakeBookRepo implements BookRepository, DriveBookSourceRepository {
  readonly books = new Map<string, BookRecord>();

  async listByOwner(
    ownerId: PublicId,
    options?: ListBooksOptions,
  ): Promise<CursorPage<BookRecord>> {
    const all = [...this.books.values()].filter((b) => b.ownerId === ownerId);
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 100);
    const startIndex = options?.cursor !== undefined ? Number(options.cursor) : 0;
    const items = all.slice(startIndex, startIndex + limit);
    const nextIndex = startIndex + items.length;
    const nextCursor = nextIndex < all.length ? String(nextIndex) : null;
    return { items, nextCursor };
  }

  async findByPublicId(ownerId: PublicId, bookId: PublicId): Promise<BookRecord | null> {
    const book = this.books.get(bookId);
    if (!book || book.ownerId !== ownerId) return null;
    return book;
  }

  async findByContentFingerprint(
    ownerId: PublicId,
    contentFingerprint: string,
  ): Promise<BookRecord | null> {
    const normalized = contentFingerprint.toLowerCase();
    for (const book of this.books.values()) {
      if (book.ownerId === ownerId && book.contentFingerprint?.toLowerCase() === normalized) {
        return book;
      }
    }
    return null;
  }

  async create(book: BookRecord): Promise<BookRecord> {
    this.books.set(book.publicId, book);
    return book;
  }

  async update(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookUpdatePatch,
  ): Promise<BookRecord | null> {
    const existing = await this.findByPublicId(ownerId, bookId);
    if (!existing) return null;
    const updated: BookRecord = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.authors !== undefined ? { authors: patch.authors } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.language !== undefined ? { language: patch.language } : {}),
      ...(patch.cover !== undefined ? { cover: patch.cover } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: patch.updatedAt,
    };
    this.books.set(bookId, updated);
    return updated;
  }

  async delete(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    const existing = await this.findByPublicId(ownerId, bookId);
    if (!existing) return false;
    return this.books.delete(bookId);
  }

  async updateSources(
    ownerId: PublicId,
    bookId: PublicId,
    sources: readonly BookSource[],
    updatedAt: Date,
  ): Promise<BookRecord | null> {
    const existing = await this.findByPublicId(ownerId, bookId);
    if (!existing) return null;
    const updated: BookRecord = { ...existing, sources: [...sources], updatedAt };
    this.books.set(bookId, updated);
    return updated;
  }
}

class FakeTokenCipher implements DriveTokenCipher {
  readonly activeKeyVersion = 1;
  encrypt(plaintext: string, aad: string): EncryptedTokenEnvelope {
    return {
      alg: "aes-256-gcm",
      keyVersion: this.activeKeyVersion,
      iv: "fake-iv",
      authTag: "fake-tag",
      ciphertext: `enc(${aad})::${plaintext}`,
    };
  }
  decrypt(envelope: EncryptedTokenEnvelope, aad: string): string {
    const prefix = `enc(${aad})::`;
    if (!envelope.ciphertext.startsWith(prefix)) {
      throw new Error("AAD mismatch");
    }
    return envelope.ciphertext.slice(prefix.length);
  }
}

class FakeOAuthStateService implements DriveOAuthStateService {
  private counter = 0;
  private readonly store = new Map<string, DriveOAuthStatePayload>();

  sign(payload: DriveOAuthStatePayload): string {
    this.counter += 1;
    const token = `state-${this.counter}`;
    this.store.set(token, payload);
    return token;
  }

  verify(token: string, expectedUserId: PublicId, now: Date): DriveOAuthStateVerifyResult {
    const payload = this.store.get(token);
    if (!payload) return { ok: false, reason: "Invalid OAuth state" };
    if (payload.userId !== expectedUserId)
      return { ok: false, reason: "OAuth state user mismatch" };
    if (Math.floor(now.getTime() / 1000) > payload.exp) {
      return { ok: false, reason: "OAuth state expired" };
    }
    return payload.returnPath !== undefined
      ? { ok: true, returnPath: payload.returnPath }
      : { ok: true };
  }
}

class FakeDownloadTicketService implements DriveDownloadTicketService {
  private counter = 0;
  private readonly store = new Map<string, DownloadTicketClaims>();

  sign(claims: DownloadTicketClaims): string {
    this.counter += 1;
    const token = `ticket-${this.counter}`;
    this.store.set(token, claims);
    return token;
  }

  verify(token: string, expectedUserId: PublicId, now: Date): DriveDownloadTicketVerifyResult {
    const claims = this.store.get(token);
    if (!claims) return { ok: false, reason: "Invalid download ticket" };
    if (claims.userId !== expectedUserId)
      return { ok: false, reason: "Download ticket user mismatch" };
    if (Math.floor(now.getTime() / 1000) > claims.exp) {
      return { ok: false, reason: "Download ticket expired" };
    }
    return {
      ok: true,
      bookId: claims.bookId,
      driveFileId: claims.driveFileId,
      exp: claims.exp,
      ...(claims.jti !== undefined ? { jti: claims.jti } : {}),
    };
  }
}

class FakeGoogleDriveProvider implements GoogleDriveProvider {
  lastAuthUrlInput: DriveAuthUrlInput | null = null;
  lastExchangeInput: DriveExchangeCodeInput | null = null;
  lastUploadInput: DriveUploadFileInput | null = null;
  deletedFileIds: string[] = [];

  exchangeResult: DriveTokenExchangeResult = {
    accessToken: RAW_ACCESS_TOKEN,
    refreshToken: RAW_REFRESH_TOKEN,
    grantedScopes: [DRIVE_FILE_SCOPE],
    expiresInSeconds: 3600,
  };
  accessTokenResult: DriveAccessTokenResult = {
    accessToken: RAW_ACCESS_TOKEN,
    expiresInSeconds: 3600,
  };
  revokeResult: DriveRevokeResult = { revoked: true };
  folderResult: DriveFolderInfo = {
    rootFolderId: "root-folder-1",
    booksFolderId: "books-folder-1",
    created: true,
  };
  fileMetadataResult: DriveFileMetadata | null = {
    id: "drive-file-1",
    name: "Moby Dick.epub",
    mimeType: "application/epub+zip",
    sizeBytes: 1024,
    revisionId: "rev-1",
  };
  downloadChunks: Uint8Array[] = [new Uint8Array([1, 2, 3, 4])];
  downloadContentLength: number | undefined = 4;
  uploadResult: DriveUploadedFileResult = {
    fileId: "uploaded-file-1",
    revisionId: "rev-u1",
    sizeBytes: 12,
    mimeType: "application/epub+zip",
  };

  buildAuthUrl(input: DriveAuthUrlInput): string {
    this.lastAuthUrlInput = input;
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${input.state}&scope=${encodeURIComponent(input.scopes.join(" "))}`;
  }

  async exchangeCode(input: DriveExchangeCodeInput): Promise<DriveTokenExchangeResult> {
    this.lastExchangeInput = input;
    return this.exchangeResult;
  }

  async refreshAccessToken(): Promise<DriveAccessTokenResult> {
    return this.accessTokenResult;
  }

  async revokeToken(): Promise<DriveRevokeResult> {
    return this.revokeResult;
  }

  async ensureFolder(): Promise<DriveFolderInfo> {
    return this.folderResult;
  }

  async getFileMetadata(_accessToken: string, fileId: string): Promise<DriveFileMetadata | null> {
    if (this.fileMetadataResult && this.fileMetadataResult.id === fileId) {
      return this.fileMetadataResult;
    }
    return this.fileMetadataResult;
  }

  async downloadFileStream(
    _accessToken: string,
    _fileId: string,
    _options?: DriveDownloadOptions | undefined,
  ): Promise<DriveDownloadStreamResult> {
    const chunks = this.downloadChunks;
    return {
      stream: (async function* () {
        for (const chunk of chunks) {
          yield chunk;
        }
      })(),
      contentType: "application/epub+zip",
      ...(this.downloadContentLength !== undefined
        ? { contentLength: this.downloadContentLength }
        : {}),
    };
  }

  async uploadFile(
    _accessToken: string,
    input: DriveUploadFileInput,
  ): Promise<DriveUploadedFileResult> {
    this.lastUploadInput = input;
    return this.uploadResult;
  }

  async deleteFile(_accessToken: string, fileId: string): Promise<void> {
    this.deletedFileIds.push(fileId);
  }
}

function makeDeps() {
  const driveCredentialRepo = new FakeDriveCredentialRepo();
  const bookRepo = new FakeBookRepo();
  const tokenCipher = new FakeTokenCipher();
  const oauthStateService = new FakeOAuthStateService();
  const downloadTicketService = new FakeDownloadTicketService();
  const driveProvider = new FakeGoogleDriveProvider();
  const clock = new FakeClock();
  const idGenerator = new FakeIdGenerator();
  const logger = new FakeLogger();

  const deps: DriveUseCaseDeps = {
    driveCredentialRepo,
    bookRepo,
    bookSourceRepo: bookRepo,
    tokenCipher,
    oauthStateService,
    downloadTicketService,
    driveProvider,
    clock,
    idGenerator,
    logger,
  };

  return {
    deps,
    driveCredentialRepo,
    bookRepo,
    tokenCipher,
    oauthStateService,
    downloadTicketService,
    driveProvider,
    clock,
    idGenerator,
    logger,
  };
}

async function readAllBytes(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    parts.push(chunk);
    total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

describe("drive use cases", () => {
  it("beginDriveConnect requests drive.file scope only and returns CSRF-bound state", async () => {
    const { deps, driveProvider } = makeDeps();
    const result = await beginDriveConnect(deps, makeActor("user-a"), { returnPath: "/library" });

    expect(result.scopes).toEqual([DRIVE_FILE_SCOPE]);
    expect(result.state).toMatch(/^state-/);
    expect(driveProvider.lastAuthUrlInput?.scopes).toEqual([DRIVE_FILE_SCOPE]);
    expect(result.authorizationUrl).toContain(encodeURIComponent(DRIVE_FILE_SCOPE));
  });

  it("beginDriveConnect rejects unauthenticated actors", async () => {
    const { deps } = makeDeps();
    await expect(beginDriveConnect(deps, null as unknown as Actor)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("completeDriveConnect encrypts refresh token, persists connected status, and never leaks raw tokens", async () => {
    const { deps, driveCredentialRepo, logger } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);

    const status = await completeDriveConnect(deps, actor, {
      code: "auth-code-123",
      state: begin.state,
    });

    expect(status.status).toBe("connected");
    expect(status.scopes).toEqual([DRIVE_FILE_SCOPE]);
    expect(status.hasRequiredScope).toBe(true);
    expect(status.revocationPending).toBe(false);

    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain(RAW_REFRESH_TOKEN);
    expect(serialized).not.toContain(RAW_ACCESS_TOKEN);
    expect(serialized).not.toContain("ciphertext");

    const stored = await driveCredentialRepo.findByUserProvider("user-a", DRIVE_PROVIDER_GOOGLE);
    expect(stored?.encryptedRefreshToken?.ciphertext).not.toBe(RAW_REFRESH_TOKEN);
    expect(stored?.encryptedRefreshToken?.ciphertext).toContain("enc(user-a:google_drive:1)::");

    const logText = JSON.stringify(logger.events);
    expect(logText).not.toContain(RAW_REFRESH_TOKEN);
    expect(logText).not.toContain(RAW_ACCESS_TOKEN);
  });

  it("completeDriveConnect rejects state mismatch / cross-user state binding", async () => {
    const { deps } = makeDeps();
    const begin = await beginDriveConnect(deps, makeActor("user-a"));

    await expect(
      completeDriveConnect(deps, makeActor("user-b"), { code: "code-1", state: begin.state }),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      completeDriveConnect(deps, makeActor("user-a"), { code: "code-1", state: "forged-state" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("completeDriveConnect rejects non-drive.file or broader granted scopes", async () => {
    const { deps, driveProvider } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);

    driveProvider.exchangeResult = {
      accessToken: RAW_ACCESS_TOKEN,
      refreshToken: RAW_REFRESH_TOKEN,
      grantedScopes: [DRIVE_FILE_SCOPE, "https://www.googleapis.com/auth/drive.readonly"],
    };

    await expect(
      completeDriveConnect(deps, actor, { code: "code-1", state: begin.state }),
    ).rejects.toBeInstanceOf(ValidationError);

    driveProvider.exchangeResult = {
      accessToken: RAW_ACCESS_TOKEN,
      refreshToken: RAW_REFRESH_TOKEN,
      grantedScopes: ["https://www.googleapis.com/auth/drive"],
    };

    await expect(
      completeDriveConnect(deps, actor, { code: "code-1", state: begin.state }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("getDriveStatus returns disconnected when no credentials exist", async () => {
    const { deps } = makeDeps();
    const status = await getDriveStatus(deps, makeActor("user-a"));

    expect(status.status).toBe("disconnected");
    expect(status.scopes).toEqual([]);
    expect(status.hasRequiredScope).toBe(false);
    expect(status.revocationPending).toBe(false);
  });

  it("ensureDriveFolder requires connected status and persists folder IDs", async () => {
    const { deps } = makeDeps();
    const actor = makeActor("user-a");

    await expect(ensureDriveFolder(deps, actor)).rejects.toBeInstanceOf(ForbiddenError);

    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const folder = await ensureDriveFolder(deps, actor);
    expect(folder).toEqual({
      rootFolderId: "root-folder-1",
      booksFolderId: "books-folder-1",
      created: true,
    });

    const status = await getDriveStatus(deps, actor);
    expect(status.folderId).toBe("root-folder-1");
    expect(status.booksFolderId).toBe("books-folder-1");
  });

  it("importDriveFile registers Picker-selected supported format book as non-Lector-managed", async () => {
    const { deps } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const book = await importDriveFile(deps, actor, {
      driveFileId: "drive-file-1",
      fileName: "Moby Dick.epub",
      mimeType: "application/epub+zip",
      sizeBytes: 1024,
    });

    expect(book.ownerId).toBe("user-a");
    expect(book.format).toBe("epub");
    expect(book.sources).toHaveLength(1);
    expect(book.sources[0]?.kind).toBe("google_drive");
    expect(book.sources[0]?.driveFileId).toBe("drive-file-1");
    expect(book.sources[0]?.isLectorManaged).toBe(false);
  });

  it("importDriveFile rejects unsupported format, oversized file, and inaccessible file", async () => {
    const { deps, driveProvider } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    await expect(
      importDriveFile(deps, actor, {
        driveFileId: "drive-file-2",
        fileName: "notes.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      importDriveFile(deps, actor, {
        driveFileId: "drive-file-3",
        fileName: "huge.pdf",
        mimeType: "application/pdf",
        sizeBytes: DRIVE_MAX_BINARY_BYTES + 1,
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    driveProvider.fileMetadataResult = null;
    await expect(
      importDriveFile(deps, actor, {
        driveFileId: "unpicked-file",
        fileName: "secret.epub",
        mimeType: "application/epub+zip",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("createDriveDownloadTicket binds ticket to user/book/file and never returns Google tokens", async () => {
    const { deps } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const book = await importDriveFile(deps, actor, {
      driveFileId: "drive-file-1",
      fileName: "Moby Dick.epub",
      mimeType: "application/epub+zip",
    });

    const ticket = await createDriveDownloadTicket(deps, actor, book.publicId);
    expect(ticket.bookId).toBe(book.publicId);
    expect(ticket.driveFileId).toBe("drive-file-1");
    expect(ticket.ticket).toMatch(/^ticket-/);
    expect(ticket.downloadPath).toBe(
      `/api/v1/integrations/google-drive/downloads/${ticket.ticket}`,
    );

    const serialized = JSON.stringify(ticket);
    expect(serialized).not.toContain(RAW_REFRESH_TOKEN);
    expect(serialized).not.toContain(RAW_ACCESS_TOKEN);
  });

  it("streamDriveDownload rejects expired, cross-user, and cross-book tickets", async () => {
    const { deps, clock, downloadTicketService } = makeDeps();
    const actorA = makeActor("user-a");
    const actorB = makeActor("user-b");

    const beginA = await beginDriveConnect(deps, actorA);
    await completeDriveConnect(deps, actorA, { code: "c", state: beginA.state });

    const beginB = await beginDriveConnect(deps, actorB);
    await completeDriveConnect(deps, actorB, { code: "c", state: beginB.state });

    const bookA = await importDriveFile(deps, actorA, {
      driveFileId: "drive-file-1",
      fileName: "A.epub",
      mimeType: "application/epub+zip",
    });

    const ticket = await createDriveDownloadTicket(deps, actorA, bookA.publicId);

    // Cross-user rejection
    await expect(streamDriveDownload(deps, actorB, ticket.ticket)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // Cross-book rejection (ticket references a book that does not own driveFileId)
    const crossBookTicket = downloadTicketService.sign({
      userId: "user-a",
      bookId: bookA.publicId,
      driveFileId: "different-file-id",
      exp: Math.floor(clock.now().getTime() / 1000) + 120,
    });
    await expect(streamDriveDownload(deps, actorA, crossBookTicket)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // Expiry rejection
    clock.advanceSeconds(121);
    await expect(streamDriveDownload(deps, actorA, ticket.ticket)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("streamDriveDownload streams valid bytes and enforces <= 50 MiB cap", async () => {
    const { deps, driveProvider } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const book = await importDriveFile(deps, actor, {
      driveFileId: "drive-file-1",
      fileName: "Valid.epub",
      mimeType: "application/epub+zip",
    });

    const ticket = await createDriveDownloadTicket(deps, actor, book.publicId);
    const dl = await streamDriveDownload(deps, actor, ticket.ticket);
    const bytes = await readAllBytes(dl.stream);
    expect([...bytes]).toEqual([1, 2, 3, 4]);

    // Exceeds Content-Length cap
    driveProvider.downloadContentLength = DRIVE_MAX_BINARY_BYTES + 1;
    await expect(streamDriveDownload(deps, actor, ticket.ticket)).rejects.toBeInstanceOf(
      ValidationError,
    );

    // Exceeds cap during streaming even without Content-Length
    driveProvider.downloadContentLength = undefined;
    const chunkA = new Uint8Array(DRIVE_MAX_BINARY_BYTES);
    const chunkB = new Uint8Array([99]);
    driveProvider.downloadChunks = [chunkA, chunkB];

    const dl2 = await streamDriveDownload(deps, actor, ticket.ticket);
    await expect(readAllBytes(dl2.stream)).rejects.toBeInstanceOf(ValidationError);
  });

  it("uploadBookToDrive uploads into Lector-managed folder and marks isLectorManaged: true", async () => {
    const { deps, bookRepo, driveProvider } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const localBook: BookRecord = {
      publicId: "local-book-1",
      ownerId: "user-a",
      title: "Local Novel",
      authors: ["Author"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: new Date("2026-07-01T09:00:00.000Z") }],
      status: "want_to_read",
      createdAt: new Date("2026-07-01T09:00:00.000Z"),
      updatedAt: new Date("2026-07-01T09:00:00.000Z"),
      schemaVersion: 1,
    };
    await bookRepo.create(localBook);

    const result = await uploadBookToDrive(deps, actor, localBook.publicId, {
      fileName: "local-novel.epub",
      mimeType: "application/epub+zip",
      bytes: new Uint8Array([80, 75, 3, 4]),
    });

    expect(result.isLectorManaged).toBe(true);
    expect(result.folderId).toBe("books-folder-1");
    expect(result.driveFileId).toBe("uploaded-file-1");
    expect(driveProvider.lastUploadInput?.folderId).toBe("books-folder-1");

    const updated = await bookRepo.findByPublicId("user-a", localBook.publicId);
    expect(
      updated?.sources.some(
        (s) =>
          s.kind === "google_drive" &&
          s.driveFileId === "uploaded-file-1" &&
          s.isLectorManaged === true,
      ),
    ).toBe(true);
  });

  it("disconnectDrive deletes creds on revoke success; sets revocation_pending on failure and retries", async () => {
    const { deps, driveProvider } = makeDeps();
    const actor = makeActor("user-a");

    // Success path
    const begin1 = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin1.state });
    const okRes = await disconnectDrive(deps, actor);
    expect(okRes).toEqual({
      status: "disconnected",
      remoteRevoked: true,
      credentialsDeleted: true,
      revocationPending: false,
    });

    // Failure path -> revocation_pending disables actions immediately
    const begin2 = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin2.state });
    driveProvider.revokeResult = { revoked: false, errorCode: "UPSTREAM_503" };

    const pendingRes = await disconnectDrive(deps, actor);
    expect(pendingRes).toEqual({
      status: "revocation_pending",
      remoteRevoked: false,
      credentialsDeleted: false,
      revocationPending: true,
    });

    await expect(ensureDriveFolder(deps, actor)).rejects.toBeInstanceOf(ForbiddenError);

    // Retry while still failing increments revocationAttempts
    const retryFail = await retryDriveRevocation(deps, actor);
    expect(retryFail.status).toBe("revocation_pending");
    expect(retryFail.credentialsDeleted).toBe(false);

    const status = await getDriveStatus(deps, actor);
    expect(status.revocationPending).toBe(true);
    expect(status.revocationAttempts).toBe(1);

    // Retry after remote recovery deletes credentials
    driveProvider.revokeResult = { revoked: true };
    const retryOk = await retryDriveRevocation(deps, actor);
    expect(retryOk).toEqual({
      status: "disconnected",
      remoteRevoked: true,
      credentialsDeleted: true,
      revocationPending: false,
    });
  });

  it("deleteManagedDriveFile requires isLectorManaged === true AND confirmed === true", async () => {
    const { deps, driveProvider, bookRepo } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const imported = await importDriveFile(deps, actor, {
      driveFileId: "drive-file-1",
      fileName: "PickerImported.epub",
      mimeType: "application/epub+zip",
    });

    // Picker-imported file (not Lector-managed) MUST be rejected even with confirmed: true
    await expect(deleteManagedDriveFile(deps, actor, "drive-file-1", true)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // Lector-managed upload
    const localBook: BookRecord = {
      publicId: "managed-book-1",
      ownerId: "user-a",
      title: "Managed Book",
      authors: ["Author"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: new Date("2026-07-01T09:00:00.000Z") }],
      status: "want_to_read",
      createdAt: new Date("2026-07-01T09:00:00.000Z"),
      updatedAt: new Date("2026-07-01T09:00:00.000Z"),
      schemaVersion: 1,
    };
    await bookRepo.create(localBook);
    const uploaded = await uploadBookToDrive(deps, actor, localBook.publicId, {
      fileName: "managed.epub",
      mimeType: "application/epub+zip",
      bytes: new Uint8Array([80, 75, 3, 4]),
    });

    // Missing confirmation rejected
    await expect(
      deleteManagedDriveFile(deps, actor, uploaded.driveFileId, false),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Managed + confirmed succeeds and removes only the matching Drive source
    const spy = vi.spyOn(driveProvider, "deleteFile");
    const del = await deleteManagedDriveFile(deps, actor, uploaded.driveFileId, true);
    expect(del).toEqual({
      driveFileId: uploaded.driveFileId,
      deleted: true,
      isLectorManaged: true,
    });
    expect(spy).toHaveBeenCalledTimes(1);

    const after = await bookRepo.findByPublicId("user-a", localBook.publicId);
    expect(after?.sources.some((s) => s.driveFileId === uploaded.driveFileId)).toBe(false);
    expect(after?.sources.some((s) => s.kind === "web_upload")).toBe(true);
    // Picker-imported book remains untouched
    expect(await bookRepo.findByPublicId("user-a", imported.publicId)).not.toBeNull();
  });

  it("rejects Drive import when sha256Checksum matches an existing book in the library", async () => {
    const { deps, driveProvider, bookRepo } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const hash = "ab".repeat(32);
    await bookRepo.create({
      publicId: "existing-book-1",
      ownerId: actor.userId,
      title: "Already Uploaded",
      authors: [],
      format: "epub",
      contentFingerprint: hash,
      sources: [{ kind: "web_upload", importedAt: new Date("2026-07-01T09:00:00.000Z") }],
      status: "want_to_read",
      createdAt: new Date("2026-07-01T09:00:00.000Z"),
      updatedAt: new Date("2026-07-01T09:00:00.000Z"),
      schemaVersion: 1,
    });

    vi.spyOn(driveProvider, "getFileMetadata").mockResolvedValueOnce({
      id: "drive-dup-file",
      name: "duplicate.epub",
      mimeType: "application/epub+zip",
      sizeBytes: 1234,
      sha256Checksum: hash.toUpperCase(),
      trashed: false,
    });

    await expect(
      importDriveFile(deps, actor, {
        driveFileId: "drive-dup-file",
        fileName: "duplicate.epub",
        mimeType: "application/epub+zip",
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      statusCode: 409,
    });
  });

  it("deleteManagedDriveFile paginates past 100 books via nextCursor", async () => {
    const { deps, bookRepo, driveProvider } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const baseDate = new Date("2026-07-01T09:00:00.000Z");
    for (let i = 0; i < 105; i += 1) {
      await bookRepo.create({
        publicId: `book-${i}`,
        ownerId: actor.userId,
        title: `Book ${i}`,
        authors: ["Author"],
        format: "epub",
        sources:
          i === 104
            ? [
                { kind: "web_upload", importedAt: baseDate },
                {
                  kind: "google_drive",
                  driveFileId: "managed-older-file",
                  isLectorManaged: true,
                  importedAt: baseDate,
                },
              ]
            : [{ kind: "web_upload", importedAt: baseDate }],
        status: "want_to_read",
        createdAt: baseDate,
        updatedAt: baseDate,
        schemaVersion: 1,
      });
    }

    const listSpy = vi.spyOn(bookRepo, "listByOwner");
    const deleteSpy = vi.spyOn(driveProvider, "deleteFile");

    const res = await deleteManagedDriveFile(deps, actor, "managed-older-file", true);
    expect(res).toEqual({
      driveFileId: "managed-older-file",
      deleted: true,
      isLectorManaged: true,
    });
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(listSpy).toHaveBeenNthCalledWith(1, actor.userId, { limit: 100 });
    expect(listSpy).toHaveBeenNthCalledWith(2, actor.userId, { limit: 100, cursor: "100" });
    expect(deleteSpy).toHaveBeenCalledWith(RAW_ACCESS_TOKEN, "managed-older-file");

    const targetAfter = await bookRepo.findByPublicId(actor.userId, "book-104");
    expect(targetAfter?.sources.some((s) => s.driveFileId === "managed-older-file")).toBe(false);
    expect(targetAfter?.sources.some((s) => s.kind === "web_upload")).toBe(true);
  });

  it("deleteManagedDriveFile handles repeated cursor safely without looping", async () => {
    const { deps, bookRepo } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const listSpy = vi.spyOn(bookRepo, "listByOwner").mockResolvedValue({
      items: [],
      nextCursor: "stuck-cursor",
    });

    await expect(deleteManagedDriveFile(deps, actor, "missing-file", true)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it("deleteManagedDriveFile reports and logs partial DB source cleanup failures after Drive delete", async () => {
    const { deps, bookRepo, driveProvider, logger } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const baseDate = new Date("2026-07-01T09:00:00.000Z");
    const sharedSources: BookSource[] = [
      { kind: "web_upload", importedAt: baseDate },
      {
        kind: "google_drive",
        driveFileId: "shared-managed-file",
        isLectorManaged: true,
        importedAt: baseDate,
      },
    ];
    await bookRepo.create({
      publicId: "book-fail",
      ownerId: actor.userId,
      title: "Fail Book",
      authors: [],
      format: "epub",
      sources: sharedSources,
      status: "want_to_read",
      createdAt: baseDate,
      updatedAt: baseDate,
      schemaVersion: 1,
    });
    await bookRepo.create({
      publicId: "book-ok",
      ownerId: actor.userId,
      title: "Ok Book",
      authors: [],
      format: "epub",
      sources: sharedSources,
      status: "want_to_read",
      createdAt: baseDate,
      updatedAt: baseDate,
      schemaVersion: 1,
    });

    const origUpdateSources = bookRepo.updateSources.bind(bookRepo);
    vi.spyOn(bookRepo, "updateSources").mockImplementation(
      async (ownerId, bookId, sources, updatedAt) => {
        if (bookId === "book-fail") {
          const err = Object.assign(new Error("db write secret-detail"), { code: "E_DB_WRITE" });
          throw err;
        }
        return origUpdateSources(ownerId, bookId, sources, updatedAt);
      },
    );

    const deleteSpy = vi.spyOn(driveProvider, "deleteFile");
    const res = await deleteManagedDriveFile(deps, actor, "shared-managed-file", true);

    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      driveFileId: "shared-managed-file",
      deleted: true,
      isLectorManaged: true,
      cleanupPending: true,
      failedBookIds: ["book-fail"],
    });

    // Other owning book was still cleaned up
    const okAfter = await bookRepo.findByPublicId(actor.userId, "book-ok");
    expect(okAfter?.sources.some((s) => s.driveFileId === "shared-managed-file")).toBe(false);

    // Metadata-only error logging
    const errorEvents = logger.events.filter((e) => e.level === "error");
    expect(errorEvents.some((e) => e.event === "drive.file.delete_source_cleanup_failed")).toBe(
      true,
    );
    expect(errorEvents.some((e) => e.event === "drive.file.deleted_partial_cleanup_failure")).toBe(
      true,
    );
    const logText = JSON.stringify(logger.events);
    expect(logText).not.toContain("secret-detail");
    expect(logText).not.toContain(RAW_ACCESS_TOKEN);
    expect(logText).not.toContain(RAW_REFRESH_TOKEN);
  });

  it("uploadBookToDrive compensates Drive upload when updateSources throws", async () => {
    const { deps, bookRepo, driveProvider, logger } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const baseDate = new Date("2026-07-01T09:00:00.000Z");
    await bookRepo.create({
      publicId: "upload-throw-book",
      ownerId: actor.userId,
      title: "Upload Throw",
      authors: [],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: baseDate }],
      status: "want_to_read",
      createdAt: baseDate,
      updatedAt: baseDate,
      schemaVersion: 1,
    });

    const dbErr = new Error("DB update failed");
    vi.spyOn(bookRepo, "updateSources").mockRejectedValueOnce(dbErr);
    const deleteSpy = vi.spyOn(driveProvider, "deleteFile");

    await expect(
      uploadBookToDrive(deps, actor, "upload-throw-book", {
        fileName: "upload.epub",
        mimeType: "application/epub+zip",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).rejects.toBe(dbErr);

    expect(deleteSpy).toHaveBeenCalledWith(RAW_ACCESS_TOKEN, "uploaded-file-1");
    expect(logger.events.some((e) => e.event === "drive.file.upload_compensated")).toBe(true);
  });

  it("uploadBookToDrive logs metadata-only error when compensating delete fails and still rethrows original error", async () => {
    const { deps, bookRepo, driveProvider, logger } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const baseDate = new Date("2026-07-01T09:00:00.000Z");
    await bookRepo.create({
      publicId: "upload-comp-fail-book",
      ownerId: actor.userId,
      title: "Upload Comp Fail",
      authors: [],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: baseDate }],
      status: "want_to_read",
      createdAt: baseDate,
      updatedAt: baseDate,
      schemaVersion: 1,
    });

    const dbErr = new Error("Primary DB failure");
    vi.spyOn(bookRepo, "updateSources").mockRejectedValueOnce(dbErr);
    vi.spyOn(driveProvider, "deleteFile").mockRejectedValueOnce(
      Object.assign(new Error(`drive cleanup failed token=${RAW_ACCESS_TOKEN}`), {
        code: "DRIVE_503",
      }),
    );

    await expect(
      uploadBookToDrive(deps, actor, "upload-comp-fail-book", {
        fileName: "upload.epub",
        mimeType: "application/epub+zip",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).rejects.toBe(dbErr);

    const compError = logger.events.find(
      (e) => e.event === "drive.file.upload_compensation_failed",
    );
    expect(compError).toBeDefined();
    expect(compError?.level).toBe("error");
    expect(compError?.meta).toMatchObject({
      userId: actor.userId,
      bookId: "upload-comp-fail-book",
      driveFileId: "uploaded-file-1",
      reason: "update_failed",
      errorName: "Error",
      errorCode: "DRIVE_503",
    });

    const logText = JSON.stringify(logger.events);
    expect(logText).not.toContain(RAW_ACCESS_TOKEN);
    expect(logText).not.toContain(RAW_REFRESH_TOKEN);
    expect(logText).not.toContain("drive cleanup failed token=");
  });

  it("uploadBookToDrive compensates Drive upload when updateSources returns null", async () => {
    const { deps, bookRepo, driveProvider, logger } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const baseDate = new Date("2026-07-01T09:00:00.000Z");
    await bookRepo.create({
      publicId: "upload-null-book",
      ownerId: actor.userId,
      title: "Upload Null",
      authors: [],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: baseDate }],
      status: "want_to_read",
      createdAt: baseDate,
      updatedAt: baseDate,
      schemaVersion: 1,
    });

    vi.spyOn(bookRepo, "updateSources").mockResolvedValueOnce(null);
    const deleteSpy = vi.spyOn(driveProvider, "deleteFile");

    await expect(
      uploadBookToDrive(deps, actor, "upload-null-book", {
        fileName: "upload.epub",
        mimeType: "application/epub+zip",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(deleteSpy).toHaveBeenCalledWith(RAW_ACCESS_TOKEN, "uploaded-file-1");
    expect(
      logger.events.some(
        (e) =>
          e.event === "drive.file.upload_compensated" &&
          e.meta?.reason === "book_not_found",
      ),
    ).toBe(true);
  });

  it("C2C-15: uploadBookToDrive re-reads book after upload so concurrent source additions are preserved", async () => {
    const { deps, bookRepo, driveProvider } = makeDeps();
    const actor = makeActor("user-a");
    const begin = await beginDriveConnect(deps, actor);
    await completeDriveConnect(deps, actor, { code: "c", state: begin.state });

    const baseDate = new Date("2026-07-01T09:00:00.000Z");
    await bookRepo.create({
      publicId: "race-book",
      ownerId: actor.userId,
      title: "Race Book",
      authors: [],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: baseDate }],
      status: "want_to_read",
      createdAt: baseDate,
      updatedAt: baseDate,
      schemaVersion: 1,
    });

    const concurrentSource: BookSource = {
      kind: "google_drive",
      driveFileId: "concurrent-file",
      isLectorManaged: false,
      importedAt: new Date("2026-07-01T09:01:00.000Z"),
    };
    const origUploadFile = driveProvider.uploadFile.bind(driveProvider);
    vi.spyOn(driveProvider, "uploadFile").mockImplementationOnce(async (token, input) => {
      await bookRepo.updateSources(
        actor.userId,
        "race-book",
        [{ kind: "web_upload", importedAt: baseDate }, concurrentSource],
        new Date("2026-07-01T09:01:00.000Z"),
      );
      return origUploadFile(token, input);
    });

    const result = await uploadBookToDrive(deps, actor, "race-book", {
      fileName: "race.epub",
      mimeType: "application/epub+zip",
      bytes: new Uint8Array([1, 2, 3]),
    });

    expect(result.book.sources.some((s) => s.driveFileId === "concurrent-file")).toBe(true);
    expect(result.book.sources.some((s) => s.driveFileId === "uploaded-file-1")).toBe(true);
  });
});
