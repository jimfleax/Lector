import { randomUUID } from "node:crypto";
import type {
  AnnotationRepository,
  BookPreferencesRepository,
  BookRepository,
  Clock,
  CollectionMembershipRepository,
  CollectionRepository,
  DriveBookSourceRepository,
  DriveCredentialRepository,
  DriveDownloadTicketService,
  DriveOAuthStateService,
  DriveTokenCipher,
  DriveUseCaseDeps,
  ExternalIdentityRepository,
  GoogleDriveProvider,
  GoogleIdTokenVerifier,
  IdGenerator,
  LoggerPort,
  PullSyncChangesResult,
  ReadingGoalRepository,
  ReadingProgressRepository,
  ReadingSessionRepository,
  SessionRepository,
  SessionTokenService,
  SyncConflictRecord,
  SyncConflictRepository,
  SyncPullRepository,
  SyncReceiptRecord,
  SyncReceiptRepository,
  UserRepository,
  VocabularyEntryRepository,
} from "@lector/application";
import { DRIVE_BOOKS_FOLDER_NAME, DRIVE_ROOT_FOLDER_NAME } from "@lector/domain";
import {
  BookModel,
  MongoAnnotationRepository,
  MongoBookPreferencesRepository,
  MongoBookRepository,
  MongoCollectionMembershipRepository,
  MongoCollectionRepository,
  MongoDriveCredentialRepository,
  MongoExternalIdentityRepository,
  MongoReadingGoalRepository,
  MongoReadingProgressRepository,
  MongoReadingSessionRepository,
  MongoSessionRepository,
  MongoSyncConflictRepository,
  MongoSyncPullRepository,
  MongoSyncReceiptRepository,
  MongoUserRepository,
  MongoVocabularyEntryRepository,
  connectDatabase,
  pingDatabase,
  toBookRecord,
  type BookDoc,
  type SyncConflictRecord as PersistedSyncConflictRecord,
  type SyncReceiptRecord as PersistedSyncReceiptRecord,
} from "@lector/persistence";
import { GoogleDriveClientError, createGoogleDriveClient } from "./drive/google-drive-client.js";
import {
  DriveTokenCryptoError,
  createDriveDownloadTicketService,
  createDriveOAuthStateService,
  createDriveTokenCipher,
} from "./security/drive-crypto.js";
import {
  createGoogleIdTokenVerifier,
  createMetadataLogger,
  generateOpaqueToken,
  hashSessionToken,
} from "./security/index.js";

export interface AppConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly vercelEnv?: "development" | "preview" | "production" | undefined;
  readonly apiBaseUrl: string;
  readonly webOrigin: string;
  readonly mongodbUri?: string | undefined;
  readonly sessionSecret?: string | undefined;
  readonly googleClientId?: string | undefined;
  readonly googleClientSecret?: string | undefined;
  readonly googleDriveRedirectUri?: string | undefined;
  readonly driveTokenEncryptionKey?: string | undefined;
  readonly driveTokenKeyVersion?: number | undefined;
  readonly driveTokenEncryptionKeyPrev?: string | undefined;
  readonly isSecureCookies?: boolean | undefined;
}

export interface CreateAppDeps {
  readonly config?: Partial<AppConfig> | undefined;
  readonly verifier?: GoogleIdTokenVerifier | undefined;
  readonly userRepo?: UserRepository | undefined;
  readonly identityRepo?: ExternalIdentityRepository | undefined;
  readonly sessionRepo?: SessionRepository | undefined;
  readonly bookRepo?: BookRepository | undefined;
  readonly bookPreferencesRepo?: BookPreferencesRepository | undefined;
  readonly collectionRepo?: CollectionRepository | undefined;
  readonly collectionMembershipRepo?: CollectionMembershipRepository | undefined;
  readonly readingProgressRepo?: ReadingProgressRepository | undefined;
  readonly annotationRepo?: AnnotationRepository | undefined;
  readonly vocabularyRepo?: VocabularyEntryRepository | undefined;
  readonly readingSessionRepo?: ReadingSessionRepository | undefined;
  readonly readingGoalRepo?: ReadingGoalRepository | undefined;
  readonly syncReceiptRepo?: SyncReceiptRepository | undefined;
  readonly syncConflictRepo?: SyncConflictRepository | undefined;
  readonly syncPullRepo?: SyncPullRepository | undefined;
  readonly driveCredentialRepo?: DriveCredentialRepository | undefined;
  readonly driveBookSourceRepo?: DriveBookSourceRepository | undefined;
  readonly driveTokenCipher?: DriveTokenCipher | undefined;
  readonly driveOAuthStateService?: DriveOAuthStateService | undefined;
  readonly driveDownloadTicketService?: DriveDownloadTicketService | undefined;
  readonly driveProvider?: GoogleDriveProvider | undefined;
  readonly tokenService?: SessionTokenService | undefined;
  readonly pingDb?: ((timeoutMs: number) => Promise<"ok" | "unavailable">) | undefined;
  readonly ensureDbConnected?: ((uri: string) => Promise<unknown>) | undefined;
  readonly clock?: Clock | undefined;
  readonly idGenerator?: IdGenerator | undefined;
  readonly logger?: LoggerPort | undefined;
}

export interface ResolvedAuthDeps {
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly sessionTokens: SessionTokenService;
}

export interface ResolvedGoogleAuthDeps extends ResolvedAuthDeps {
  readonly externalIdentities: ExternalIdentityRepository;
  readonly googleVerifier: GoogleIdTokenVerifier;
}

