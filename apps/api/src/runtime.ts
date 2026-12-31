import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  AiCircuitBreaker,
  AiUnavailableError,
  NotFoundError,
  type AccountDeletionExecutorPort,
  type AiAllowlistProvider,
  type AiCacheRepository,
  type AiProvider,
  type AiQuotaLimits,
  type AiUsageRepository,
  type AnnotationRepository,
  type BookPreferencesRepository,
  type BookRepository,
  type CatalogBookLookupPort,
  type CatalogEntryRepository,
  type CatalogHashPort,
  type CatalogImportReceiptPort,
  type CatalogProviderPort,
  type CatalogProviderStateRepository,
  type CatalogQueryCachePayload,
  type CatalogQueryCacheRepository,
  type Clock,
  type CollectionMembershipRepository,
  type CollectionRepository,
  type DeletionJobRepository,
  type DeletionJobRepositoryWithClaim,
  type DeletionTokenPort,
  type DiscoveryCatalogPort,
  type DriveBookSourceRepository,
  type DriveCredentialRepository,
  type DriveDownloadTicketService,
  type DriveOAuthStateService,
  type DriveTokenCipher,
  type DriveUseCaseDeps,
  type ExportArchiveBuilderPort,
  type ExportDataSourcePort,
  type ExportJobRepository,
  type ExternalIdentityRepository,
  type GoogleDriveProvider,
  type GoogleIdTokenVerifier,
  type HashService,
  type IdGenerator,
  type LoggerPort,
  type PullSyncChangesResult,
  type ReadingGoalRepository,
  type ReadingProgressRepository,
  type ReadingSessionRepository,
  type ReviewRepository,
  type SessionRepository,
  type SessionTokenService,
  type SyncConflictRecord,
  type SyncConflictRepository,
  type SyncPullEntityChange,
  type SyncPullRepository,
  type SyncReceiptRecord,
  type SyncReceiptRepository,
  type UserRepository,
  type VocabularyEntryRepository,
} from "@lector/application";
import {
  AI_CONSENT_VERSION,
  DRIVE_BOOKS_FOLDER_NAME,
  DRIVE_ROOT_FOLDER_NAME,
  EXPORT_LIMITS,
  type AiAllowlist,
  type AiRetentionClass,
  type DeletionJobRecord,
  type DeletionStepName,
  type DriveProvider,
  type PublicId,
  type SyncEntityType,
  type SyncOperationType,
} from "@lector/domain";
import {
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CatalogImportReceiptModel,
  CollectionMembershipModel,
  CollectionModel,
  DesktopAuthHandoffModel,
  MongoAiCacheRepository,
  MongoAiUsageRepository,
  MongoAnnotationRepository,
  MongoBookPreferencesRepository,
  MongoBookRepository,
  MongoCatalogEntryRepository,
  MongoCatalogProviderStateRepository,
  MongoCatalogQueryCacheRepository,
  MongoCollectionMembershipRepository,
  MongoCollectionRepository,
  MongoDeletionJobRepository,
  MongoDriveCredentialRepository,
  MongoExportJobRepository,
  MongoExternalIdentityRepository,
  MongoReadingGoalRepository,
  MongoReadingProgressRepository,
  MongoReadingSessionRepository,
  MongoReviewRepository,
  MongoSessionRepository,
  MongoSyncConflictRepository,
  MongoSyncPullRepository,
  MongoSyncReceiptRepository,
  MongoUserRepository,
  MongoVocabularyEntryRepository,
  ReadingGoalModel,
  ReadingProgressModel,
  ReadingSessionModel,
  ReviewModel,
  UserModel,
  VocabularyEntryModel,
  connectDatabase,
  createDesktopAuthHandoffRepository,
  findBookByOwnerAndCatalogId,
  isDuplicateKeyError,
  listOwnedBooksForMatching,
  listOwnedCatalogIds,
  pingDatabase,
  purgeUserAiPrivateCache,
  purgeUserData,
  purgeUserIdentityAndRecord,
  purgeUserSessions,
  purgeUserSyncState,
  toBookRecord,
  toReadingSessionRecord,
  toReviewRecord,
  translatePersistenceError,
  type AnnotationDoc,
  type BookDoc,
  type CatalogImportReceiptDoc,
  type CollectionDoc,
  type DesktopAuthHandoffRepository,
  type ReadingGoalDoc,
  type ReadingProgressDoc,
  type ReadingSessionDoc,
  type ReviewDoc,
  type SyncConflictRecord as PersistedSyncConflictRecord,
  type SyncReceiptRecord as PersistedSyncReceiptRecord,
  type UserDoc,
  type VocabularyEntryDoc,
} from "@lector/persistence";
import {
  createDisabledAiAllowlist,
  createStaticAiAllowlistProvider,
  loadAiAllowlistFromFile,
  loadDefaultAiAllowlist,
} from "./ai/allowlist-loader.js";
import { ModelCooldownTracker, WaterfallAiClient } from "./ai/waterfall-client.js";
import {
  type CatalogProviderAdapter,
  createDoabOapenAdapter,
  createGutenbergIndexAdapter,
  createOpenLibraryIaAdapter,
  createWikisourceAdapter,
} from "./catalog/providers/index.js";
import {
  type SafeOutboundFetcher,
  createSafeOutboundFetcher,
} from "./catalog/safe-outbound-fetcher.js";
import { loadGutenbergSeedCatalogEntries } from "./catalog/seed-loader.js";
import { createFileDiscoveryCatalogPort } from "./discovery/catalog-loader.js";
import {
  type ReadingQuoteService,
  createReadingQuoteService,
} from "./discovery/reading-quote-service.js";
import { GoogleDriveClientError, createGoogleDriveClient } from "./drive/google-drive-client.js";
import { createFflateZipAdapter } from "./export/fflate-zip-adapter.js";
import type { MaintenancePurgeTombstonesFn } from "./maintenance-routes.js";
import {
  type DesktopCodeExchanger,
  exchangeGoogleDesktopAuthCode,
} from "./security/desktop-oauth.js";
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
  type HttpRateLimiter,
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
  readonly googleDesktopClientId?: string | undefined;
  readonly googleDesktopClientSecret?: string | undefined;
  readonly googleDriveRedirectUri?: string | undefined;
  readonly driveTokenEncryptionKey?: string | undefined;
  readonly driveTokenKeyVersion?: number | undefined;
  readonly driveTokenKeyVersionPrev?: number | undefined;
  readonly driveTokenEncryptionKeyPrev?: string | undefined;
  readonly geminiApiKey?: string | undefined;
  readonly mistralApiKey?: string | undefined;
  readonly cloudflareAccountId?: string | undefined;
  readonly cloudflareAiApiToken?: string | undefined;
  readonly apiNinjasApiKey?: string | undefined;
  readonly apiNinjasQuoteCategory?: string | undefined;
  readonly aiAllowlistPath?: string | undefined;
  readonly isSecureCookies?: boolean | undefined;
}

