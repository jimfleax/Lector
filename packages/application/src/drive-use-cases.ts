/**
 * @lector/application — Google Drive use cases (`drive.file` scope only).
 * Pure TypeScript — zero node, framework, database, browser, or app imports.
 */

import {
  DRIVE_FILE_SCOPE,
  DRIVE_MAX_BINARY_BYTES,
  DRIVE_PROVIDER_GOOGLE,
  canDeleteDriveFile,
  hasRequiredDriveScope,
  isDriveActionAllowed,
  isLectorManagedDriveFile,
  mapDriveMimeOrExtToFormat,
  normalizeContentFingerprint,
  validateDriveScopeOnlyDriveFile,
  type BookRecord,
  type BookSource,
  type DriveCredentialRecord,
  type DriveFolderInfo,
  type PublicId,
} from "@lector/domain";
import { type Actor, authorize } from "./authz.js";
import type {
  DriveBookSourceRepository,
  DriveCredentialRepository,
  DriveDownloadStreamResult,
  DriveDownloadTicketService,
  DriveOAuthStateService,
  DriveStatusView,
  DriveTokenCipher,
  GoogleDriveProvider,
} from "./drive-ports.js";
import { DuplicateBookError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import type { BookRepository } from "./library-ports.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";

export const DRIVE_CREDENTIAL_SCHEMA_VERSION = 1;
export const DRIVE_BOOK_SCHEMA_VERSION = 1;
export const DRIVE_OAUTH_STATE_TTL_SECONDS = 600;
export const DRIVE_DOWNLOAD_TICKET_TTL_SECONDS = 120;
export const DRIVE_DOWNLOAD_PATH_PREFIX = "/api/v1/integrations/google-drive/downloads";
const DRIVE_DELETE_BOOK_PAGE_SIZE = 100;
const DRIVE_DELETE_MAX_BOOK_PAGES = 1000;

export interface DriveUseCaseDeps {
  readonly driveCredentialRepo: DriveCredentialRepository;
  readonly bookRepo: BookRepository;
  readonly bookSourceRepo: DriveBookSourceRepository;
  readonly tokenCipher: DriveTokenCipher;
  readonly oauthStateService: DriveOAuthStateService;
  readonly downloadTicketService: DriveDownloadTicketService;
  readonly driveProvider: GoogleDriveProvider;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface BeginDriveConnectInput {
  readonly returnPath?: string | undefined;
  readonly redirectUri?: string | undefined;
}

export interface BeginDriveConnectResult {
  readonly authorizationUrl: string;
  readonly state: string;
  readonly scopes: readonly string[];
}

export interface CompleteDriveConnectInput {
  readonly code: string;
  readonly state: string;
  readonly redirectUri?: string | undefined;
}

export interface ImportDriveFileInput {
  readonly driveFileId: string;
  readonly fileName: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly driveRevisionId?: string | undefined;
  readonly title?: string | undefined;
  readonly authors?: readonly string[] | undefined;
  readonly publicId?: PublicId | undefined;
}

export interface DriveDownloadTicketResult {
  readonly ticket: string;
  readonly downloadPath: string;
  readonly expiresAt: string;
  readonly bookId: PublicId;
  readonly driveFileId: string;
  readonly expectedSizeBytes?: number | undefined;
}

export interface UploadBookToDriveInput {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface UploadBookToDriveResult {
  readonly book: BookRecord;
  readonly driveFileId: string;
  readonly driveRevisionId?: string | undefined;
  readonly isLectorManaged: true;
  readonly folderId: string;
}

export interface DriveDisconnectResult {
  readonly status: "disconnected" | "revocation_pending";
  readonly remoteRevoked: boolean;
  readonly credentialsDeleted: boolean;
  readonly revocationPending: boolean;
}

export interface DeleteManagedDriveFileResult {
  readonly driveFileId: string;
  readonly deleted: true;
  readonly isLectorManaged: true;
  readonly cleanupPending?: true | undefined;
  readonly failedBookIds?: readonly PublicId[] | undefined;
}

function extractErrorMeta(err: unknown): {
  readonly errorName: string;
  readonly errorCode?: string;
} {
  const errorName = err instanceof Error ? err.name : typeof err;
  const code =
    typeof err === "object" && err !== null && "code" in err && typeof err.code === "string"
      ? err.code
      : undefined;
  return code !== undefined ? { errorName, errorCode: code } : { errorName };
}

function assertActiveActor(actor: Actor): PublicId {
  authorize(actor, "user:read_self", { ownerId: actor?.userId });
  return actor.userId;
}

function buildTokenAad(userId: PublicId, keyVersion: number): string {
  return `${userId}:${DRIVE_PROVIDER_GOOGLE}:${keyVersion}`;
}

function isSafeReturnPath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("://");
}

function toStatusView(record: DriveCredentialRecord | null): DriveStatusView {
  if (record === null) {
    return {
      provider: DRIVE_PROVIDER_GOOGLE,
      status: "disconnected",
      scopes: [],
      hasRequiredScope: false,
      revocationPending: false,
      revocationAttempts: 0,
    };
  }

  return {
    provider: record.provider,
    status: record.status,
    scopes: [...record.grantedScopes],
    hasRequiredScope: hasRequiredDriveScope(record.grantedScopes),
    revocationPending: record.status === "revocation_pending",
    revocationAttempts: record.revocationAttempts,
    ...(record.lectorFolderId !== undefined ? { folderId: record.lectorFolderId } : {}),
    ...(record.lectorBooksFolderId !== undefined
      ? { booksFolderId: record.lectorBooksFolderId }
      : {}),
    ...(record.connectedAt !== undefined ? { connectedAt: record.connectedAt } : {}),
    ...(record.lastUsedAt !== undefined ? { lastUsedAt: record.lastUsedAt } : {}),
    ...(record.lastRevocationErrorCode !== undefined
      ? { lastRevocationErrorCode: record.lastRevocationErrorCode }
      : {}),
    ...(record.lastErrorCode !== undefined ? { lastErrorCode: record.lastErrorCode } : {}),
  };
}

function deriveTitleFromFileName(fileName: string): string {
  const trimmed = fileName.trim();
  const lastDot = trimmed.lastIndexOf(".");
  const base = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  return base.trim().length > 0 ? base.trim() : "Untitled Book";
}

function findDriveSource(book: BookRecord, driveFileId?: string): BookSource | null {
  for (const source of book.sources) {
    if (source.kind !== "google_drive" || !source.driveFileId) continue;
    if (driveFileId === undefined || source.driveFileId === driveFileId) {
      return source;
    }
  }
  return null;
}

async function requireConnectedCredential(
  deps: DriveUseCaseDeps,
  userId: PublicId,
): Promise<DriveCredentialRecord> {
  const credential = await deps.driveCredentialRepo.findByUserProvider(
    userId,
    DRIVE_PROVIDER_GOOGLE,
  );
  if (credential === null) {
    throw new ForbiddenError("Google Drive isn't connected.");
  }
  if (!isDriveActionAllowed(credential.status)) {
    if (credential.status === "revocation_pending") {
      throw new ForbiddenError(
        "Google Drive is being disconnected. Please wait a moment and try again.",
      );
    }
    throw new ForbiddenError(
      "Google Drive isn't available right now. Please check your connection in Settings.",
    );
  }
  if (!hasRequiredDriveScope(credential.grantedScopes)) {
    throw new ForbiddenError("Google Drive needs updated permissions to access Lector's files. Please reconnect.");
  }
  if (credential.encryptedRefreshToken === null) {
    throw new ForbiddenError("Your Google Drive connection expired. Please reconnect.");
  }
  return credential;
}

async function acquireAccessToken(
  deps: DriveUseCaseDeps,
  userId: PublicId,
  credential: DriveCredentialRecord,
): Promise<string> {
  if (credential.encryptedRefreshToken === null) {
    throw new ForbiddenError("Your Google Drive connection expired. Please reconnect.");
  }
  const aad = buildTokenAad(userId, credential.encryptedRefreshToken.keyVersion);
  const refreshToken = deps.tokenCipher.decrypt(credential.encryptedRefreshToken, aad);
  const tokenResult = await deps.driveProvider.refreshAccessToken(refreshToken);
  return tokenResult.accessToken;
}

async function* boundByteStream(
  upstream: AsyncIterable<Uint8Array>,
  maxBytes: number,
): AsyncIterable<Uint8Array> {
  let totalBytes = 0;
  for await (const chunk of upstream) {
    totalBytes += chunk.byteLength;
    if (totalBytes > maxBytes) {
      throw new ValidationError("This file is too large to download from Google Drive (maximum 50 MB).");
    }
    yield chunk;
  }
}

export async function beginDriveConnect(
  deps: DriveUseCaseDeps,
  actor: Actor,
  input: BeginDriveConnectInput = {},
): Promise<BeginDriveConnectResult> {
  const userId = assertActiveActor(actor);

  if (input.returnPath !== undefined && !isSafeReturnPath(input.returnPath)) {
    throw new ValidationError("We couldn't return you to that page. Please try again.");
  }

  const nowSeconds = Math.floor(deps.clock.now().getTime() / 1000);
  const state = deps.oauthStateService.sign({
    userId,
    exp: nowSeconds + DRIVE_OAUTH_STATE_TTL_SECONDS,
    ...(input.returnPath !== undefined ? { returnPath: input.returnPath } : {}),
  });

  const scopes = [DRIVE_FILE_SCOPE] as const;
  const authorizationUrl = deps.driveProvider.buildAuthUrl({
    state,
    scopes,
    ...(input.redirectUri !== undefined ? { redirectUri: input.redirectUri } : {}),
  });

  deps.logger.info("drive.connect.begin", { userId });

  return {
    authorizationUrl,
    state,
    scopes,
  };
}

export async function completeDriveConnect(
  deps: DriveUseCaseDeps,
  actor: Actor,
  input: CompleteDriveConnectInput,
): Promise<DriveStatusView> {
  const userId = assertActiveActor(actor);

  const code = input.code.trim();
  const state = input.state.trim();
  if (code.length === 0 || state.length === 0) {
    throw new ValidationError("Google Drive connection was incomplete. Please try connecting again.");
  }

  const now = deps.clock.now();
  const verifiedState = deps.oauthStateService.verify(state, userId, now);
  if (!verifiedState.ok) {
    throw new ValidationError(verifiedState.reason);
  }

  const exchange = await deps.driveProvider.exchangeCode({
    code,
    ...(input.redirectUri !== undefined ? { redirectUri: input.redirectUri } : {}),
  });

  const scopeCheck = validateDriveScopeOnlyDriveFile(exchange.grantedScopes);
  if (!scopeCheck.ok) {
    deps.logger.warn("drive.connect.scope_rejected", { userId });
    throw new ValidationError(scopeCheck.reason);
  }

  if (exchange.refreshToken === null || exchange.refreshToken.trim().length === 0) {
    throw new ValidationError("Google Drive didn't finish granting access. Please try connecting again.");
  }

  const aad = buildTokenAad(userId, deps.tokenCipher.activeKeyVersion);
  const encryptedRefreshToken = deps.tokenCipher.encrypt(exchange.refreshToken, aad);

  const record = await deps.driveCredentialRepo.upsertConnected({
    userId,
    provider: DRIVE_PROVIDER_GOOGLE,
    encryptedRefreshToken,
    grantedScopes: scopeCheck.value,
    connectedAt: now,
    updatedAt: now,
    schemaVersion: DRIVE_CREDENTIAL_SCHEMA_VERSION,
  });

  deps.logger.info("drive.connect.completed", {
    userId,
    provider: DRIVE_PROVIDER_GOOGLE,
    keyVersion: encryptedRefreshToken.keyVersion,
  });

  return toStatusView(record);
}

export async function getDriveStatus(
  deps: DriveUseCaseDeps,
  actor: Actor,
): Promise<DriveStatusView> {
  const userId = assertActiveActor(actor);
  const record = await deps.driveCredentialRepo.findByUserProvider(userId, DRIVE_PROVIDER_GOOGLE);
  return toStatusView(record);
}

export async function ensureDriveFolder(
  deps: DriveUseCaseDeps,
  actor: Actor,
): Promise<DriveFolderInfo> {
  const userId = assertActiveActor(actor);
  const credential = await requireConnectedCredential(deps, userId);
  const accessToken = await acquireAccessToken(deps, userId, credential);

  const folder = await deps.driveProvider.ensureFolder(accessToken);
  const now = deps.clock.now();

  await deps.driveCredentialRepo.updateFolders(userId, DRIVE_PROVIDER_GOOGLE, {
    lectorFolderId: folder.rootFolderId,
    lectorBooksFolderId: folder.booksFolderId,
    updatedAt: now,
  });
  await deps.driveCredentialRepo.touchLastUsed(userId, DRIVE_PROVIDER_GOOGLE, now);

  deps.logger.info("drive.folder.ensured", {
    userId,
    created: folder.created,
  });

  return folder;
}

export async function importDriveFile(
  deps: DriveUseCaseDeps,
  actor: Actor,
  input: ImportDriveFileInput,
): Promise<BookRecord> {
  const userId = assertActiveActor(actor);
  const credential = await requireConnectedCredential(deps, userId);

  const driveFileId = input.driveFileId.trim();
  const fileName = input.fileName.trim();
  if (driveFileId.length === 0 || fileName.length === 0) {
    throw new ValidationError("Please choose a valid Google Drive file.");
  }

  if (input.sizeBytes !== undefined) {
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes < 0) {
      throw new ValidationError("The file size looks invalid. Please try another file.");
    }
    if (input.sizeBytes > DRIVE_MAX_BINARY_BYTES) {
      throw new ValidationError(
        "This file is too large for Google Drive (maximum 50 MB).",
      );
    }
  }

  const initialFormat = mapDriveMimeOrExtToFormat(input.mimeType, fileName);
  if (initialFormat === null) {
    throw new ValidationError("Unsupported file format. Please choose an EPUB, PDF, TXT, or HTML file.");
  }

  const accessToken = await acquireAccessToken(deps, userId, credential);
  const metadata = await deps.driveProvider.getFileMetadata(accessToken, driveFileId);
  if (metadata === null || metadata.trashed === true) {
    throw new NotFoundError("We couldn't access that Google Drive file. It may have been moved or deleted.");
  }

  const resolvedSizeBytes = metadata.sizeBytes ?? input.sizeBytes;
  if (resolvedSizeBytes !== undefined && resolvedSizeBytes > DRIVE_MAX_BINARY_BYTES) {
    throw new ValidationError("This file is too large for Google Drive (maximum 50 MB).");
  }

  const resolvedFormat =
    mapDriveMimeOrExtToFormat(
      metadata.mimeType ?? input.mimeType,
      metadata.name || fileName,
    ) ?? initialFormat;

  const contentFingerprint = normalizeContentFingerprint(metadata.sha256Checksum) ?? undefined;
  if (contentFingerprint !== undefined && deps.bookRepo.findByContentFingerprint) {
    const existing = await deps.bookRepo.findByContentFingerprint(userId, contentFingerprint);
    if (existing !== null) {
      deps.logger.info("drive.file.duplicate_rejected", {
        userId,
        format: resolvedFormat,
      });
      throw new DuplicateBookError(
        "This book is already in your library.",
        existing.publicId,
      );
    }
  }

  const now = deps.clock.now();
  const bookId = input.publicId ?? deps.idGenerator.generate();
  const resolvedTitle =
    input.title !== undefined && input.title.trim().length > 0
      ? input.title.trim()
      : deriveTitleFromFileName(metadata.name || fileName);
  const revisionId = metadata.revisionId ?? input.driveRevisionId;

  const source: BookSource = {
    kind: "google_drive",
    driveFileId: metadata.id,
    isLectorManaged: false,
    importedAt: now,
    ...(revisionId !== undefined ? { driveRevisionId: revisionId } : {}),
  };

  const book: BookRecord = {
    publicId: bookId,
    ownerId: userId,
    title: resolvedTitle,
    authors: input.authors !== undefined ? [...input.authors] : [],
    format: resolvedFormat,
    originalFileName: metadata.name || fileName,
    sources: [source],
    status: "want_to_read",
    createdAt: now,
    updatedAt: now,
    schemaVersion: DRIVE_BOOK_SCHEMA_VERSION,
    ...(resolvedSizeBytes !== undefined ? { fileSizeBytes: resolvedSizeBytes } : {}),
    ...(contentFingerprint !== undefined ? { contentFingerprint } : {}),
  };

  const created = await deps.bookRepo.create(book);
  await deps.driveCredentialRepo.touchLastUsed(userId, DRIVE_PROVIDER_GOOGLE, now);

  deps.logger.info("drive.file.imported", {
    userId,
    bookId: created.publicId,
    format: created.format,
  });

  return created;
}

export async function createDriveDownloadTicket(
  deps: DriveUseCaseDeps,
  actor: Actor,
  bookId: PublicId,
): Promise<DriveDownloadTicketResult> {
  const userId = assertActiveActor(actor);
  const book = await deps.bookRepo.findByPublicId(userId, bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  authorize(actor, "book:read", { ownerId: book.ownerId });

  await requireConnectedCredential(deps, userId);

  const driveSource = findDriveSource(book);
  if (driveSource === null || !driveSource.driveFileId) {
    throw new ValidationError("This book isn't saved in Google Drive.");
  }

  const now = deps.clock.now();
  const exp = Math.floor(now.getTime() / 1000) + DRIVE_DOWNLOAD_TICKET_TTL_SECONDS;
  const jti = deps.idGenerator.generate();

  const ticket = deps.downloadTicketService.sign({
    userId,
    bookId: book.publicId,
    driveFileId: driveSource.driveFileId,
    exp,
    jti,
  });

  return {
    ticket,
    downloadPath: `${DRIVE_DOWNLOAD_PATH_PREFIX}/${ticket}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    bookId: book.publicId,
    driveFileId: driveSource.driveFileId,
    ...(book.fileSizeBytes !== undefined ? { expectedSizeBytes: book.fileSizeBytes } : {}),
  };
}

export async function streamDriveDownload(
  deps: DriveUseCaseDeps,
  actor: Actor,
  ticket: string,
): Promise<DriveDownloadStreamResult> {
  const userId = assertActiveActor(actor);
  const now = deps.clock.now();

  const verified = deps.downloadTicketService.verify(ticket, userId, now);
  if (!verified.ok) {
    throw new ForbiddenError(verified.reason);
  }

  const book = await deps.bookRepo.findByPublicId(userId, verified.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  authorize(actor, "book:read", { ownerId: book.ownerId });

  const matchingSource = findDriveSource(book, verified.driveFileId);
  if (matchingSource === null) {
    throw new ForbiddenError("This download link doesn't match the selected book. Please try again.");
  }

  const credential = await requireConnectedCredential(deps, userId);
  const accessToken = await acquireAccessToken(deps, userId, credential);

  const download = await deps.driveProvider.downloadFileStream(accessToken, verified.driveFileId, {
    maxBytes: DRIVE_MAX_BINARY_BYTES,
  });

  if (download.contentLength !== undefined && download.contentLength > DRIVE_MAX_BINARY_BYTES) {
    throw new ValidationError(
      "This file is too large to download from Google Drive (maximum 50 MB).",
    );
  }

  await deps.driveCredentialRepo.touchLastUsed(userId, DRIVE_PROVIDER_GOOGLE, now);

  return {
    stream: boundByteStream(download.stream, DRIVE_MAX_BINARY_BYTES),
    ...(download.contentType !== undefined ? { contentType: download.contentType } : {}),
    ...(download.contentLength !== undefined ? { contentLength: download.contentLength } : {}),
  };
}

export async function uploadBookToDrive(
  deps: DriveUseCaseDeps,
  actor: Actor,
  bookId: PublicId,
  input: UploadBookToDriveInput,
): Promise<UploadBookToDriveResult> {
  const userId = assertActiveActor(actor);
  const book = await deps.bookRepo.findByPublicId(userId, bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  authorize(actor, "book:update", { ownerId: book.ownerId });

  if (input.bytes.byteLength === 0) {
    throw new ValidationError("That file appears to be empty.");
  }
  if (input.bytes.byteLength > DRIVE_MAX_BINARY_BYTES) {
    throw new ValidationError("This file is too large for Google Drive (maximum 50 MB).");
  }

  const format = mapDriveMimeOrExtToFormat(input.mimeType, input.fileName);
  if (format === null) {
    throw new ValidationError("Unsupported file format. Please choose an EPUB, PDF, TXT, or HTML file.");
  }

  const credential = await requireConnectedCredential(deps, userId);
  const accessToken = await acquireAccessToken(deps, userId, credential);
  const now = deps.clock.now();

  let folderId = credential.lectorBooksFolderId;
  if (!folderId) {
    const folder = await deps.driveProvider.ensureFolder(accessToken);
    folderId = folder.booksFolderId;
    await deps.driveCredentialRepo.updateFolders(userId, DRIVE_PROVIDER_GOOGLE, {
      lectorFolderId: folder.rootFolderId,
      lectorBooksFolderId: folder.booksFolderId,
      updatedAt: now,
    });
  }

  const uploaded = await deps.driveProvider.uploadFile(accessToken, {
    folderId,
    fileName: input.fileName,
    mimeType: input.mimeType,
    bytes: input.bytes,
  });

  const newSource: BookSource = {
    kind: "google_drive",
    driveFileId: uploaded.fileId,
    isLectorManaged: true,
    importedAt: now,
    ...(uploaded.revisionId !== undefined ? { driveRevisionId: uploaded.revisionId } : {}),
  };

  const cleanupUploadedFile = async (reason: "update_failed" | "book_not_found"): Promise<void> => {
    try {
      await deps.driveProvider.deleteFile(accessToken, uploaded.fileId);
      deps.logger.info("drive.file.upload_compensated", {
        userId,
        bookId: book.publicId,
        driveFileId: uploaded.fileId,
        reason,
      });
    } catch (cleanupErr) {
      deps.logger.error("drive.file.upload_compensation_failed", {
        userId,
        bookId: book.publicId,
        driveFileId: uploaded.fileId,
        reason,
        ...extractErrorMeta(cleanupErr),
      });
    }
  };

  // Re-read the book after the potentially slow Drive upload so concurrent
  // source updates made while uploading are merged instead of overwritten.
  let updatedBook: BookRecord | null;
  try {
    const latestBook = await deps.bookRepo.findByPublicId(userId, book.publicId);
    if (latestBook === null) {
      updatedBook = null;
    } else {
      const nextSources = [
        ...latestBook.sources.filter(
          (s) => !(s.kind === "google_drive" && s.driveFileId === uploaded.fileId),
        ),
        newSource,
      ];
      updatedBook = await deps.bookSourceRepo.updateSources(
        userId,
        book.publicId,
        nextSources,
        now,
      );
    }
  } catch (err) {
    await cleanupUploadedFile("update_failed");
    throw err;
  }

  if (updatedBook === null) {
    await cleanupUploadedFile("book_not_found");
    throw new NotFoundError("Book not found");
  }

  await deps.driveCredentialRepo.touchLastUsed(userId, DRIVE_PROVIDER_GOOGLE, now);

  deps.logger.info("drive.file.uploaded", {
    userId,
    bookId: book.publicId,
    isLectorManaged: true,
  });

  return {
    book: updatedBook,
    driveFileId: uploaded.fileId,
    isLectorManaged: true,
    folderId,
    ...(uploaded.revisionId !== undefined ? { driveRevisionId: uploaded.revisionId } : {}),
  };
}

async function attemptRemoteRevokeAndFinalize(
  deps: DriveUseCaseDeps,
  userId: PublicId,
  credential: DriveCredentialRecord,
  isRetry: boolean,
): Promise<DriveDisconnectResult> {
  const now = deps.clock.now();

  if (credential.encryptedRefreshToken === null) {
    const deleted = await deps.driveCredentialRepo.deleteByUserProvider(
      userId,
      DRIVE_PROVIDER_GOOGLE,
    );
    return {
      status: "disconnected",
      remoteRevoked: false,
      credentialsDeleted: deleted,
      revocationPending: false,
    };
  }

  let refreshToken: string;
  try {
    const aad = buildTokenAad(userId, credential.encryptedRefreshToken.keyVersion);
    refreshToken = deps.tokenCipher.decrypt(credential.encryptedRefreshToken, aad);
  } catch {
    if (isRetry) {
      await deps.driveCredentialRepo.incrementRevocationAttempt(
        userId,
        DRIVE_PROVIDER_GOOGLE,
        now,
        "TOKEN_DECRYPT_FAILED",
      );
    } else {
      await deps.driveCredentialRepo.markRevocationPending(
        userId,
        DRIVE_PROVIDER_GOOGLE,
        now,
        "TOKEN_DECRYPT_FAILED",
      );
    }
    return {
      status: "revocation_pending",
      remoteRevoked: false,
      credentialsDeleted: false,
      revocationPending: true,
    };
  }

  const revokeResult = await deps.driveProvider.revokeToken(refreshToken);
  if (revokeResult.revoked || revokeResult.alreadyRevoked === true) {
    const deleted = await deps.driveCredentialRepo.deleteByUserProvider(
      userId,
      DRIVE_PROVIDER_GOOGLE,
    );
    deps.logger.info("drive.disconnect.completed", { userId, deleted });
    return {
      status: "disconnected",
      remoteRevoked: true,
      credentialsDeleted: deleted,
      revocationPending: false,
    };
  }

  const errorCode = revokeResult.errorCode ?? "REVOKE_FAILED";
  if (isRetry) {
    await deps.driveCredentialRepo.incrementRevocationAttempt(
      userId,
      DRIVE_PROVIDER_GOOGLE,
      now,
      errorCode,
    );
  } else {
    await deps.driveCredentialRepo.markRevocationPending(
      userId,
      DRIVE_PROVIDER_GOOGLE,
      now,
      errorCode,
    );
  }

  deps.logger.warn("drive.disconnect.revocation_pending", { userId, errorCode, isRetry });

  return {
    status: "revocation_pending",
    remoteRevoked: false,
    credentialsDeleted: false,
    revocationPending: true,
  };
}

export async function disconnectDrive(
  deps: DriveUseCaseDeps,
  actor: Actor,
): Promise<DriveDisconnectResult> {
  const userId = assertActiveActor(actor);
  const credential = await deps.driveCredentialRepo.findByUserProvider(
    userId,
    DRIVE_PROVIDER_GOOGLE,
  );
  if (credential === null) {
    return {
      status: "disconnected",
      remoteRevoked: false,
      credentialsDeleted: false,
      revocationPending: false,
    };
  }

  // Disable Drive actions immediately before any remote HTTP call (T-33).
  const pending = await deps.driveCredentialRepo.markRevocationPending(
    userId,
    DRIVE_PROVIDER_GOOGLE,
    deps.clock.now(),
  );

  return attemptRemoteRevokeAndFinalize(deps, userId, pending ?? credential, false);
}

export async function retryDriveRevocation(
  deps: DriveUseCaseDeps,
  actor: Actor,
): Promise<DriveDisconnectResult> {
  const userId = assertActiveActor(actor);
  const credential = await deps.driveCredentialRepo.findByUserProvider(
    userId,
    DRIVE_PROVIDER_GOOGLE,
  );
  if (credential === null) {
    return {
      status: "disconnected",
      remoteRevoked: false,
      credentialsDeleted: false,
      revocationPending: false,
    };
  }

  return attemptRemoteRevokeAndFinalize(deps, userId, credential, true);
}

export async function deleteManagedDriveFile(
  deps: DriveUseCaseDeps,
  actor: Actor,
  driveFileId: string,
  confirmed: boolean,
): Promise<DeleteManagedDriveFileResult> {
  const userId = assertActiveActor(actor);
  const normalizedFileId = driveFileId.trim();
  if (normalizedFileId.length === 0) {
    throw new ValidationError("Please choose a Google Drive file.");
  }
  if (!confirmed) {
    throw new ForbiddenError("Please confirm before deleting this Google Drive file.");
  }

  const owningBooks: BookRecord[] = [];
  let cursor: string | undefined;
  let pagesScanned = 0;
  let scanTruncated = false;

  while (true) {
    if (pagesScanned >= DRIVE_DELETE_MAX_BOOK_PAGES) {
      scanTruncated = true;
      break;
    }

    const page = await deps.bookRepo.listByOwner(userId, {
      limit: DRIVE_DELETE_BOOK_PAGE_SIZE,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    pagesScanned += 1;

    for (const book of page.items) {
      if (isLectorManagedDriveFile(book, normalizedFileId)) {
        owningBooks.push(book);
      }
    }

    if (page.nextCursor === null || page.nextCursor.length === 0 || page.nextCursor === cursor) {
      break;
    }
    cursor = page.nextCursor;
  }

  if (scanTruncated) {
    deps.logger.warn("drive.file.delete_scan_capped", {
      userId,
      pagesScanned,
    });
  }

  if (owningBooks.length === 0) {
    throw new ForbiddenError("Only files managed by Lector can be deleted from Google Drive.");
  }

  for (const book of owningBooks) {
    const source = findDriveSource(book, normalizedFileId);
    if (!canDeleteDriveFile(source, confirmed)) {
      throw new ForbiddenError("Only files managed by Lector can be deleted from Google Drive.");
    }
  }

  const credential = await requireConnectedCredential(deps, userId);
  const accessToken = await acquireAccessToken(deps, userId, credential);

  await deps.driveProvider.deleteFile(accessToken, normalizedFileId);

  const now = deps.clock.now();
  const failedBookIds: PublicId[] = [];
  for (const book of owningBooks) {
    const nextSources = book.sources.filter(
      (s) => !(s.kind === "google_drive" && s.driveFileId === normalizedFileId),
    );
    try {
      const updated = await deps.bookSourceRepo.updateSources(
        userId,
        book.publicId,
        nextSources,
        now,
      );
      if (updated === null) {
        deps.logger.warn("drive.file.delete_source_book_missing", {
          userId,
          bookId: book.publicId,
          driveFileId: normalizedFileId,
        });
      }
    } catch (err) {
      failedBookIds.push(book.publicId);
      deps.logger.error("drive.file.delete_source_cleanup_failed", {
        userId,
        bookId: book.publicId,
        driveFileId: normalizedFileId,
        ...extractErrorMeta(err),
      });
    }
  }

  try {
    await deps.driveCredentialRepo.touchLastUsed(userId, DRIVE_PROVIDER_GOOGLE, now);
  } catch (err) {
    deps.logger.warn("drive.file.delete_touch_last_used_failed", {
      userId,
      ...extractErrorMeta(err),
    });
  }

  if (failedBookIds.length > 0) {
    deps.logger.error("drive.file.deleted_partial_cleanup_failure", {
      userId,
      driveFileId: normalizedFileId,
      affectedBooks: owningBooks.length,
      failedBooks: failedBookIds.length,
    });
    return {
      driveFileId: normalizedFileId,
      deleted: true,
      isLectorManaged: true,
      cleanupPending: true,
      failedBookIds,
    };
  }

  deps.logger.info("drive.file.deleted", {
    userId,
    isLectorManaged: true,
    affectedBooks: owningBooks.length,
  });

  return {
    driveFileId: normalizedFileId,
    deleted: true,
    isLectorManaged: true,
  };
}