export interface ResolvedLibraryDeps {
  readonly books: BookRepository;
  readonly preferences: BookPreferencesRepository;
  readonly collections: CollectionRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly progress: ReadingProgressRepository;
}

export interface ResolvedPhase3Deps {
  readonly books: BookRepository;
  readonly annotations: AnnotationRepository;
  readonly vocabulary: VocabularyEntryRepository;
  readonly readingSessions: ReadingSessionRepository;
  readonly readingGoals: ReadingGoalRepository;
}

export interface ResolvedSyncDeps {
  readonly books: BookRepository;
  readonly bookPreferences: BookPreferencesRepository;
  readonly collections: CollectionRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly progress: ReadingProgressRepository;
  readonly annotations: AnnotationRepository;
  readonly vocabulary: VocabularyEntryRepository;
  readonly goals: ReadingGoalRepository;
  readonly sessions: ReadingSessionRepository;
  readonly receipts: SyncReceiptRepository;
  readonly conflicts: SyncConflictRepository;
  readonly pull: SyncPullRepository;
  readonly directPull?:
    | ((
        ownerId: string,
        options: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
      ) => Promise<PullSyncChangesResult>)
    | undefined;
}

export type ResolvedDriveDeps = DriveUseCaseDeps;

function createMongoDriveCredentialAdapter(
  repo: MongoDriveCredentialRepository,
): DriveCredentialRepository {
  return {
    findByUserProvider: (userId, provider) => repo.findByUser(userId, provider),
    upsertConnected: (input) =>
      repo.upsert({
        userId: input.userId,
        provider: input.provider,
        encryptedRefreshToken: input.encryptedRefreshToken,
        grantedScopes: input.grantedScopes,
        status: "connected",
        connectedAt: input.connectedAt,
        updatedAt: input.updatedAt,
        revocationAttempts: 0,
        lastRevocationErrorCode: null,
        lastErrorCode: null,
        schemaVersion: input.schemaVersion,
      }),
    updateFolders: (userId, provider, folders) =>
      repo.updateStatus(userId, provider, {
        status: "connected",
        lectorFolderId: folders.lectorFolderId,
        lectorBooksFolderId: folders.lectorBooksFolderId,
        updatedAt: folders.updatedAt,
      }),
    async touchLastUsed(userId, provider, usedAt) {
      const existing = await repo.findByUser(userId, provider);
      if (existing === null) return;
      await repo.updateStatus(userId, provider, {
        status: existing.status,
        lastUsedAt: usedAt,
        updatedAt: usedAt,
      });
    },
    markRevocationPending: (userId, provider, requestedAt, errorCode) =>
      repo.updateStatus(userId, provider, {
        status: "revocation_pending",
        revocationRequestedAt: requestedAt,
        ...(errorCode !== undefined ? { lastRevocationErrorCode: errorCode } : {}),
        updatedAt: requestedAt,
      }),
    async incrementRevocationAttempt(userId, provider, attemptedAt, errorCode) {
      const existing = await repo.findByUser(userId, provider);
      if (existing === null) return null;
      return repo.updateStatus(userId, provider, {
        status: "revocation_pending",
        revocationAttempts: existing.revocationAttempts + 1,
        lastRevocationErrorCode: errorCode,
        updatedAt: attemptedAt,
      });
    },
    markError: (userId, provider, updatedAt, errorCode) =>
      repo.updateStatus(userId, provider, {
        status: "error",
        lastErrorCode: errorCode,
        updatedAt,
      }),
    deleteByUserProvider: (userId, provider) => repo.deleteByUser(userId, provider),
    listPendingRevocations: (limit) => repo.listRevocationPending(limit),
  };
}

function createMongoDriveBookSourceAdapter(): DriveBookSourceRepository {
  return {
    async updateSources(ownerId, bookId, sources, updatedAt) {
      const mapped = sources.map((source) => {
        const entry: Record<string, unknown> = {
          kind: source.kind,
          importedAt: source.importedAt,
        };
        if (source.deviceId !== undefined) entry.deviceId = source.deviceId;
        if (source.driveFileId !== undefined) entry.driveFileId = source.driveFileId;
        if (source.driveRevisionId !== undefined) entry.driveRevisionId = source.driveRevisionId;
        if (source.isLectorManaged !== undefined) entry.isLectorManaged = source.isLectorManaged;
        return entry;
      });
      const updated = await BookModel.findOneAndUpdate(
        { ownerId, publicId: bookId },
        { $set: { sources: mapped, updatedAt } },
        { returnDocument: "after", runValidators: true },
      )
        .lean<BookDoc>()
        .exec();
      return updated === null ? null : toBookRecord(updated);
    },
  };
}

function createDriveTokenCipherAdapter(config: {
  primaryKeyBase64: string;
  primaryKeyVersion: number;
  previousKeyBase64?: string | undefined;
}): DriveTokenCipher {
  const prevVersion = Math.max(1, config.primaryKeyVersion - 1);
  const previousKeys =
    config.previousKeyBase64 !== undefined && prevVersion !== config.primaryKeyVersion
      ? { [String(prevVersion)]: config.previousKeyBase64 }
      : undefined;
  const inner = createDriveTokenCipher({
    primaryKeyBase64: config.primaryKeyBase64,
    primaryKeyVersion: String(config.primaryKeyVersion),
    previousKeys,
  });

  const extractUserId = (aad: string): string => {
    const idx = aad.indexOf(":");
    return idx > 0 ? aad.slice(0, idx) : aad;
  };

  return {
    activeKeyVersion: config.primaryKeyVersion,
    encrypt(plaintext, aad) {
      const env = inner.encrypt(plaintext, extractUserId(aad));
      return {
        alg: env.alg,
        keyVersion: Number(env.keyVersion),
        iv: env.iv,
        authTag: env.authTag,
        ciphertext: env.ciphertext,
      };
    },
    decrypt(envelope, aad) {
      return inner.decrypt(
        {
          alg: envelope.alg,
          keyVersion: String(envelope.keyVersion),
          iv: envelope.iv,
          authTag: envelope.authTag,
          ciphertext: envelope.ciphertext,
        },
        extractUserId(aad),
      );
    },
  };
}