export interface CreateAppDeps {
  readonly config?: Partial<AppConfig> | undefined;
  readonly verifier?: GoogleIdTokenVerifier | undefined;
  readonly desktopVerifier?: GoogleIdTokenVerifier | undefined;
  readonly desktopCodeExchanger?: DesktopCodeExchanger | undefined;
  readonly desktopAuthHandoffRepo?: DesktopAuthHandoffRepository | undefined;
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
  readonly aiProvider?: AiProvider | undefined;
  readonly aiAllowlistProvider?: AiAllowlistProvider | undefined;
  readonly aiCacheRepo?: AiCacheRepository | undefined;
  readonly aiUsageRepo?: AiUsageRepository | undefined;
  readonly aiHashService?: HashService | undefined;
  readonly aiCircuitBreaker?: AiCircuitBreaker | undefined;
  readonly aiQuotaLimits?: AiQuotaLimits | undefined;
  readonly aiDisclosureWarnings?: readonly string[] | undefined;
  readonly discoveryCatalogPort?: DiscoveryCatalogPort | undefined;
  readonly readingQuoteService?: ReadingQuoteService | undefined;
  readonly catalogEntryRepo?: CatalogEntryRepository | undefined;
  readonly catalogCacheRepo?: CatalogQueryCacheRepository | undefined;
  readonly catalogProviderStateRepo?: CatalogProviderStateRepository | undefined;
  readonly catalogProviders?: readonly CatalogProviderPort[] | undefined;
  readonly catalogOutboundFetcher?: SafeOutboundFetcher | undefined;
  readonly catalogImportReceiptPort?: CatalogImportReceiptPort | undefined;
  readonly catalogBookLookupPort?: CatalogBookLookupPort | undefined;
  readonly catalogHashPort?: CatalogHashPort | undefined;
  readonly reviewRepo?: ReviewRepository | undefined;
  readonly exportJobRepo?: ExportJobRepository | undefined;
  readonly exportDataSource?: ExportDataSourcePort | undefined;
  readonly exportArchiveBuilder?: ExportArchiveBuilderPort | undefined;
  readonly deletionJobRepo?: DeletionJobRepository | undefined;
  readonly deletionExecutor?: AccountDeletionExecutorPort | undefined;
  readonly deletionTokenPort?: DeletionTokenPort | undefined;
  readonly tokenService?: SessionTokenService | undefined;
  readonly pingDb?: ((timeoutMs: number) => Promise<"ok" | "unavailable">) | undefined;
  readonly ensureDbConnected?: ((uri: string) => Promise<unknown>) | undefined;
  readonly isShuttingDown?: (() => boolean) | undefined;
  readonly clock?: Clock | undefined;
  readonly idGenerator?: IdGenerator | undefined;
  readonly logger?: LoggerPort | undefined;
  /** Optional HTTP rate limiter override. Pass `null` to disable in flood tests. */
  readonly rateLimiter?: HttpRateLimiter | null | undefined;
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

export interface ResolvedDesktopGoogleAuthDeps extends ResolvedGoogleAuthDeps {
  readonly clientId: string;
  readonly clientSecret?: string | undefined;
  readonly codeExchanger: DesktopCodeExchanger;
}

export interface ResolvedDesktopHandoffDeps extends ResolvedAuthDeps {
  readonly handoffs: DesktopAuthHandoffRepository;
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

export interface ResolvedAiDeps {
  readonly aiProvider: AiProvider;
  readonly allowlistProvider: AiAllowlistProvider;
  readonly cacheRepo: AiCacheRepository;
  readonly usageRepo: AiUsageRepository;
  readonly hashService: HashService;
  readonly circuitBreaker: AiCircuitBreaker;
  readonly consentVersion: string;
  readonly quotaLimits?: AiQuotaLimits | undefined;
  readonly disclosureWarnings: readonly string[];
}

export interface ResolvedCatalogDeps {
  readonly entryRepo: CatalogEntryRepository;
  readonly cacheRepo: CatalogQueryCacheRepository;
  readonly providerStateRepo: CatalogProviderStateRepository;
  readonly providers: readonly CatalogProviderPort[];
  readonly outboundFetcher: SafeOutboundFetcher;
  readonly importReceiptPort: CatalogImportReceiptPort;
  readonly bookLookupPort: CatalogBookLookupPort;
  readonly bookRepo: BookRepository;
  readonly hashPort: CatalogHashPort;
  readonly logger: LoggerPort;
}

export interface ResolvedPhase7Deps {
  readonly users: UserRepository;
  readonly books: BookRepository;
  readonly catalogPort: DiscoveryCatalogPort;
  readonly reviewRepo: ReviewRepository;
  readonly exportJobRepo: ExportJobRepository;
  readonly exportDataSource: ExportDataSourcePort;
  readonly exportArchiveBuilder: ExportArchiveBuilderPort;
  readonly deletionJobRepo: DeletionJobRepository;
  readonly deletionExecutor: AccountDeletionExecutorPort;
  readonly deletionTokenPort: DeletionTokenPort;
}

const DEFAULT_DRIVE_PROVIDER: DriveProvider = "google_drive";
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

export function createMongoExportJobAdapter(repo: MongoExportJobRepository): ExportJobRepository {
  return {
    create: (job) => repo.create(job),
    async update(job) {
      const updated = await repo.update(job.ownerId, job.publicId, {
        state: job.state,
        counts: job.counts,
        ...(job.byteSize !== undefined ? { byteSize: job.byteSize } : {}),
        ...(job.errorCode !== undefined ? { errorCode: job.errorCode } : {}),
        ...(job.completedAt !== undefined ? { completedAt: job.completedAt } : {}),
      });
      if (updated === null) {
        throw new NotFoundError(`Export job not found: ${job.publicId}`);
      }
      return updated;
    },
    findByOwnerAndPublicId: (ownerId, publicId) => repo.findByOwnerAndPublicId(ownerId, publicId),
    listByOwner: (ownerId) => repo.listByOwner(ownerId),
  };
}

export function createMongoDeletionJobAdapter(
  repo: MongoDeletionJobRepository,
): DeletionJobRepositoryWithClaim {
  return {
    create: (job) => repo.create(job),
    findLatestByAccount: (accountId) => repo.findLatestByAccount(accountId),
    findByPublicId: (publicId) => repo.findByPublicId(publicId),
    findByResumeTokenHash: (tokenHash) => repo.findByResumeTokenHash(tokenHash),
    claimStep: (publicId, stepName, fromStatuses, now) =>
      repo.claimStep(publicId, stepName, fromStatuses, now),
    updateStepIfClaimed: (publicId, stepName, expectedAttempts, nextStep, now) =>
      repo.updateStepIfClaimed(publicId, stepName, expectedAttempts, nextStep, now),
    async update(job) {
      const updated = await repo.update(job.publicId, {
        state: job.state,
        steps: job.steps,
        ...(job.resumeTokenHash !== undefined ? { resumeTokenHash: job.resumeTokenHash } : {}),
        ...(job.resumeTokenExpiresAt !== undefined
          ? { resumeTokenExpiresAt: job.resumeTokenExpiresAt }
          : {}),
        ...(job.completedAt !== undefined ? { completedAt: job.completedAt } : {}),
        updatedAt: job.updatedAt,
      });
      if (updated === null) {
        throw new NotFoundError(`Deletion job not found: ${job.publicId}`);
      }
      return updated;
    },
  };
}

const defaultDeletionTokenPort: DeletionTokenPort = {
  generateToken: () => randomBytes(32).toString("base64url"),
  hashToken: (raw: string) => createHash("sha256").update(raw, "utf8").digest("hex"),
};

function createMongoExportDataSource(): ExportDataSourcePort {
  return {
    async loadUserExportData(ownerId: PublicId) {
      const [
        userDoc,
        bookDocs,
        collectionDocs,
        progressDocs,
        annotationDocs,
        vocabularyDocs,
        reviewDocs,
        goalDocs,
        sessionDocs,
      ] = await Promise.all([
        UserModel.findOne({ publicId: ownerId }).lean<UserDoc>().exec(),
        BookModel.find({ ownerId, deletedAt: null })
          .limit(EXPORT_LIMITS.maxBooks + 1)
          .lean<BookDoc[]>()
          .exec(),
        CollectionModel.find({ ownerId, deletedAt: null })
          .limit(EXPORT_LIMITS.maxCollections + 1)
          .lean<CollectionDoc[]>()
          .exec(),
        ReadingProgressModel.find({ ownerId })
          .limit(EXPORT_LIMITS.maxBooks + 1)
          .lean<ReadingProgressDoc[]>()
          .exec(),
        AnnotationModel.find({ ownerId, deletedAt: null })
          .limit(EXPORT_LIMITS.maxAnnotations + 1)
          .lean<AnnotationDoc[]>()
          .exec(),
        VocabularyEntryModel.find({ ownerId, deletedAt: null })
          .limit(EXPORT_LIMITS.maxVocabulary + 1)
          .lean<VocabularyEntryDoc[]>()
          .exec(),
        ReviewModel.find({ ownerId })
          .limit(EXPORT_LIMITS.maxReviews + 1)
          .lean<ReviewDoc[]>()
          .exec(),
        ReadingGoalModel.find({ ownerId }).limit(10).lean<ReadingGoalDoc[]>().exec(),
        ReadingSessionModel.find({ ownerId })
          .limit(EXPORT_LIMITS.maxSessions + 1)
          .lean<ReadingSessionDoc[]>()
          .exec(),
      ]);

      const bookTitles = new Map(bookDocs.map((doc) => [doc.publicId, doc.title]));

      const profile: Readonly<Record<string, unknown>> =
        userDoc === null
          ? {}
          : {
              id: userDoc.publicId,
              displayName: userDoc.displayName,
              email: userDoc.email,
              interests: userDoc.interests,
              preferences: userDoc.preferences,
              createdAt: userDoc.createdAt.toISOString(),
              updatedAt: userDoc.updatedAt.toISOString(),
            };

      return {
        profile,
        books: bookDocs.map((doc) => ({
          publicId: doc.publicId,
          title: doc.title,
          authors: doc.authors,
          format: doc.format,
          status: doc.status,
          language: doc.language,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        })),
        collections: collectionDocs.map((doc) => ({
          publicId: doc.publicId,
          name: doc.name,
          description: doc.description,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        })),
        progress: progressDocs.map((doc) => ({
          bookId: doc.bookId,
          format: doc.format,
          progress: doc.progress,
          lastReadAt: doc.lastReadAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        })),
        annotations: annotationDocs.map((doc) => ({
          publicId: doc.publicId,
          bookId: doc.bookId,
          bookTitle: bookTitles.get(doc.bookId),
          kind: doc.type,
          quote: doc.selectedText,
          note: doc.note,
          color: doc.color,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        })),
        vocabulary: vocabularyDocs.map((doc) => ({
          publicId: doc.publicId,
          term: doc.term,
          language: doc.language,
          context: doc.context,
          note: doc.note,
          aiDefinition: doc.aiDefinition,
          reviewStatus: doc.reviewStatus,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        })),
        reviews: reviewDocs.map((doc) => toReviewRecord(doc)),
        goals: goalDocs.map((doc) => ({
          dailyTargetMinutes: doc.dailyTargetMinutes,
          weeklyTargetMinutes: doc.weeklyTargetMinutes,
          dailyTargetPages: doc.dailyTargetPages,
          weeklyTargetPages: doc.weeklyTargetPages,
          timezone: doc.timezone,
          updatedAt: doc.updatedAt.toISOString(),
        })),
        sessions: sessionDocs.map((doc) => toReadingSessionRecord(doc)),
      };
    },
  };
}

function createMongoDeletionExecutor(
  userRepo: UserRepository,
  clock: Clock,
  resolveDriveDeps: () => Promise<ResolvedDriveDeps | null>,
): AccountDeletionExecutorPort {
  return {
    async setUserDeleting(accountId: PublicId) {
      if (userRepo instanceof MongoUserRepository) {
        await userRepo.updateStatus(accountId, "deleting", clock.now());
      } else {
        await UserModel.findOneAndUpdate(
          { publicId: accountId },
          { $set: { status: "deleting", updatedAt: clock.now() } },
        ).exec();
      }
    },
    async runStep(step: DeletionStepName, job: DeletionJobRecord) {
      switch (step) {
        case "sessions": {
          await purgeUserSessions(job.accountId);
          return;
        }
        case "ai_private_cache": {
          await purgeUserAiPrivateCache(job.accountId);
          return;
        }
        case "sync_state": {
          await purgeUserSyncState(job.accountId);
          return;
        }
        case "user_data": {
          await purgeUserData(job.accountId);
          return;
        }
        case "drive_revoke": {
          const driveDeps = await resolveDriveDeps();
          if (driveDeps === null) return;
          const cred = await driveDeps.driveCredentialRepo.findByUserProvider(
            job.accountId,
            DEFAULT_DRIVE_PROVIDER,
          );
          if (cred === null || cred.encryptedRefreshToken === null) return;
          const refreshToken = driveDeps.tokenCipher.decrypt(
            cred.encryptedRefreshToken,
            `${job.accountId}:${DEFAULT_DRIVE_PROVIDER}:${cred.encryptedRefreshToken.keyVersion}`,
          );
          const result = await driveDeps.driveProvider.revokeToken(refreshToken);
          if (!result.revoked && !result.alreadyRevoked) {
            throw new Error("DRIVE_REVOKE_FAILED");
          }
          await driveDeps.driveCredentialRepo.deleteByUserProvider(
            job.accountId,
            DEFAULT_DRIVE_PROVIDER,
          );
          return;
        }
        case "drive_managed_files": {
          if (!job.confirmDeleteManagedDriveFiles) return;
          const driveDeps = await resolveDriveDeps();
          if (driveDeps === null) return;
          const cred = await driveDeps.driveCredentialRepo.findByUserProvider(
            job.accountId,
            DEFAULT_DRIVE_PROVIDER,
          );
          if (cred === null || cred.encryptedRefreshToken === null) return;
          const books = await BookModel.find({
            ownerId: job.accountId,
            "sources.kind": "google_drive",
            "sources.isLectorManaged": true,
          })
            .lean<BookDoc[]>()
            .exec();
          const managedFileIds = new Set<string>();
          for (const book of books) {
            for (const source of book.sources) {
              if (
                source.kind === "google_drive" &&
                source.isLectorManaged === true &&
                typeof source.driveFileId === "string" &&
                source.driveFileId.length > 0
              ) {
                managedFileIds.add(source.driveFileId);
              }
            }
          }
          if (managedFileIds.size === 0) return;
          const refreshToken = driveDeps.tokenCipher.decrypt(
            cred.encryptedRefreshToken,
            `${job.accountId}:${DEFAULT_DRIVE_PROVIDER}:${cred.encryptedRefreshToken.keyVersion}`,
          );
          const { accessToken } = await driveDeps.driveProvider.refreshAccessToken(refreshToken);
          for (const fileId of managedFileIds) {
            try {
              await driveDeps.driveProvider.deleteFile(accessToken, fileId);
            } catch (err) {
              if (err instanceof GoogleDriveClientError && err.status === 404) {
                continue;
              }
              throw err;
            }
          }
          return;
        }
        case "identity_and_user": {
          await purgeUserIdentityAndRecord(job.accountId);
          return;
        }
      }
    },
  };
}

const defaultHashService: HashService = {
  sha256Hex: (input: string) => createHash("sha256").update(input, "utf8").digest("hex"),
};

function adaptCatalogProvider(adapter: CatalogProviderAdapter): CatalogProviderPort {
  return {
    source: adapter.source,
    async search(query, options) {
      const searchText =
        query.q?.trim() ||
        query.title?.trim() ||
        query.author?.trim() ||
        query.isbn?.trim() ||
        query.topic?.trim() ||
        "";
      const entries = await adapter.search({
        query: searchText,
        language: query.languages?.[0],
        limit: options.limit,
        signal: options.signal,
        verifiedAt: options.now.toISOString(),
      });
      return { entries, nextCursor: null };
    },
  };
}

function createMongoCatalogQueryCacheAdapter(
  repo: MongoCatalogQueryCacheRepository,
): CatalogQueryCacheRepository {
  return {
    get: (cacheKey, now) => repo.get<CatalogQueryCachePayload>(cacheKey, now),
    set: (cacheKey, payload, expiresAt) => repo.set(cacheKey, payload, expiresAt),
  };
}

function createMongoCatalogProviderStateAdapter(
  repo: MongoCatalogProviderStateRepository,
): CatalogProviderStateRepository {
  return {
    async consumeRateLimit(provider, windowMs, limit, now) {
      const res = await repo.consumeRateLimit(provider, windowMs, limit, now);
      return {
        allowed: res.allowed,
        remaining: res.remaining,
        ...(res.allowed
          ? {}
          : {
              retryAfterSec: Math.max(1, Math.ceil((res.resetAt.getTime() - now.getTime()) / 1000)),
            }),
      };
    },
    async getCircuitState(provider, now) {
      const snap = await repo.getCircuitState(provider, now);
      return {
        state: snap.circuitState,
        consecutiveFailures: snap.consecutiveFailures,
        openUntil: snap.openUntil,
      };
    },
    recordSuccess: (provider, now) => repo.recordSuccess(provider, now),
    async recordFailure(provider, threshold, cooldownMs, now) {
      const snap = await repo.recordFailure(provider, threshold, cooldownMs, now);
      return {
        state: snap.circuitState,
        consecutiveFailures: snap.consecutiveFailures,
        openUntil: snap.openUntil,
      };
    },
  };
}

export function createMongoCatalogImportReceiptPort(): CatalogImportReceiptPort {
  return {
    async findByOwnerOperation(ownerId, operationId) {
      const found = await CatalogImportReceiptModel.findOne({ ownerId, operationId })
        .lean<CatalogImportReceiptDoc>()
        .exec();
      if (found === null) {
        return null;
      }
      return {
        ownerId: found.ownerId,
        operationId: found.operationId,
        bookId: found.bookPublicId,
        sha256: found.sha256,
        ...(found.catalogId ? { catalogId: found.catalogId } : {}),
      };
    },
    async recordReceipt(ownerId, operationId, bookId, sha256, catalogId) {
      try {
        await CatalogImportReceiptModel.create({
          ownerId,
          operationId,
          catalogId: catalogId ?? null,
          sha256,
          bookPublicId: bookId,
          status: "applied",
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          const existing = await CatalogImportReceiptModel.findOne({ ownerId, operationId })
            .lean<CatalogImportReceiptDoc>()
            .exec();
          if (
            existing !== null &&
            existing.sha256 === sha256 &&
            existing.bookPublicId === bookId &&
            (existing.catalogId ?? undefined) === (catalogId ?? undefined)
          ) {
            return;
          }
        }
        translatePersistenceError(
          error,
          "Catalog import receipt already exists with different parameters for this operationId",
        );
      }
    },
  };
}

function createMongoCatalogBookLookupPort(): CatalogBookLookupPort {
  return {
    findByOwnerAndCatalogId: (ownerId, catalogId) =>
      findBookByOwnerAndCatalogId(ownerId, catalogId),
    listOwnedCatalogIds: (ownerId) => listOwnedCatalogIds(ownerId),
    listOwnedBooksForMatching: (ownerId) => listOwnedBooksForMatching(ownerId),
  };
}

function secondsUntilNextUtcMidnight(now: Date): number {
  const nextMidnightMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((nextMidnightMs - now.getTime()) / 1000));
}

function secondsUntilNextUtcMinute(now: Date): number {
  return Math.max(1, 60 - now.getUTCSeconds());
}

function utcDayExpiresAt(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2));
}

