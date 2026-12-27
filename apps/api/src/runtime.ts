import { randomUUID } from "node:crypto";
import type {
  AnnotationRepository,
  BookPreferencesRepository,
  BookRepository,
  Clock,
  CollectionMembershipRepository,
  CollectionRepository,
  ExternalIdentityRepository,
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
import {
  MongoAnnotationRepository,
  MongoBookPreferencesRepository,
  MongoBookRepository,
  MongoCollectionMembershipRepository,
  MongoCollectionRepository,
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
  type SyncConflictRecord as PersistedSyncConflictRecord,
  type SyncReceiptRecord as PersistedSyncReceiptRecord,
} from "@lector/persistence";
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

  return {
    nodeEnv,
    vercelEnv,
    apiBaseUrl,
    webOrigin,
    mongodbUri,
    sessionSecret,
    googleClientId,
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
    checkDatabaseHealth,
  };
}