function createDriveOAuthStateAdapter(secret: string, clock: Clock): DriveOAuthStateService {
  const inner = createDriveOAuthStateService(secret);
  return {
    sign(payload) {
      const nowMs = clock.now().getTime();
      const ttlSeconds = Math.max(1, payload.exp - Math.floor(nowMs / 1000));
      return inner.sign({
        userId: payload.userId,
        ttlSeconds,
        nowMs,
      });
    },
    verify(token, expectedUserId, now) {
      try {
        inner.verify(token, expectedUserId, now.getTime());
        return { ok: true };
      } catch (err) {
        if (err instanceof DriveTokenCryptoError) {
          return { ok: false, reason: err.message };
        }
        return { ok: false, reason: "Invalid OAuth state" };
      }
    },
  };
}

function createDriveDownloadTicketAdapter(
  secret: string,
  clock: Clock,
): DriveDownloadTicketService {
  const inner = createDriveDownloadTicketService(secret);
  return {
    sign(claims) {
      const nowMs = clock.now().getTime();
      const ttlSeconds = Math.max(1, claims.exp - Math.floor(nowMs / 1000));
      return inner.sign({
        userId: claims.userId,
        bookId: claims.bookId,
        driveFileId: claims.driveFileId,
        jti: claims.jti,
        ttlSeconds,
        nowMs,
      });
    },
    verify(token, expectedUserId, now) {
      try {
        const claims = inner.verify(token, { userId: expectedUserId }, now.getTime());
        return {
          ok: true,
          bookId: claims.bookId,
          driveFileId: claims.driveFileId,
          jti: claims.jti,
          exp: claims.exp,
        };
      } catch (err) {
        if (err instanceof DriveTokenCryptoError) {
          return { ok: false, reason: err.message };
        }
        return { ok: false, reason: "Invalid download ticket" };
      }
    },
  };
}

function createGoogleDriveProviderAdapter(config: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): GoogleDriveProvider {
  const client = createGoogleDriveClient(config);

  return {
    buildAuthUrl: ({ state }) => client.buildAuthUrl({ state }),
    async exchangeCode({ code }) {
      const res = await client.exchangeCodeForTokens(code);
      return {
        accessToken: res.accessToken,
        refreshToken: res.refreshToken ?? null,
        grantedScopes: res.scope.length > 0 ? res.scope.split(/\s+/) : [],
        expiresInSeconds: res.expiresIn,
      };
    },
    async refreshAccessToken(refreshToken) {
      const res = await client.refreshAccessToken(refreshToken);
      return {
        accessToken: res.accessToken,
        expiresInSeconds: res.expiresIn,
      };
    },
    async revokeToken(token) {
      try {
        const res = await client.revokeToken(token);
        return { revoked: res.revoked, alreadyRevoked: res.alreadyRevoked };
      } catch {
        return { revoked: false, errorCode: "REVOKE_FAILED" };
      }
    },
    async ensureFolder(accessToken) {
      const root = await client.ensureFolder({ accessToken, name: DRIVE_ROOT_FOLDER_NAME });
      const books = await client.ensureFolder({
        accessToken,
        name: DRIVE_BOOKS_FOLDER_NAME,
        parentId: root.id,
      });
      return {
        rootFolderId: root.id,
        booksFolderId: books.id,
        created: root.created || books.created,
      };
    },
    async getFileMetadata(accessToken, fileId) {
      try {
        const meta = await client.getFileMetadata({ accessToken, fileId });
        return {
          id: meta.id,
          name: meta.name,
          mimeType: meta.mimeType,
          sizeBytes: meta.size,
          trashed: meta.trashed,
        };
      } catch (err) {
        if (err instanceof GoogleDriveClientError && err.status === 404) {
          return null;
        }
        throw err;
      }
    },
    async downloadFileStream(accessToken, fileId, options) {
      const res = await client.downloadFileStream({
        accessToken,
        fileId,
        maxBytes: options?.maxBytes,
      });
      const stream: AsyncIterable<Uint8Array> = {
        async *[Symbol.asyncIterator]() {
          const reader = res.stream.getReader();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) yield value;
            }
          } finally {
            reader.releaseLock();
          }
        },
      };
      return {
        stream,
        contentType: res.contentType,
        contentLength: res.contentLength,
      };
    },
    async uploadFile(accessToken, input) {
      const meta = await client.uploadFile({
        accessToken,
        name: input.fileName,
        mimeType: input.mimeType,
        parentId: input.folderId,
        data: input.bytes,
      });
      return {
        fileId: meta.id,
        sizeBytes: meta.size,
        mimeType: meta.mimeType,
      };
    },
    async deleteFile(accessToken, fileId) {
      await client.deleteFile({ accessToken, fileId });
    },
  };
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