function collectDisclosureWarnings(allowlist: AiAllowlist): readonly string[] {
  const seen = new Set<string>();
  const warnings: string[] = [];
  for (const entry of allowlist.entries) {
    const warning = entry.disclosureWarning?.trim();
    if (warning && !seen.has(warning)) {
      seen.add(warning);
      warnings.push(warning);
    }
  }
  return warnings;
}

function createMongoAiCacheAdapter(
  repo: MongoAiCacheRepository,
  retentionLookup: (modelId: string, providerSlug: string) => AiRetentionClass,
): AiCacheRepository {
  return {
    async findValid(lookup) {
      const ownerId = lookup.ownerId ?? undefined;
      const found = await repo.findValid(lookup.cacheKey, lookup.scope, ownerId, lookup.now);
      if (found === null) return null;
      return {
        cacheKey: found.cacheKey,
        scope: found.scope,
        ownerId: found.ownerId ?? null,
        task: found.task,
        ...(found.sourceLanguage.length > 0 ? { sourceLanguage: found.sourceLanguage } : {}),
        ...(found.targetLanguage.length > 0 ? { targetLanguage: found.targetLanguage } : {}),
        modelId: found.modelId,
        providerSlug: found.providerSlug,
        retentionClass: retentionLookup(found.modelId, found.providerSlug),
        promptVersion: found.promptVersion,
        policyVersion: found.policyVersion,
        normalizedInputHash: found.normalizedInputHash,
        responseText: found.responseText,
        createdAt: found.createdAt,
        expiresAt: found.expiresAt,
      };
    },
    async upsert(entry) {
      await repo.upsert({
        cacheKey: entry.cacheKey,
        scope: entry.scope,
        ...(entry.ownerId !== null ? { ownerId: entry.ownerId } : {}),
        task: entry.task,
        sourceLanguage: entry.sourceLanguage ?? "",
        targetLanguage: entry.targetLanguage ?? "",
        modelId: entry.modelId,
        providerSlug: entry.providerSlug,
        promptVersion: entry.promptVersion,
        policyVersion: entry.policyVersion,
        normalizedInputHash: entry.normalizedInputHash,
        responseText: entry.responseText,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
      });
    },
  };
}