function adaptPersistedReceipt(record: PersistedSyncReceiptRecord): SyncReceiptRecord {
  return {
    ownerId: record.ownerId,
    operationId: record.operationId,
    deviceId: record.deviceId,
    sequence: 0,
    entityType: record.entityType,
    entityPublicId: record.entityPublicId,
    operationType: record.operationType,
    status: record.status,
    ...(record.serverRevision !== undefined && record.serverRevision !== null
      ? { resultRevision: record.serverRevision }
      : {}),
    ...(record.conflictId !== undefined && record.conflictId !== null
      ? { conflictId: record.conflictId }
      : {}),
    ...(record.reason !== undefined && record.reason !== null ? { errorCode: record.reason } : {}),
    completedAt: record.appliedAt,
    expiresAt: record.expiresAt,
  };
}

function createMongoSyncReceiptAdapter(repo: MongoSyncReceiptRepository): SyncReceiptRepository {
  return {
    async findByOwnerOperation(ownerId, operationId) {
      const found = await repo.findByOperationId(ownerId, operationId);
      return found === null ? null : adaptPersistedReceipt(found);
    },
    async create(receipt) {
      const created = await repo.create({
        ownerId: receipt.ownerId,
        operationId: receipt.operationId,
        deviceId: receipt.deviceId,
        entityType: receipt.entityType,
        entityPublicId: receipt.entityPublicId,
        operationType: receipt.operationType,
        status: receipt.status,
        serverRevision: receipt.resultRevision ?? null,
        conflictId: receipt.conflictId ?? null,
        reason: receipt.errorCode ?? null,
        appliedAt: receipt.completedAt,
        expiresAt: receipt.expiresAt,
      });
      return {
        ...adaptPersistedReceipt(created),
        sequence: receipt.sequence,
      };
    },
    async getLatestAppliedAt(ownerId) {
      return repo.findLastAppliedAt(ownerId);
    },
  };
}

function adaptPersistedConflict(
  record: PersistedSyncConflictRecord,
  overrides?: {
    readonly operationId?: string | undefined;
    readonly clientCreatedAt?: Date | undefined;
    readonly resolvedRevision?: number | undefined;
    readonly updatedAt?: Date | undefined;
  },
): SyncConflictRecord {
  return {
    conflictId: record.conflictId,
    ownerId: record.ownerId,
    entityType: record.entityType,
    entityPublicId: record.entityPublicId,
    operationId: overrides?.operationId ?? record.conflictId,
    deviceId: record.deviceId ?? "",
    baseRevision: record.baseRevision ?? null,
    serverRevision: record.serverRevision,
    serverSnapshot: record.serverSnapshot,
    clientPayload: record.clientPayload,
    clientCreatedAt: overrides?.clientCreatedAt ?? record.createdAt,
    status: record.status,
    ...(record.resolution !== undefined && record.resolution !== null
      ? { resolution: record.resolution }
      : {}),
    ...(overrides?.resolvedRevision !== undefined
      ? { resolvedRevision: overrides.resolvedRevision }
      : {}),
    ...(record.resolvedAt instanceof Date ? { resolvedAt: record.resolvedAt } : {}),
    createdAt: record.createdAt,
    updatedAt: overrides?.updatedAt ?? record.resolvedAt ?? record.createdAt,
    ...(record.expiresAt instanceof Date ? { expiresAt: record.expiresAt } : {}),
  };
}

function createMongoSyncConflictAdapter(repo: MongoSyncConflictRepository): SyncConflictRepository {
  return {
    async create(conflict) {
      const created = await repo.create({
        conflictId: conflict.conflictId,
        ownerId: conflict.ownerId,
        entityType: conflict.entityType,
        entityPublicId: conflict.entityPublicId,
        serverSnapshot: conflict.serverSnapshot,
        clientPayload: conflict.clientPayload,
        serverRevision: conflict.serverRevision,
        baseRevision: conflict.baseRevision ?? null,
        deviceId: conflict.deviceId,
        createdAt: conflict.createdAt,
      });
      return adaptPersistedConflict(created, {
        operationId: conflict.operationId,
        clientCreatedAt: conflict.clientCreatedAt,
        updatedAt: conflict.updatedAt,
      });
    },
    async findByConflictId(ownerId, conflictId) {
      const found = await repo.findByConflictId(ownerId, conflictId);
      return found === null ? null : adaptPersistedConflict(found);
    },
    async listByOwner(ownerId, options) {
      const page = await repo.listByOwner(ownerId, {
        ...(options?.status !== undefined ? { status: options.status } : {}),
        ...(options?.cursor !== undefined ? { cursor: options.cursor } : {}),
        ...(options?.limit !== undefined ? { limit: options.limit } : {}),
      });
      return {
        items: page.items.map((item) => adaptPersistedConflict(item)),
        nextCursor: page.nextCursor,
      };
    },
    async countOpenByOwner(ownerId) {
      return repo.countOpen(ownerId);
    },
    async markResolved(ownerId, conflictId, patch) {
      const updated = await repo.resolve(ownerId, conflictId, {
        resolution: patch.resolution,
        resolvedAt: patch.resolvedAt,
        expiresAt: patch.expiresAt,
      });
      return updated === null
        ? null
        : adaptPersistedConflict(updated, {
            resolvedRevision: patch.resolvedRevision,
            updatedAt: patch.updatedAt,
          });
    },
  };
}

function createMongoSyncPullAdapter(repo: MongoSyncPullRepository): SyncPullRepository {
  return {
    async listEntityChangesAfter(ownerId, entityType, watermark, limit) {
      const cursor =
        watermark !== null
          ? Buffer.from(
              JSON.stringify({ v: 1, watermarks: { [entityType]: watermark } }),
              "utf8",
            ).toString("base64url")
          : undefined;
      const result = await repo.pull(ownerId, { cursor, limit });
      return result.items
        .filter((item) => item.entityType === entityType)
        .map((item) => ({
          entityType: item.entityType,
          entityPublicId: item.entityPublicId,
          operationType: item.operationType,
          revision: item.revision,
          updatedAt: item.updatedAt,
          deletedAt: item.deletedAt,
          data: item.data,
        }));
    },
  };
}