export function createMongoAiUsageAdapter(repo: MongoAiUsageRepository): AiUsageRepository {
  const buildBucketKeys = (ownerId: PublicId, task: string, now: Date) => {
    const dateUtc = now.toISOString().slice(0, 10);
    const minuteUtc = now.toISOString().slice(0, 16);
    return {
      dateUtc,
      minuteUtc,
      dayExpiresAt: utcDayExpiresAt(now),
      minuteExpiresAt: new Date(now.getTime() + 120_000),
      taskKey: `user:${ownerId}:day:${dateUtc}:task:${task}`,
      tokenKey: `user:${ownerId}:day:${dateUtc}:tokens`,
      sysDayKey: `system:day:${dateUtc}`,
      sysRpmKey: `system:min:${minuteUtc}`,
    };
  };

  return {
    async reserveQuota(input) {
      const { dayExpiresAt, minuteExpiresAt, taskKey, tokenKey, sysDayKey, sysRpmKey } =
        buildBucketKeys(input.ownerId, input.task, input.now);
      const taskLimit = input.limits.perUserDailyTasks[input.task];
      const estimatedTokens = Math.max(0, input.estimatedTokens);

      const existingTask = await repo.getUsage(taskKey);
      const currentTaskRemaining = Math.max(0, taskLimit - (existingTask?.requestCount ?? 0));

      let reservedTokensAmount = 0;
      let reservedSysRpm = false;
      let reservedSysDay = false;
      let reservedTaskCount = false;

      const rollbackReservations = async (): Promise<void> => {
        const rollbacks: Promise<unknown>[] = [];
        if (reservedTaskCount) {
          rollbacks.push(repo.releaseQuota({ bucketKey: taskKey, requestDelta: 1 }));
        }
        if (reservedSysDay) {
          rollbacks.push(repo.releaseQuota({ bucketKey: sysDayKey, requestDelta: 1 }));
        }
        if (reservedSysRpm) {
          rollbacks.push(repo.releaseQuota({ bucketKey: sysRpmKey, requestDelta: 1 }));
        }
        if (reservedTokensAmount > 0) {
          rollbacks.push(
            repo.releaseQuota({ bucketKey: tokenKey, tokenDelta: reservedTokensAmount }),
          );
        }
        if (rollbacks.length > 0) {
          await Promise.allSettled(rollbacks);
        }
      };

      try {
        // Reserve estimated tokens atomically first to prevent TOCTOU daily budget overshoot.
        if (estimatedTokens > 0) {
          const reservedTokens = await repo.tryReserveTokens({
            bucketKey: tokenKey,
            tokenIncrement: estimatedTokens,
            maxTokens: input.limits.perUserDailyTokens,
            expiresAt: dayExpiresAt,
          });
          if (reservedTokens === null) {
            return {
              allowed: false,
              remainingDailyForTask: currentTaskRemaining,
              retryAfterSeconds: secondsUntilNextUtcMidnight(input.now),
              reason: "user_token_daily",
            };
          }
          reservedTokensAmount = estimatedTokens;
        }

        const reservedRpm = await repo.tryReserveQuota({
          bucketKey: sysRpmKey,
          maxRequests: input.limits.systemRpm,
          expiresAt: minuteExpiresAt,
        });
        if (reservedRpm === null) {
          await rollbackReservations();
          return {
            allowed: false,
            remainingDailyForTask: currentTaskRemaining,
            retryAfterSeconds: secondsUntilNextUtcMinute(input.now),
            reason: "system_rpm",
          };
        }
        reservedSysRpm = true;

        const sysDayReservation = await repo.tryReserveQuota({
          bucketKey: sysDayKey,
          maxRequests: input.limits.systemDailyRequests,
          expiresAt: dayExpiresAt,
        });
        if (sysDayReservation === null) {
          await rollbackReservations();
          return {
            allowed: false,
            remainingDailyForTask: currentTaskRemaining,
            retryAfterSeconds: secondsUntilNextUtcMidnight(input.now),
            reason: "system_daily",
          };
        }
        reservedSysDay = true;

        const reservedTask = await repo.tryReserveQuota({
          bucketKey: taskKey,
          maxRequests: taskLimit,
          expiresAt: dayExpiresAt,
        });
        if (reservedTask === null) {
          await rollbackReservations();
          return {
            allowed: false,
            remainingDailyForTask: 0,
            retryAfterSeconds: secondsUntilNextUtcMidnight(input.now),
            reason: "user_task_daily",
          };
        }
        reservedTaskCount = true;

        return {
          allowed: true,
          remainingDailyForTask: Math.max(0, taskLimit - reservedTask.requestCount),
        };
      } catch (err) {
        await rollbackReservations();
        throw err;
      }
    },
    async releaseQuota(input) {
      const { taskKey, tokenKey, sysDayKey, sysRpmKey } = buildBucketKeys(
        input.ownerId,
        input.task,
        input.now,
      );
      const tokenRelease = Math.max(0, input.estimatedTokens);
      await Promise.allSettled([
        repo.releaseQuota({ bucketKey: sysRpmKey, requestDelta: 1 }),
        repo.releaseQuota({ bucketKey: sysDayKey, requestDelta: 1 }),
        repo.releaseQuota({ bucketKey: taskKey, requestDelta: 1 }),
        ...(tokenRelease > 0
          ? [repo.releaseQuota({ bucketKey: tokenKey, tokenDelta: tokenRelease })]
          : []),
      ]);
    },
    async recordUsage(input) {
      const dateUtc = input.now.toISOString().slice(0, 10);
      const dayExpiresAt = utcDayExpiresAt(input.now);
      if (input.cacheHit) {
        await repo.adjustUsage({
          bucketKey: `user:${input.ownerId}:day:${dateUtc}:task:${input.task}`,
          expiresAt: dayExpiresAt,
          cacheHitDelta: 1,
        });
        return;
      }
      const totalTokens = Math.max(0, input.inputTokens + input.outputTokens);
      const tokenKey = `user:${input.ownerId}:day:${dateUtc}:tokens`;
      if (input.reservedTokens !== undefined) {
        const delta = totalTokens - Math.max(0, input.reservedTokens);
        if (delta > 0) {
          await repo.adjustUsage({
            bucketKey: tokenKey,
            expiresAt: dayExpiresAt,
            tokenDelta: delta,
          });
        } else if (delta < 0) {
          await repo.releaseQuota({
            bucketKey: tokenKey,
            tokenDelta: -delta,
          });
        }
        return;
      }
      if (totalTokens > 0) {
        await repo.adjustUsage({
          bucketKey: tokenKey,
          expiresAt: dayExpiresAt,
          tokenDelta: totalTokens,
        });
      }
    },
    async getUsageSummary(ownerId, now, limits) {
      const dateUtc = now.toISOString().slice(0, 10);
      const [defineRec, explainRec, translateRec, summarizeRec, tokenRec] = await Promise.all([
        repo.getUsage(`user:${ownerId}:day:${dateUtc}:task:define`),
        repo.getUsage(`user:${ownerId}:day:${dateUtc}:task:explain`),
        repo.getUsage(`user:${ownerId}:day:${dateUtc}:task:translate`),
        repo.getUsage(`user:${ownerId}:day:${dateUtc}:task:summarize`),
        repo.getUsage(`user:${ownerId}:day:${dateUtc}:tokens`),
      ]);
      const toBucket = (
        rec: { requestCount: number; cacheHitCount: number } | null,
        limit: number,
      ) => {
        const used = rec?.requestCount ?? 0;
        return {
          used,
          limit,
          remaining: Math.max(0, limit - used),
          cacheHits: rec?.cacheHitCount ?? 0,
        };
      };
      const tokensUsed = tokenRec?.tokenCount ?? 0;
      return {
        dateUtc,
        tasks: {
          define: toBucket(defineRec, limits.perUserDailyTasks.define),
          explain: toBucket(explainRec, limits.perUserDailyTasks.explain),
          translate: toBucket(translateRec, limits.perUserDailyTasks.translate),
          summarize: toBucket(summarizeRec, limits.perUserDailyTasks.summarize),
        },
        tokens: {
          used: tokensUsed,
          limit: limits.perUserDailyTokens,
          remaining: Math.max(0, limits.perUserDailyTokens - tokensUsed),
        },
      };
    },
  };
}

function createUnavailableAiCacheRepo(): AiCacheRepository {
  return {
    async findValid() {
      return null;
    },
    async upsert() {
      // Fail-closed no-op when DB is not configured.
    },
  };
}

function createUnavailableAiUsageRepo(): AiUsageRepository {
  return {
    async reserveQuota() {
      throw new AiUnavailableError("AI usage store is not configured");
    },
    async releaseQuota() {
      // Fail-closed no-op when DB is not configured.
    },
    async recordUsage() {
      // Fail-closed no-op when DB is not configured.
    },
    async getUsageSummary(_ownerId, now, limits) {
      const empty = (limit: number) => ({ used: 0, limit, remaining: limit, cacheHits: 0 });
      return {
        dateUtc: now.toISOString().slice(0, 10),
        tasks: {
          define: empty(limits.perUserDailyTasks.define),
          explain: empty(limits.perUserDailyTasks.explain),
          translate: empty(limits.perUserDailyTasks.translate),
          summarize: empty(limits.perUserDailyTasks.summarize),
        },
        tokens: {
          used: 0,
          limit: limits.perUserDailyTokens,
          remaining: limits.perUserDailyTokens,
        },
      };
    },
  };
}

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
      repo.updateFolders(userId, provider, {
        lectorFolderId: folders.lectorFolderId,
        lectorBooksFolderId: folders.lectorBooksFolderId,
        updatedAt: folders.updatedAt,
      }),
    touchLastUsed: (userId, provider, usedAt) => repo.touchLastUsed(userId, provider, usedAt),
    markRevocationPending: (userId, provider, requestedAt, errorCode) =>
      repo.updateStatus(userId, provider, {
        status: "revocation_pending",
        revocationRequestedAt: requestedAt,
        ...(errorCode !== undefined ? { lastRevocationErrorCode: errorCode } : {}),
        updatedAt: requestedAt,
      }),
    incrementRevocationAttempt: (userId, provider, attemptedAt, errorCode) =>
      repo.incrementRevocationAttempt(userId, provider, attemptedAt, errorCode),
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

export function createMongoDriveBookSourceAdapter(): DriveBookSourceRepository {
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
        { ownerId, publicId: bookId, ...NOT_DELETED_FILTER },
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
  previousKeyVersion?: number | undefined;
}): DriveTokenCipher {
  const prevVersion =
    config.previousKeyVersion ??
    (config.primaryKeyVersion > 1 ? config.primaryKeyVersion - 1 : undefined);
  const previousKeys =
    config.previousKeyBase64 !== undefined &&
    prevVersion !== undefined &&
    Number.isSafeInteger(prevVersion) &&
    prevVersion >= 1 &&
    prevVersion !== config.primaryKeyVersion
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
          ...(meta.sha256Checksum !== undefined ? { sha256Checksum: meta.sha256Checksum } : {}),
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
  const match = /^v?(\d+)$/i.exec(trimmed);
  if (!match?.[1]) return undefined;
  const parsed = Number(match[1]);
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

export function createMongoSyncReceiptAdapter(
  repo: MongoSyncReceiptRepository,
): SyncReceiptRepository & {
  reserve(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord>;
  finalize(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord | null>;
  releasePending(ownerId: PublicId, operationId: PublicId): Promise<boolean>;
  reclaimStalePending(
    receipt: SyncReceiptRecord,
    staleBefore: Date,
  ): Promise<SyncReceiptRecord | null>;
} {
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
    async reserve(receipt) {
      const created = await repo.reserve({
        ownerId: receipt.ownerId,
        operationId: receipt.operationId,
        deviceId: receipt.deviceId,
        entityType: receipt.entityType,
        entityPublicId: receipt.entityPublicId,
        operationType: receipt.operationType,
        appliedAt: receipt.completedAt,
        expiresAt: receipt.expiresAt,
      });
      return {
        ...adaptPersistedReceipt(created),
        sequence: receipt.sequence,
      };
    },
    async finalize(receipt) {
      const updated = await repo.finalize({
        ownerId: receipt.ownerId,
        operationId: receipt.operationId,
        status: receipt.status,
        serverRevision: receipt.resultRevision ?? null,
        conflictId: receipt.conflictId ?? null,
        reason: receipt.errorCode ?? null,
        appliedAt: receipt.completedAt,
        expiresAt: receipt.expiresAt,
      });
      return updated === null
        ? null
        : {
            ...adaptPersistedReceipt(updated),
            sequence: receipt.sequence,
          };
    },
    async releasePending(ownerId, operationId) {
      return repo.releasePending(ownerId, operationId);
    },
    async reclaimStalePending(receipt, staleBefore) {
      const reclaimed = await repo.reclaimStalePending(
        receipt.ownerId,
        receipt.operationId,
        staleBefore,
        receipt.completedAt,
        receipt.expiresAt,
      );
      return reclaimed === null
        ? null
        : {
            ...adaptPersistedReceipt(reclaimed),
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

function stripSyncInternalFields(raw: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "_id" || key === "__v") {
      continue;
    }
    result[key] = value instanceof Date ? value.toISOString() : value;
  }
  return result;
}

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toSingleEntityPullChange(
  entityType: SyncEntityType,
  entityPublicId: string,
  updatedAt: Date,
  rawDoc: Record<string, unknown>,
  options: { readonly defaultOp?: SyncOperationType; readonly supportsTombstone?: boolean } = {},
): SyncPullEntityChange {
  const deletedAtRaw = options.supportsTombstone === true ? rawDoc.deletedAt : null;
  const deletedAt = deletedAtRaw instanceof Date ? new Date(deletedAtRaw.getTime()) : null;
  const rawRevision = rawDoc.revision;
  const revision =
    typeof rawRevision === "number" && Number.isFinite(rawRevision) ? rawRevision : 1;

  if (deletedAt !== null) {
    return {
      entityType,
      entityPublicId,
      operationType: "delete",
      revision,
      updatedAt: new Date(updatedAt.getTime()),
      deletedAt,
      data: null,
    };
  }

  return {
    entityType,
    entityPublicId,
    operationType: options.defaultOp ?? "update",
    revision,
    updatedAt: new Date(updatedAt.getTime()),
    deletedAt: null,
    data: stripSyncInternalFields(rawDoc),
  };
}

function buildSingleEntityWatermarkFilter(
  ownerId: PublicId,
  tsField: string,
  idField: string,
  watermark: { readonly ts: string; readonly id: string } | null,
): Record<string, unknown> {
  if (watermark === null) {
    return { ownerId };
  }
  const wmDate = new Date(watermark.ts);
  return {
    ownerId,
    $or: [{ [tsField]: { $gt: wmDate } }, { [tsField]: wmDate, [idField]: { $gt: watermark.id } }],
  };
}

function isAfterSyncWatermark(
  ts: Date,
  id: string,
  watermark: { readonly ts: string; readonly id: string } | null,
): boolean {
  if (watermark === null) {
    return true;
  }
  const wmMs = new Date(watermark.ts).getTime();
  const tsMs = ts.getTime();
  if (tsMs > wmMs) {
    return true;
  }
  return tsMs === wmMs && id > watermark.id;
}

/**
 * Single-collection sync pull adapter so `listEntityChangesAfter` queries only the
 * requested `entityType` collection instead of triggering a full 9-collection pull.
 */
export function createMongoSyncPullAdapter(_repo?: MongoSyncPullRepository): SyncPullRepository {
  return {
    async listEntityChangesAfter(ownerId, entityType, watermark, limit) {
      const fetchLimit = Math.min(Math.max(limit, 1), 101);

      switch (entityType) {
        case "book": {
          const docs = await BookModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "publicId", watermark),
          )
            .sort({ updatedAt: 1, publicId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange("book", String(doc.publicId), doc.updatedAt as Date, doc, {
              supportsTombstone: true,
            }),
          );
        }
        case "book_preferences": {
          const docs = await BookPreferencesModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "bookId", watermark),
          )
            .sort({ updatedAt: 1, bookId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "book_preferences",
              String(doc.bookId),
              doc.updatedAt as Date,
              doc,
            ),
          );
        }
        case "collection": {
          const docs = await CollectionModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "publicId", watermark),
          )
            .sort({ updatedAt: 1, publicId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "collection",
              String(doc.publicId),
              doc.updatedAt as Date,
              doc,
              { supportsTombstone: true },
            ),
          );
        }
        case "collection_membership": {
          const docs =
            watermark !== null
              ? (() => {
                  const wmDate = new Date(watermark.ts);
                  return Promise.all([
                    CollectionMembershipModel.aggregate<Record<string, unknown>>([
                      {
                        $match: {
                          ownerId,
                          addedAt: wmDate,
                          $expr: {
                            $gt: [{ $concat: ["$collectionId", ":", "$bookId"] }, watermark.id],
                          },
                        },
                      },
                      { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
                      { $sort: { _syncId: 1 } },
                      { $limit: fetchLimit },
                      { $project: { _syncId: 0 } },
                    ]).exec(),
                    CollectionMembershipModel.aggregate<Record<string, unknown>>([
                      {
                        $match: {
                          ownerId,
                          addedAt: { $gt: wmDate },
                        },
                      },
                      { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
                      { $sort: { addedAt: 1, _syncId: 1 } },
                      { $limit: fetchLimit },
                      { $project: { _syncId: 0 } },
                    ]).exec(),
                  ]).then(([sameTs, strictlyAfter]) => [...sameTs, ...strictlyAfter]);
                })()
              : CollectionMembershipModel.aggregate<Record<string, unknown>>([
                  { $match: { ownerId } },
                  { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
                  { $sort: { addedAt: 1, _syncId: 1 } },
                  { $limit: fetchLimit },
                  { $project: { _syncId: 0 } },
                ]).exec();

          const filtered: SyncPullEntityChange[] = [];
          for (const doc of await docs) {
            const compositeId = `${String(doc.collectionId)}:${String(doc.bookId)}`;
            const addedAt = doc.addedAt as Date;
            if (isAfterSyncWatermark(addedAt, compositeId, watermark)) {
              filtered.push(
                toSingleEntityPullChange("collection_membership", compositeId, addedAt, doc),
              );
            }
          }
          filtered.sort((a, b) => {
            const timeDiff = a.updatedAt.getTime() - b.updatedAt.getTime();
            if (timeDiff !== 0) return timeDiff;
            return compareCodeUnit(a.entityPublicId, b.entityPublicId);
          });
          return filtered.slice(0, fetchLimit);
        }
        case "reading_progress": {
          const docs = await ReadingProgressModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "bookId", watermark),
          )
            .sort({ updatedAt: 1, bookId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "reading_progress",
              String(doc.bookId),
              doc.updatedAt as Date,
              doc,
              { defaultOp: "checkpoint" },
            ),
          );
        }
        case "annotation": {
          const docs = await AnnotationModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "publicId", watermark),
          )
            .sort({ updatedAt: 1, publicId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "annotation",
              String(doc.publicId),
              doc.updatedAt as Date,
              doc,
              { supportsTombstone: true },
            ),
          );
        }
        case "vocabulary_entry": {
          const docs = await VocabularyEntryModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "publicId", watermark),
          )
            .sort({ updatedAt: 1, publicId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "vocabulary_entry",
              String(doc.publicId),
              doc.updatedAt as Date,
              doc,
              { supportsTombstone: true },
            ),
          );
        }
        case "reading_goal": {
          const docs = await ReadingGoalModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "ownerId", watermark),
          )
            .sort({ updatedAt: 1, ownerId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "reading_goal",
              String(doc.ownerId),
              doc.updatedAt as Date,
              doc,
            ),
          );
        }
        case "reading_session": {
          const docs = await ReadingSessionModel.find(
            buildSingleEntityWatermarkFilter(ownerId, "updatedAt", "publicId", watermark),
          )
            .sort({ updatedAt: 1, publicId: 1 })
            .limit(fetchLimit)
            .lean<Array<Record<string, unknown>>>()
            .exec();
          return docs.map((doc) =>
            toSingleEntityPullChange(
              "reading_session",
              String(doc.publicId),
              doc.updatedAt as Date,
              doc,
            ),
          );
        }
      }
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