function readNodeEnv(value: string | undefined): "development" | "test" | "production" {
  if (value === "production" || value === "test" || value === "development") {
    return value;
  }
  return "development";
}

function readVercelEnv(
  value: string | undefined,
): "development" | "preview" | "production" | undefined {
  if (value === "production" || value === "preview" || value === "development") {
    return value;
  }
  return undefined;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolves runtime configuration lazily from injected overrides and process.env.
 * Never throws on missing phase-gated secrets during module import.
 */
export function resolveAppConfig(overrides?: Partial<AppConfig>): AppConfig {
  const nodeEnv = overrides?.nodeEnv ?? readNodeEnv(process.env.NODE_ENV);
  const vercelEnv = overrides?.vercelEnv ?? readVercelEnv(process.env.VERCEL_ENV);
  const apiBaseUrl =
    overrides?.apiBaseUrl ?? nonEmpty(process.env.API_BASE_URL) ?? "http://localhost:3001";
  const webOrigin =
    overrides?.webOrigin ?? nonEmpty(process.env.WEB_ORIGIN) ?? "http://localhost:5173";
  const mongodbUri = overrides?.mongodbUri ?? nonEmpty(process.env.MONGODB_URI);
  const sessionSecret = overrides?.sessionSecret ?? nonEmpty(process.env.SESSION_SECRET);
  const googleClientId = overrides?.googleClientId ?? nonEmpty(process.env.GOOGLE_CLIENT_ID);
  const googleClientSecret =
    overrides?.googleClientSecret ?? nonEmpty(process.env.GOOGLE_CLIENT_SECRET);
  const googleDriveRedirectUri =
    overrides?.googleDriveRedirectUri ?? nonEmpty(process.env.GOOGLE_DRIVE_REDIRECT_URI);
  const driveTokenEncryptionKey =
    overrides?.driveTokenEncryptionKey ?? nonEmpty(process.env.DRIVE_TOKEN_ENCRYPTION_KEY);
  const driveTokenKeyVersion =
    overrides?.driveTokenKeyVersion ?? parsePositiveInt(process.env.DRIVE_TOKEN_KEY_VERSION);
  const driveTokenEncryptionKeyPrev =
    overrides?.driveTokenEncryptionKeyPrev ?? nonEmpty(process.env.DRIVE_TOKEN_ENCRYPTION_KEY_PREV);

  return {
    nodeEnv,
    vercelEnv,
    apiBaseUrl,
    webOrigin,
    mongodbUri,
    sessionSecret,
    googleClientId,
    googleClientSecret,
    googleDriveRedirectUri,
    driveTokenEncryptionKey,
    driveTokenKeyVersion,
    driveTokenEncryptionKeyPrev,
    isSecureCookies: overrides?.isSecureCookies,
  };
}

export function shouldUseSecureCookies(config: AppConfig): boolean {
  if (config.isSecureCookies !== undefined) {
    return config.isSecureCookies;
  }
  return (
    config.nodeEnv === "production" ||
    config.apiBaseUrl.startsWith("https://") ||
    config.webOrigin.startsWith("https://")
  );
}

export function isStrictProduction(config: AppConfig): boolean {
  return config.nodeEnv === "production" && config.vercelEnv !== "preview";
}

export function createDefaultLogger(): LoggerPort {
  const metadataLogger = createMetadataLogger();
  return {
    info: (event, meta) => metadataLogger.info(event, meta ? { ...meta } : undefined),
    warn: (event, meta) => metadataLogger.warn(event, meta ? { ...meta } : undefined),
    error: (event, meta) => metadataLogger.error(event, meta ? { ...meta } : undefined),
  };
}

export function createSessionTokenService(sessionSecret: string): SessionTokenService {
  return {
    generateRawToken: () => generateOpaqueToken(),
    hashToken: (rawToken: string) => hashSessionToken(rawToken, sessionSecret),
  };
}

export interface LazyRuntime {
  readonly getConfig: () => AppConfig;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
  readonly resolveAuthDeps: () => Promise<ResolvedAuthDeps | null>;
  readonly resolveGoogleAuthDeps: () => Promise<ResolvedGoogleAuthDeps | null>;
  readonly resolveLibraryDeps: () => Promise<ResolvedLibraryDeps | null>;
  readonly resolvePhase3Deps: () => Promise<ResolvedPhase3Deps | null>;
  readonly resolveSyncDeps: () => Promise<ResolvedSyncDeps | null>;
  readonly resolveDriveDeps: () => Promise<ResolvedDriveDeps | null>;
  readonly checkDatabaseHealth: (
    timeoutMs: number,
  ) => Promise<"ok" | "unavailable" | "unconfigured">;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Operation timed out"));
      }, timeoutMs);
    });
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function createLazyRuntime(deps: CreateAppDeps = {}): LazyRuntime {
  const clock: Clock = deps.clock ?? { now: () => new Date() };
  const idGenerator: IdGenerator = deps.idGenerator ?? { generate: () => randomUUID() };
  const logger: LoggerPort = deps.logger ?? createDefaultLogger();
  const ensureDbConnected = deps.ensureDbConnected ?? connectDatabase;

  let cachedMongoUserRepo: UserRepository | undefined;
  let cachedMongoIdentityRepo: ExternalIdentityRepository | undefined;
  let cachedMongoSessionRepo: SessionRepository | undefined;
  let cachedMongoBookRepo: BookRepository | undefined;
  let cachedMongoBookPreferencesRepo: BookPreferencesRepository | undefined;
  let cachedMongoCollectionRepo: CollectionRepository | undefined;
  let cachedMongoCollectionMembershipRepo: CollectionMembershipRepository | undefined;
  let cachedMongoReadingProgressRepo: ReadingProgressRepository | undefined;
  let cachedMongoAnnotationRepo: AnnotationRepository | undefined;
  let cachedMongoVocabularyRepo: VocabularyEntryRepository | undefined;
  let cachedMongoReadingSessionRepo: ReadingSessionRepository | undefined;
  let cachedMongoReadingGoalRepo: ReadingGoalRepository | undefined;
  let cachedMongoSyncReceiptRepo: SyncReceiptRepository | undefined;
  let cachedMongoSyncConflictRepo: SyncConflictRepository | undefined;
  let cachedMongoSyncPullRawRepo: MongoSyncPullRepository | undefined;
  let cachedMongoSyncPullRepo: SyncPullRepository | undefined;
  let cachedMongoDriveCredentialRepo: DriveCredentialRepository | undefined;
  let cachedMongoDriveBookSourceRepo: DriveBookSourceRepository | undefined;
  let cachedDriveTokenCipher: { cacheKey: string; cipher: DriveTokenCipher } | undefined;
  let cachedDriveOAuthState: { secret: string; service: DriveOAuthStateService } | undefined;
  let cachedDriveDownloadTicket:
    | { secret: string; service: DriveDownloadTicketService }
    | undefined;
  let cachedDriveProvider: { cacheKey: string; provider: GoogleDriveProvider } | undefined;
  let cachedTokenService: { secret: string; service: SessionTokenService } | undefined;
  let cachedVerifier: { clientId: string; verifier: GoogleIdTokenVerifier } | undefined;

  const getConfig = (): AppConfig => resolveAppConfig(deps.config);

  const ensureReposConnected = async (config: AppConfig): Promise<boolean> => {
    const needsMongo =
      deps.userRepo === undefined ||
      deps.identityRepo === undefined ||
      deps.sessionRepo === undefined;
    if (!needsMongo) {
      return true;
    }
    if (config.mongodbUri === undefined) {
      return false;
    }
    await ensureDbConnected(config.mongodbUri);
    return true;
  };

  const getUserRepo = (): UserRepository => {
    if (deps.userRepo !== undefined) {
      return deps.userRepo;
    }
    cachedMongoUserRepo ??= new MongoUserRepository();
    return cachedMongoUserRepo;
  };

  const getIdentityRepo = (): ExternalIdentityRepository => {
    if (deps.identityRepo !== undefined) {
      return deps.identityRepo;
    }
    cachedMongoIdentityRepo ??= new MongoExternalIdentityRepository();
    return cachedMongoIdentityRepo;
  };

  const getSessionRepo = (): SessionRepository => {
    if (deps.sessionRepo !== undefined) {
      return deps.sessionRepo;
    }
    cachedMongoSessionRepo ??= new MongoSessionRepository();
    return cachedMongoSessionRepo;
  };

  const getBookRepo = (): BookRepository => {
    if (deps.bookRepo !== undefined) {
      return deps.bookRepo;
    }
    cachedMongoBookRepo ??= new MongoBookRepository();
    return cachedMongoBookRepo;
  };

  const getBookPreferencesRepo = (): BookPreferencesRepository => {
    if (deps.bookPreferencesRepo !== undefined) {
      return deps.bookPreferencesRepo;
    }
    cachedMongoBookPreferencesRepo ??= new MongoBookPreferencesRepository();
    return cachedMongoBookPreferencesRepo;
  };

  const getCollectionRepo = (): CollectionRepository => {
    if (deps.collectionRepo !== undefined) {
      return deps.collectionRepo;
    }
    cachedMongoCollectionRepo ??= new MongoCollectionRepository();
    return cachedMongoCollectionRepo;
  };

  const getCollectionMembershipRepo = (): CollectionMembershipRepository => {
    if (deps.collectionMembershipRepo !== undefined) {
      return deps.collectionMembershipRepo;
    }
    cachedMongoCollectionMembershipRepo ??= new MongoCollectionMembershipRepository();
    return cachedMongoCollectionMembershipRepo;
  };

  const getReadingProgressRepo = (): ReadingProgressRepository => {
    if (deps.readingProgressRepo !== undefined) {
      return deps.readingProgressRepo;
    }
    cachedMongoReadingProgressRepo ??= new MongoReadingProgressRepository();
    return cachedMongoReadingProgressRepo;
  };

  const getAnnotationRepo = (): AnnotationRepository => {
    if (deps.annotationRepo !== undefined) {
      return deps.annotationRepo;
    }
    cachedMongoAnnotationRepo ??= new MongoAnnotationRepository();
    return cachedMongoAnnotationRepo;
  };

  const getVocabularyRepo = (): VocabularyEntryRepository => {
    if (deps.vocabularyRepo !== undefined) {
      return deps.vocabularyRepo;
    }
    cachedMongoVocabularyRepo ??= new MongoVocabularyEntryRepository();
    return cachedMongoVocabularyRepo;
  };

  const getReadingSessionRepo = (): ReadingSessionRepository => {
    if (deps.readingSessionRepo !== undefined) {
      return deps.readingSessionRepo;
    }
    cachedMongoReadingSessionRepo ??= new MongoReadingSessionRepository();
    return cachedMongoReadingSessionRepo;
  };

  const getReadingGoalRepo = (): ReadingGoalRepository => {
    if (deps.readingGoalRepo !== undefined) {
      return deps.readingGoalRepo;
    }
    cachedMongoReadingGoalRepo ??= new MongoReadingGoalRepository();
    return cachedMongoReadingGoalRepo;
  };

  const getSyncReceiptRepo = (): SyncReceiptRepository => {
    if (deps.syncReceiptRepo !== undefined) {
      return deps.syncReceiptRepo;
    }
    cachedMongoSyncReceiptRepo ??= createMongoSyncReceiptAdapter(new MongoSyncReceiptRepository());
    return cachedMongoSyncReceiptRepo;
  };

  const getSyncConflictRepo = (): SyncConflictRepository => {
    if (deps.syncConflictRepo !== undefined) {
      return deps.syncConflictRepo;
    }
    cachedMongoSyncConflictRepo ??= createMongoSyncConflictAdapter(
      new MongoSyncConflictRepository(),
    );
    return cachedMongoSyncConflictRepo;
  };

  const getSyncPullRawRepo = (): MongoSyncPullRepository => {
    cachedMongoSyncPullRawRepo ??= new MongoSyncPullRepository();
    return cachedMongoSyncPullRawRepo;
  };

  const getSyncPullRepo = (): SyncPullRepository => {
    if (deps.syncPullRepo !== undefined) {
      return deps.syncPullRepo;
    }
    cachedMongoSyncPullRepo ??= createMongoSyncPullAdapter(getSyncPullRawRepo());
    return cachedMongoSyncPullRepo;
  };

  const getTokenService = (config: AppConfig): SessionTokenService | null => {
    if (deps.tokenService !== undefined) {
      return deps.tokenService;
    }
    if (config.sessionSecret === undefined || config.sessionSecret.length < 32) {
      return null;
    }
    if (cachedTokenService?.secret !== config.sessionSecret) {
      cachedTokenService = {
        secret: config.sessionSecret,
        service: createSessionTokenService(config.sessionSecret),
      };
    }
    return cachedTokenService.service;
  };

  const getVerifier = (config: AppConfig): GoogleIdTokenVerifier | null => {
    if (deps.verifier !== undefined) {
      return deps.verifier;
    }
    if (config.googleClientId === undefined) {
      return null;
    }
    if (cachedVerifier?.clientId !== config.googleClientId) {
      cachedVerifier = {
        clientId: config.googleClientId,
        verifier: createGoogleIdTokenVerifier({ clientId: config.googleClientId }),
      };
    }
    return cachedVerifier.verifier;
  };

  const resolveAuthDeps = async (): Promise<ResolvedAuthDeps | null> => {
    const config = getConfig();
    const sessionTokens = getTokenService(config);
    if (sessionTokens === null) {
      return null;
    }

    const needsMongo = deps.userRepo === undefined || deps.sessionRepo === undefined;
    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    return {
      users: getUserRepo(),
      sessions: getSessionRepo(),
      sessionTokens,
    };
  };

  const resolveGoogleAuthDeps = async (): Promise<ResolvedGoogleAuthDeps | null> => {
    const config = getConfig();
    const sessionTokens = getTokenService(config);
    const googleVerifier = getVerifier(config);
    if (sessionTokens === null || googleVerifier === null) {
      return null;
    }

    const connected = await ensureReposConnected(config);
    if (!connected) {
      return null;
    }

    return {
      users: getUserRepo(),
      externalIdentities: getIdentityRepo(),
      sessions: getSessionRepo(),
      googleVerifier,
      sessionTokens,
    };
  };

  const resolveLibraryDeps = async (): Promise<ResolvedLibraryDeps | null> => {
    const config = getConfig();
    const needsMongo =
      deps.bookRepo === undefined ||
      deps.bookPreferencesRepo === undefined ||
      deps.collectionRepo === undefined ||
      deps.collectionMembershipRepo === undefined ||
      deps.readingProgressRepo === undefined;
    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    return {
      books: getBookRepo(),
      preferences: getBookPreferencesRepo(),
      collections: getCollectionRepo(),
      memberships: getCollectionMembershipRepo(),
      progress: getReadingProgressRepo(),
    };
  };

  const resolvePhase3Deps = async (): Promise<ResolvedPhase3Deps | null> => {
    const config = getConfig();
    const needsMongo =
      deps.bookRepo === undefined ||
      deps.annotationRepo === undefined ||
      deps.vocabularyRepo === undefined ||
      deps.readingSessionRepo === undefined ||
      deps.readingGoalRepo === undefined;
    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    return {
      books: getBookRepo(),
      annotations: getAnnotationRepo(),
      vocabulary: getVocabularyRepo(),
      readingSessions: getReadingSessionRepo(),
      readingGoals: getReadingGoalRepo(),
    };
  };

  const resolveSyncDeps = async (): Promise<ResolvedSyncDeps | null> => {
    const config = getConfig();
    const needsMongo =
      deps.bookRepo === undefined ||
      deps.bookPreferencesRepo === undefined ||
      deps.collectionRepo === undefined ||
      deps.collectionMembershipRepo === undefined ||
      deps.readingProgressRepo === undefined ||
      deps.annotationRepo === undefined ||
      deps.vocabularyRepo === undefined ||
      deps.readingGoalRepo === undefined ||
      deps.readingSessionRepo === undefined ||
      deps.syncReceiptRepo === undefined ||
      deps.syncConflictRepo === undefined ||
      deps.syncPullRepo === undefined;
    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    const directPull =
      deps.syncPullRepo === undefined
        ? (
            ownerId: string,
            options: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
          ) => getSyncPullRawRepo().pull(ownerId, options)
        : undefined;

    return {
      books: getBookRepo(),
      bookPreferences: getBookPreferencesRepo(),
      collections: getCollectionRepo(),
      memberships: getCollectionMembershipRepo(),
      progress: getReadingProgressRepo(),
      annotations: getAnnotationRepo(),
      vocabulary: getVocabularyRepo(),
      goals: getReadingGoalRepo(),
      sessions: getReadingSessionRepo(),
      receipts: getSyncReceiptRepo(),
      conflicts: getSyncConflictRepo(),
      pull: getSyncPullRepo(),
      directPull,
    };
  };

  const resolveDriveDeps = async (): Promise<ResolvedDriveDeps | null> => {
    const config = getConfig();

    const needsMongo =
      deps.driveCredentialRepo === undefined ||
      deps.bookRepo === undefined ||
      deps.driveBookSourceRepo === undefined;
    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    let tokenCipher = deps.driveTokenCipher;
    if (tokenCipher === undefined) {
      if (config.driveTokenEncryptionKey === undefined) {
        return null;
      }
      const keyVersion = config.driveTokenKeyVersion ?? 1;
      const cacheKey = `${keyVersion}:${config.driveTokenEncryptionKey}:${config.driveTokenEncryptionKeyPrev ?? ""}`;
      if (cachedDriveTokenCipher?.cacheKey !== cacheKey) {
        try {
          cachedDriveTokenCipher = {
            cacheKey,
            cipher: createDriveTokenCipherAdapter({
              primaryKeyBase64: config.driveTokenEncryptionKey,
              primaryKeyVersion: keyVersion,
              previousKeyBase64: config.driveTokenEncryptionKeyPrev,
            }),
          };
        } catch {
          return null;
        }
      }
      tokenCipher = cachedDriveTokenCipher.cipher;
    }

    let oauthStateService = deps.driveOAuthStateService;
    if (oauthStateService === undefined) {
      if (config.sessionSecret === undefined || config.sessionSecret.length < 32) {
        return null;
      }
      if (cachedDriveOAuthState?.secret !== config.sessionSecret) {
        cachedDriveOAuthState = {
          secret: config.sessionSecret,
          service: createDriveOAuthStateAdapter(config.sessionSecret, clock),
        };
      }
      oauthStateService = cachedDriveOAuthState.service;
    }

    let downloadTicketService = deps.driveDownloadTicketService;
    if (downloadTicketService === undefined) {
      if (config.sessionSecret === undefined || config.sessionSecret.length < 32) {
        return null;
      }
      if (cachedDriveDownloadTicket?.secret !== config.sessionSecret) {
        cachedDriveDownloadTicket = {
          secret: config.sessionSecret,
          service: createDriveDownloadTicketAdapter(config.sessionSecret, clock),
        };
      }
      downloadTicketService = cachedDriveDownloadTicket.service;
    }

    let driveProvider = deps.driveProvider;
    if (driveProvider === undefined) {
      if (
        config.googleClientId === undefined ||
        config.googleClientSecret === undefined ||
        config.googleDriveRedirectUri === undefined
      ) {
        return null;
      }
      const cacheKey = `${config.googleClientId}:${config.googleClientSecret}:${config.googleDriveRedirectUri}`;
      if (cachedDriveProvider?.cacheKey !== cacheKey) {
        cachedDriveProvider = {
          cacheKey,
          provider: createGoogleDriveProviderAdapter({
            clientId: config.googleClientId,
            clientSecret: config.googleClientSecret,
            redirectUri: config.googleDriveRedirectUri,
          }),
        };
      }
      driveProvider = cachedDriveProvider.provider;
    }

    let driveCredentialRepo = deps.driveCredentialRepo;
    if (driveCredentialRepo === undefined) {
      cachedMongoDriveCredentialRepo ??= createMongoDriveCredentialAdapter(
        new MongoDriveCredentialRepository(),
      );
      driveCredentialRepo = cachedMongoDriveCredentialRepo;
    }

    let bookSourceRepo = deps.driveBookSourceRepo;
    if (bookSourceRepo === undefined) {
      cachedMongoDriveBookSourceRepo ??= createMongoDriveBookSourceAdapter();
      bookSourceRepo = cachedMongoDriveBookSourceRepo;
    }

    return {
      driveCredentialRepo,
      bookRepo: getBookRepo(),
      bookSourceRepo,
      tokenCipher,
      oauthStateService,
      downloadTicketService,
      driveProvider,
      clock,
      idGenerator,
      logger,
    };
  };

  const checkDatabaseHealth = async (
    timeoutMs: number,
  ): Promise<"ok" | "unavailable" | "unconfigured"> => {
    if (deps.pingDb !== undefined) {
      try {
        return await withTimeout(deps.pingDb(timeoutMs), timeoutMs);
      } catch {
        return "unavailable";
      }
    }

    const config = getConfig();
    if (config.mongodbUri === undefined) {
      return "unconfigured";
    }

    try {
      await withTimeout(ensureDbConnected(config.mongodbUri), timeoutMs);
      return await pingDatabase(timeoutMs);
    } catch {
      return "unavailable";
    }
  };

  return {
    getConfig,
    clock,
    idGenerator,
    logger,
    resolveAuthDeps,
    resolveGoogleAuthDeps,
    resolveLibraryDeps,
    resolvePhase3Deps,
    resolveSyncDeps,
    resolveDriveDeps,
    checkDatabaseHealth,
  };
}