const warnedInvalidEnvValues = new Set<string>();

function warnInvalidEnvOnce(envName: string, rawValue: string, message: string): void {
  const key = `${envName}:${rawValue}`;
  if (warnedInvalidEnvValues.has(key)) {
    return;
  }
  warnedInvalidEnvValues.add(key);
  console.warn(message);
}

const MONGO_URI_RE = /mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi;

function scrubMongoUris(message: string): string {
  return message.replace(MONGO_URI_RE, "[REDACTED_MONGODB_URI]");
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
  const googleDesktopClientId =
    overrides?.googleDesktopClientId ?? nonEmpty(process.env.GOOGLE_DESKTOP_CLIENT_ID);
  const googleDesktopClientSecret =
    overrides?.googleDesktopClientSecret ?? nonEmpty(process.env.GOOGLE_DESKTOP_CLIENT_SECRET);
  const googleDriveRedirectUri =
    overrides?.googleDriveRedirectUri ?? nonEmpty(process.env.GOOGLE_DRIVE_REDIRECT_URI);
  const driveTokenEncryptionKey =
    overrides?.driveTokenEncryptionKey ?? nonEmpty(process.env.DRIVE_TOKEN_ENCRYPTION_KEY);
  const rawDriveTokenKeyVersion = nonEmpty(process.env.DRIVE_TOKEN_KEY_VERSION);
  const parsedDriveTokenKeyVersion = parsePositiveInt(rawDriveTokenKeyVersion);
  if (
    overrides?.driveTokenKeyVersion === undefined &&
    rawDriveTokenKeyVersion !== undefined &&
    parsedDriveTokenKeyVersion === undefined
  ) {
    warnInvalidEnvOnce(
      "DRIVE_TOKEN_KEY_VERSION",
      rawDriveTokenKeyVersion,
      "[lector/api] Invalid DRIVE_TOKEN_KEY_VERSION configuration; expected a positive integer or v<N>.",
    );
  }
  const driveTokenKeyVersion = overrides?.driveTokenKeyVersion ?? parsedDriveTokenKeyVersion;
  const rawDriveTokenKeyVersionPrev = nonEmpty(process.env.DRIVE_TOKEN_KEY_VERSION_PREV);
  const parsedDriveTokenKeyVersionPrev = parsePositiveInt(rawDriveTokenKeyVersionPrev);
  if (
    overrides?.driveTokenKeyVersionPrev === undefined &&
    rawDriveTokenKeyVersionPrev !== undefined &&
    parsedDriveTokenKeyVersionPrev === undefined
  ) {
    warnInvalidEnvOnce(
      "DRIVE_TOKEN_KEY_VERSION_PREV",
      rawDriveTokenKeyVersionPrev,
      "[lector/api] Invalid DRIVE_TOKEN_KEY_VERSION_PREV configuration; expected a positive integer or v<N>.",
    );
  }
  const driveTokenKeyVersionPrev =
    overrides?.driveTokenKeyVersionPrev ?? parsedDriveTokenKeyVersionPrev;
  const driveTokenEncryptionKeyPrev =
    overrides?.driveTokenEncryptionKeyPrev ?? nonEmpty(process.env.DRIVE_TOKEN_ENCRYPTION_KEY_PREV);
  const geminiApiKey = overrides?.geminiApiKey ?? nonEmpty(process.env.GEMINI_API_KEY);
  const mistralApiKey = overrides?.mistralApiKey ?? nonEmpty(process.env.MISTRAL_API_KEY);
  const cloudflareAccountId =
    overrides?.cloudflareAccountId ?? nonEmpty(process.env.CLOUDFLARE_ACCOUNT_ID);
  const cloudflareAiApiToken =
    overrides?.cloudflareAiApiToken ?? nonEmpty(process.env.CLOUDFLARE_AI_API_TOKEN);
  const apiNinjasApiKey = overrides?.apiNinjasApiKey ?? nonEmpty(process.env.API_NINJAS_API_KEY);
  const apiNinjasQuoteCategory =
    overrides?.apiNinjasQuoteCategory ?? nonEmpty(process.env.API_NINJAS_QUOTE_CATEGORY);
  const aiAllowlistPath = overrides?.aiAllowlistPath;

  return {
    nodeEnv,
    vercelEnv,
    apiBaseUrl,
    webOrigin,
    mongodbUri,
    sessionSecret,
    googleClientId,
    googleClientSecret,
    googleDesktopClientId,
    googleDesktopClientSecret,
    googleDriveRedirectUri,
    driveTokenEncryptionKey,
    driveTokenKeyVersion,
    driveTokenKeyVersionPrev,
    driveTokenEncryptionKeyPrev,
    geminiApiKey,
    mistralApiKey,
    cloudflareAccountId,
    cloudflareAiApiToken,
    apiNinjasApiKey,
    apiNinjasQuoteCategory,
    aiAllowlistPath,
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

function extractMongoDbName(uri: string): string {
  const match = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/.exec(uri);
  return match?.[1] ?? "";
}

function isValidUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates strict production & preview database safety requirements lazily on
 * first request (never at module import time) without breaking non-prod/mock tests.
 */
function assertStrictRuntimeEnv(config: AppConfig, overrides?: Partial<AppConfig>): void {
  const errors: string[] = [];

  if (isStrictProduction(config)) {
    const rawApiBaseUrl = overrides?.apiBaseUrl ?? nonEmpty(process.env.API_BASE_URL);
    const rawWebOrigin = overrides?.webOrigin ?? nonEmpty(process.env.WEB_ORIGIN);

    if (rawApiBaseUrl === undefined) {
      if (overrides === undefined) {
        errors.push("API_BASE_URL (required_in_production)");
      }
    } else if (!isValidUrl(rawApiBaseUrl)) {
      errors.push("API_BASE_URL (invalid_url)");
    }

    if (rawWebOrigin === undefined) {
      if (overrides === undefined) {
        errors.push("WEB_ORIGIN (required_in_production)");
      }
    } else if (!isValidUrl(rawWebOrigin)) {
      errors.push("WEB_ORIGIN (invalid_url)");
    }
  }

  if (config.vercelEnv === "preview" && config.mongodbUri !== undefined) {
    const dbName = extractMongoDbName(config.mongodbUri);
    if (dbName.toLowerCase().includes("prod")) {
      errors.push("MONGODB_URI (preview_targets_prod_db)");
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid API environment configuration: ${errors.join(", ")}`);
  }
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
  readonly resolveDesktopGoogleAuthDeps: () => Promise<ResolvedDesktopGoogleAuthDeps | null>;
  readonly resolveDesktopHandoffDeps: () => Promise<ResolvedDesktopHandoffDeps | null>;
  readonly resolveLibraryDeps: () => Promise<ResolvedLibraryDeps | null>;
  readonly resolvePhase3Deps: () => Promise<ResolvedPhase3Deps | null>;
  readonly resolveSyncDeps: () => Promise<ResolvedSyncDeps | null>;
  readonly resolveDriveDeps: () => Promise<ResolvedDriveDeps | null>;
  readonly resolveAiDeps: () => Promise<ResolvedAiDeps>;
  readonly resolveCatalogDeps: () => Promise<ResolvedCatalogDeps | null>;
  readonly resolvePhase7Deps: () => Promise<ResolvedPhase7Deps | null>;
  readonly resolvePurgeTombstones: () => Promise<MaintenancePurgeTombstonesFn | null>;
  readonly getReadingQuoteService: () => ReadingQuoteService;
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
  const dbLogger = {
    info: (message: string) =>
      logger.info("mongodb_connection", { message: scrubMongoUris(message) }),
    warn: (message: string) =>
      logger.warn("mongodb_connection", { message: scrubMongoUris(message) }),
    error: (message: string | Error) =>
      logger.error("mongodb_connection", {
        message: scrubMongoUris(message instanceof Error ? message.message : message),
      }),
  };
  const ensureDbConnected =
    deps.ensureDbConnected ??
    ((uri: string) => {
      const config = getConfig();
      const runtimeMode =
        config.vercelEnv !== undefined || process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
          ? "serverless"
          : "stateful";
      return connectDatabase(uri, { runtime: runtimeMode, logger: dbLogger });
    });

  let cachedMongoUserRepo: UserRepository | undefined;
  let cachedMongoIdentityRepo: ExternalIdentityRepository | undefined;
  let cachedMongoSessionRepo: SessionRepository | undefined;
  let cachedMongoDesktopAuthHandoffRepo: DesktopAuthHandoffRepository | undefined;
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
  let cachedAiAllowlist: { cacheKey: string; allowlist: AiAllowlist } | undefined;
  let cachedMongoAiCacheRepo: AiCacheRepository | undefined;
  let cachedMongoAiUsageRepo: AiUsageRepository | undefined;
  let cachedDiscoveryCatalogPort: DiscoveryCatalogPort | undefined;
  let cachedMongoCatalogEntryRepo: CatalogEntryRepository | undefined;
  let cachedMongoCatalogCacheRepo: CatalogQueryCacheRepository | undefined;
  let cachedMongoCatalogProviderStateRepo: CatalogProviderStateRepository | undefined;
  let cachedCatalogOutboundFetcher: SafeOutboundFetcher | undefined;
  let cachedCatalogProviders: readonly CatalogProviderPort[] | undefined;
  let cachedCatalogImportReceiptPort: CatalogImportReceiptPort | undefined;
  let cachedCatalogBookLookupPort: CatalogBookLookupPort | undefined;
  let catalogSeedPromise: Promise<void> | null = null;
  let cachedMongoReviewRepo: ReviewRepository | undefined;
  let cachedMongoExportJobRepo: ExportJobRepository | undefined;
  let cachedMongoExportDataSource: ExportDataSourcePort | undefined;
  let cachedExportArchiveBuilder: ExportArchiveBuilderPort | undefined;
  let cachedMongoDeletionJobRepo: DeletionJobRepository | undefined;
  let cachedMongoDeletionExecutor: AccountDeletionExecutorPort | undefined;
  const aiCircuitBreaker = deps.aiCircuitBreaker ?? new AiCircuitBreaker();
  const aiModelCooldownTracker = new ModelCooldownTracker();
  let cachedTokenService: { secret: string; service: SessionTokenService } | undefined;
  let cachedVerifier: { clientId: string; verifier: GoogleIdTokenVerifier } | undefined;
  let cachedDesktopVerifier: { clientId: string; verifier: GoogleIdTokenVerifier } | undefined;

  let strictEnvValidated = false;
  const getConfig = (): AppConfig => {
    const config = resolveAppConfig(deps.config);
    if (!strictEnvValidated) {
      assertStrictRuntimeEnv(config, deps.config);
      strictEnvValidated = true;
    }
    return config;
  };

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

  const getDesktopVerifier = (config: AppConfig): GoogleIdTokenVerifier | null => {
    if (deps.desktopVerifier !== undefined) {
      return deps.desktopVerifier;
    }
    if (config.googleDesktopClientId === undefined) {
      return null;
    }
    if (cachedDesktopVerifier?.clientId !== config.googleDesktopClientId) {
      cachedDesktopVerifier = {
        clientId: config.googleDesktopClientId,
        verifier: createGoogleIdTokenVerifier({ clientId: config.googleDesktopClientId }),
      };
    }
    return cachedDesktopVerifier.verifier;
  };

  const resolveDesktopGoogleAuthDeps = async (): Promise<ResolvedDesktopGoogleAuthDeps | null> => {
    const config = getConfig();
    if (config.googleDesktopClientId === undefined) {
      return null;
    }
    const sessionTokens = getTokenService(config);
    const googleVerifier = getDesktopVerifier(config);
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
      clientId: config.googleDesktopClientId,
      clientSecret: config.googleDesktopClientSecret,
      codeExchanger: deps.desktopCodeExchanger ?? exchangeGoogleDesktopAuthCode,
    };
  };

  const getDesktopAuthHandoffRepo = (): DesktopAuthHandoffRepository => {
    if (deps.desktopAuthHandoffRepo !== undefined) {
      return deps.desktopAuthHandoffRepo;
    }
    if (cachedMongoDesktopAuthHandoffRepo === undefined) {
      const inner = createDesktopAuthHandoffRepository(DesktopAuthHandoffModel);
      cachedMongoDesktopAuthHandoffRepo = {
        async create(record) {
          const userDoc = await UserModel.findOne({ publicId: record.userId }, { _id: 1 })
            .lean<Pick<UserDoc, "_id">>()
            .exec();
          if (userDoc === null) {
            throw new NotFoundError("Referenced user not found");
          }
          const created = await inner.create({
            ...record,
            userId: userDoc._id.toString(),
          });
          return {
            ...created,
            userId: record.userId,
          };
        },
        async consumeByCodeHash(codeHash) {
          const doc = await inner.consumeByCodeHash(codeHash);
          if (doc === null) {
            return null;
          }
          const userDoc = await UserModel.findById(doc.userId, { publicId: 1 })
            .lean<Pick<UserDoc, "publicId">>()
            .exec();
          if (userDoc === null) {
            return null;
          }
          return {
            ...doc,
            userId: userDoc.publicId,
          };
        },
      };
    }
    return cachedMongoDesktopAuthHandoffRepo;
  };

  const resolveDesktopHandoffDeps = async (): Promise<ResolvedDesktopHandoffDeps | null> => {
    const config = getConfig();
    const sessionTokens = getTokenService(config);
    if (sessionTokens === null) {
      return null;
    }

    const needsMongo =
      deps.userRepo === undefined ||
      deps.sessionRepo === undefined ||
      deps.desktopAuthHandoffRepo === undefined;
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
      handoffs: getDesktopAuthHandoffRepo(),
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
      const rawDriveTokenKeyVersion = nonEmpty(process.env.DRIVE_TOKEN_KEY_VERSION);
      if (
        deps.config?.driveTokenKeyVersion === undefined &&
        rawDriveTokenKeyVersion !== undefined &&
        config.driveTokenKeyVersion === undefined
      ) {
        logger.error("drive_token_key_version_invalid", {
          message:
            "DRIVE_TOKEN_KEY_VERSION must be a positive integer or v<N>; refusing to fall back to key version 1.",
        });
        return null;
      }
      const keyVersion = config.driveTokenKeyVersion ?? 1;
      if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
        logger.error("drive_token_key_version_invalid", {
          message:
            "driveTokenKeyVersion must be a positive integer; refusing to fall back to key version 1.",
        });
        return null;
      }
      const rawDriveTokenKeyVersionPrev = nonEmpty(process.env.DRIVE_TOKEN_KEY_VERSION_PREV);
      if (
        config.driveTokenEncryptionKeyPrev !== undefined &&
        deps.config?.driveTokenKeyVersionPrev === undefined &&
        rawDriveTokenKeyVersionPrev !== undefined &&
        config.driveTokenKeyVersionPrev === undefined
      ) {
        logger.error("drive_token_key_version_prev_invalid", {
          message:
            "DRIVE_TOKEN_KEY_VERSION_PREV must be a positive integer or v<N>; refusing to guess previous key version.",
        });
        return null;
      }
      const cacheKey = `${keyVersion}:${config.driveTokenEncryptionKey}:${config.driveTokenKeyVersionPrev ?? ""}:${config.driveTokenEncryptionKeyPrev ?? ""}`;
      if (cachedDriveTokenCipher?.cacheKey !== cacheKey) {
        try {
          cachedDriveTokenCipher = {
            cacheKey,
            cipher: createDriveTokenCipherAdapter({
              primaryKeyBase64: config.driveTokenEncryptionKey,
              primaryKeyVersion: keyVersion,
              previousKeyBase64: config.driveTokenEncryptionKeyPrev,
              previousKeyVersion: config.driveTokenKeyVersionPrev,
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

  const resolveAiDeps = async (): Promise<ResolvedAiDeps> => {
    const config = getConfig();
    const now = clock.now();
    const allowlistCacheKey = `${config.aiAllowlistPath ?? "__bundled__"}:${now.toISOString().slice(0, 10)}`;
    let allowlist: AiAllowlist;
    if (cachedAiAllowlist?.cacheKey === allowlistCacheKey) {
      allowlist = cachedAiAllowlist.allowlist;
    } else {
      try {
        allowlist =
          config.aiAllowlistPath !== undefined
            ? loadAiAllowlistFromFile(config.aiAllowlistPath, now)
            : loadDefaultAiAllowlist(now);
        cachedAiAllowlist = { cacheKey: allowlistCacheKey, allowlist };
      } catch (err) {
        logger.warn("ai_allowlist_load_failed", {
          source: config.aiAllowlistPath !== undefined ? "file" : "bundled",
          errorName: err instanceof Error ? err.name : "UnknownError",
          reason: err instanceof Error ? err.message : String(err),
        });
        allowlist = createDisabledAiAllowlist();
      }
    }

    const allowlistProvider =
      deps.aiAllowlistProvider ?? createStaticAiAllowlistProvider(allowlist);

    const retentionLookup = (modelId: string, providerSlug: string): AiRetentionClass => {
      const match = allowlist.entries.find(
        (entry) => entry.modelId === modelId && entry.providerSlug === providerSlug,
      );
      return match?.retentionClass ?? "safety_only_disclosed";
    };

    const aiProvider =
      deps.aiProvider ??
      new WaterfallAiClient({
        allowlist,
        env: {
          GEMINI_API_KEY: config.geminiApiKey,
          MISTRAL_API_KEY: config.mistralApiKey,
          CLOUDFLARE_ACCOUNT_ID: config.cloudflareAccountId,
          CLOUDFLARE_AI_API_TOKEN: config.cloudflareAiApiToken,
        },
        now: () => clock.now(),
        cooldownTracker: aiModelCooldownTracker,
      });

    let cacheRepo = deps.aiCacheRepo;
    let usageRepo = deps.aiUsageRepo;
    const needsMongo = cacheRepo === undefined || usageRepo === undefined;
    if (needsMongo) {
      if (config.mongodbUri !== undefined) {
        await ensureDbConnected(config.mongodbUri);
        if (cacheRepo === undefined) {
          cachedMongoAiCacheRepo ??= createMongoAiCacheAdapter(
            new MongoAiCacheRepository(),
            retentionLookup,
          );
          cacheRepo = cachedMongoAiCacheRepo;
        }
        if (usageRepo === undefined) {
          cachedMongoAiUsageRepo ??= createMongoAiUsageAdapter(new MongoAiUsageRepository());
          usageRepo = cachedMongoAiUsageRepo;
        }
      } else {
        cacheRepo ??= createUnavailableAiCacheRepo();
        usageRepo ??= createUnavailableAiUsageRepo();
      }
    }

    return {
      aiProvider,
      allowlistProvider,
      cacheRepo: cacheRepo ?? createUnavailableAiCacheRepo(),
      usageRepo: usageRepo ?? createUnavailableAiUsageRepo(),
      hashService: deps.aiHashService ?? defaultHashService,
      circuitBreaker: aiCircuitBreaker,
      consentVersion: AI_CONSENT_VERSION,
      quotaLimits: deps.aiQuotaLimits,
      disclosureWarnings: deps.aiDisclosureWarnings ?? collectDisclosureWarnings(allowlist),
    };
  };

  const resolveCatalogDeps = async (): Promise<ResolvedCatalogDeps | null> => {
    const config = getConfig();
    const needsMongo =
      deps.catalogEntryRepo === undefined ||
      deps.catalogCacheRepo === undefined ||
      deps.catalogProviderStateRepo === undefined ||
      deps.catalogImportReceiptPort === undefined ||
      deps.catalogBookLookupPort === undefined ||
      deps.bookRepo === undefined;

    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    let entryRepo = deps.catalogEntryRepo;
    if (entryRepo === undefined) {
      if (cachedMongoCatalogEntryRepo === undefined) {
        const mongoRepo = new MongoCatalogEntryRepository();
        cachedMongoCatalogEntryRepo = {
          querySuggestions: (filter, now) => mongoRepo.querySuggestions(filter, now),
          findByCatalogId: (catalogId, now) => mongoRepo.findByCatalogId(catalogId, now),
          upsertMany: async (entries) => {
            await mongoRepo.upsertMany(entries);
          },
          listByCatalogIds: (ids) => mongoRepo.listByCatalogIds(ids),
        };
      }
      const seededRepo = cachedMongoCatalogEntryRepo;
      entryRepo = seededRepo;
      if (catalogSeedPromise === null) {
        catalogSeedPromise = (async () => {
          try {
            const seedEntries = loadGutenbergSeedCatalogEntries();
            if (seedEntries.length > 0) {
              await seededRepo.upsertMany(seedEntries);
            }
          } catch (err) {
            catalogSeedPromise = null;
            logger.warn("catalog_seed_failed", {
              message: err instanceof Error ? err.message : String(err),
            });
          }
        })();
      }
      await catalogSeedPromise;
    }

    let cacheRepo = deps.catalogCacheRepo;
    if (cacheRepo === undefined) {
      cachedMongoCatalogCacheRepo ??= createMongoCatalogQueryCacheAdapter(
        new MongoCatalogQueryCacheRepository(),
      );
      cacheRepo = cachedMongoCatalogCacheRepo;
    }

    let providerStateRepo = deps.catalogProviderStateRepo;
    if (providerStateRepo === undefined) {
      cachedMongoCatalogProviderStateRepo ??= createMongoCatalogProviderStateAdapter(
        new MongoCatalogProviderStateRepository(),
      );
      providerStateRepo = cachedMongoCatalogProviderStateRepo;
    }

    let outboundFetcher = deps.catalogOutboundFetcher;
    if (outboundFetcher === undefined) {
      cachedCatalogOutboundFetcher ??= createSafeOutboundFetcher();
      outboundFetcher = cachedCatalogOutboundFetcher;
    }

    let providers = deps.catalogProviders;
    if (providers === undefined) {
      if (cachedCatalogProviders === undefined) {
        let gutenbergEntries: ReturnType<typeof loadGutenbergSeedCatalogEntries> = [];
        try {
          gutenbergEntries = loadGutenbergSeedCatalogEntries();
        } catch {
          gutenbergEntries = [];
        }
        cachedCatalogProviders = [
          adaptCatalogProvider(createGutenbergIndexAdapter(gutenbergEntries)),
          adaptCatalogProvider(createDoabOapenAdapter({ fetcher: outboundFetcher })),
          adaptCatalogProvider(createOpenLibraryIaAdapter({ fetcher: outboundFetcher })),
          adaptCatalogProvider(createWikisourceAdapter({ fetcher: outboundFetcher })),
        ];
      }
      providers = cachedCatalogProviders;
    }

    let importReceiptPort = deps.catalogImportReceiptPort;
    if (importReceiptPort === undefined) {
      cachedCatalogImportReceiptPort ??= createMongoCatalogImportReceiptPort();
      importReceiptPort = cachedCatalogImportReceiptPort;
    }

    let bookLookupPort = deps.catalogBookLookupPort;
    if (bookLookupPort === undefined) {
      cachedCatalogBookLookupPort ??= createMongoCatalogBookLookupPort();
      bookLookupPort = cachedCatalogBookLookupPort;
    }

    return {
      entryRepo,
      cacheRepo,
      providerStateRepo,
      providers,
      outboundFetcher,
      importReceiptPort,
      bookLookupPort,
      bookRepo: getBookRepo(),
      hashPort: deps.catalogHashPort ?? defaultHashService,
      logger,
    };
  };

  const resolvePhase7Deps = async (): Promise<ResolvedPhase7Deps | null> => {
    const config = getConfig();
    const needsMongo =
      deps.userRepo === undefined ||
      deps.bookRepo === undefined ||
      deps.reviewRepo === undefined ||
      deps.exportJobRepo === undefined ||
      deps.exportDataSource === undefined ||
      deps.deletionJobRepo === undefined ||
      deps.deletionExecutor === undefined;

    if (needsMongo) {
      if (config.mongodbUri === undefined) {
        return null;
      }
      await ensureDbConnected(config.mongodbUri);
    }

    let catalogPort = deps.discoveryCatalogPort;
    if (catalogPort === undefined) {
      cachedDiscoveryCatalogPort ??= createFileDiscoveryCatalogPort();
      catalogPort = cachedDiscoveryCatalogPort;
    }
    let reviewRepo = deps.reviewRepo;
    if (reviewRepo === undefined) {
      cachedMongoReviewRepo ??= new MongoReviewRepository();
      reviewRepo = cachedMongoReviewRepo;
    }
    let exportJobRepo = deps.exportJobRepo;
    if (exportJobRepo === undefined) {
      cachedMongoExportJobRepo ??= createMongoExportJobAdapter(new MongoExportJobRepository());
      exportJobRepo = cachedMongoExportJobRepo;
    }
    let exportDataSource = deps.exportDataSource;
    if (exportDataSource === undefined) {
      cachedMongoExportDataSource ??= createMongoExportDataSource();
      exportDataSource = cachedMongoExportDataSource;
    }
    let exportArchiveBuilder = deps.exportArchiveBuilder;
    if (exportArchiveBuilder === undefined) {
      cachedExportArchiveBuilder ??= createFflateZipAdapter();
      exportArchiveBuilder = cachedExportArchiveBuilder;
    }
    let deletionJobRepo = deps.deletionJobRepo;
    if (deletionJobRepo === undefined) {
      cachedMongoDeletionJobRepo ??= createMongoDeletionJobAdapter(
        new MongoDeletionJobRepository(),
      );
      deletionJobRepo = cachedMongoDeletionJobRepo;
    }
    const users = getUserRepo();
    let deletionExecutor = deps.deletionExecutor;
    if (deletionExecutor === undefined) {
      cachedMongoDeletionExecutor ??= createMongoDeletionExecutor(users, clock, resolveDriveDeps);
      deletionExecutor = cachedMongoDeletionExecutor;
    }
    const deletionTokenPort = deps.deletionTokenPort ?? defaultDeletionTokenPort;

    return {
      users,
      books: getBookRepo(),
      catalogPort,
      reviewRepo,
      exportJobRepo,
      exportDataSource,
      exportArchiveBuilder,
      deletionJobRepo,
      deletionExecutor,
      deletionTokenPort,
    };
  };

  let cachedTombstonePurgeHandler: MaintenancePurgeTombstonesFn | undefined;

  const resolvePurgeTombstones = async (): Promise<MaintenancePurgeTombstonesFn | null> => {
    const config = getConfig();
    if (config.mongodbUri === undefined) {
      return null;
    }
    await ensureDbConnected(config.mongodbUri);
    cachedTombstonePurgeHandler ??= async ({ olderThan, limit }) => {
      const bookRepo =
        cachedMongoBookRepo instanceof MongoBookRepository
          ? cachedMongoBookRepo
          : new MongoBookRepository();
      const collectionRepo =
        cachedMongoCollectionRepo instanceof MongoCollectionRepository
          ? cachedMongoCollectionRepo
          : new MongoCollectionRepository();
      const books = await bookRepo.purgeExpiredDeletedBooks(olderThan, limit);
      const collections = await collectionRepo.purgeExpiredDeletedCollections(olderThan, limit);
      return { books, collections };
    };
    return cachedTombstonePurgeHandler;
  };

  const checkDatabaseHealth = async (
    timeoutMs: number,
  ): Promise<"ok" | "unavailable" | "unconfigured"> => {
    if (deps.isShuttingDown?.()) {
      return "unavailable";
    }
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

  let cachedReadingQuoteService: ReadingQuoteService | undefined;

  const getReadingQuoteService = (): ReadingQuoteService => {
    if (deps.readingQuoteService !== undefined) {
      return deps.readingQuoteService;
    }
    if (cachedReadingQuoteService === undefined) {
      const config = getConfig();
      cachedReadingQuoteService = createReadingQuoteService({
        apiKey: config.apiNinjasApiKey,
        categoryOverride: config.apiNinjasQuoteCategory,
        clock,
        logger,
      });
    }
    return cachedReadingQuoteService;
  };

  return {
    getConfig,
    clock,
    idGenerator,
    logger,
    resolveAuthDeps,
    resolveGoogleAuthDeps,
    resolveDesktopGoogleAuthDeps,
    resolveDesktopHandoffDeps,
    resolveLibraryDeps,
    resolvePhase3Deps,
    resolveSyncDeps,
    resolveDriveDeps,
    resolveAiDeps,
    resolveCatalogDeps,
    resolvePhase7Deps,
    resolvePurgeTombstones,
    getReadingQuoteService,
    checkDatabaseHealth,
  };
}
