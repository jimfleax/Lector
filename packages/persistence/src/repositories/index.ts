export {
  MongoAiCacheRepository,
  toAiCacheRecord,
  type AiCacheRecord,
} from "./ai-cache.repository.js";
export {
  MongoAiUsageRepository,
  toAiUsageRecord,
  type AdjustAiUsageInput,
  type AiUsageRecord,
  type ReleaseAiUsageInput,
  type ReserveAiTokensInput,
  type ReserveAiUsageInput,
} from "./ai-usage.repository.js";
export { MongoAnnotationRepository } from "./annotation.repository.js";
export { MongoBookRepository } from "./book.repository.js";
export { MongoBookPreferencesRepository } from "./book-preferences.repository.js";
export {
  findBookByOwnerAndCatalogId,
  listOwnedBooksForMatching,
  listOwnedCatalogIds,
  MongoCatalogEntryRepository,
  toCatalogEntry,
} from "./catalog-entry.repository.js";
export {
  MongoCatalogProviderStateRepository,
  type CircuitStateSnapshot,
  type RateLimitConsumeResult,
} from "./catalog-provider-state.repository.js";
export { MongoCatalogQueryCacheRepository } from "./catalog-query-cache.repository.js";
export { MongoCollectionRepository } from "./collection.repository.js";
export { MongoCollectionMembershipRepository } from "./collection-membership.repository.js";
export {
  MongoDeletionJobRepository,
  toDeletionJobRecord,
  type DeletionJobUpdatePatch,
} from "./deletion-job.repository.js";
export {
  createDesktopAuthHandoffRepository,
  type DesktopAuthHandoffModelLike,
  type DesktopAuthHandoffRecord,
  type DesktopAuthHandoffRepository,
} from "./desktop-auth-handoff.repository.js";
export {
  MongoDriveCredentialRepository,
  toDriveCredentialRecord,
  type UpdateDriveCredentialStatusInput,
  type UpsertDriveCredentialInput,
} from "./drive-credential.repository.js";
export { isDuplicateKeyError, translatePersistenceError } from "./errors.js";
export {
  MongoExportJobRepository,
  toExportJobRecord,
  type ExportJobUpdatePatch,
} from "./export-job.repository.js";
export { MongoExternalIdentityRepository } from "./external-identity.repository.js";
export {
  decodeCursor,
  encodeCursor,
  toBookPreferencesRecord,
  toBookRecord,
  toCollectionMembershipRecord,
  toCollectionRecord,
  toReadingProgressRecord,
  type DecodedCursor,
} from "./library-mappers.js";
export { toExternalIdentityRecord, toSessionRecord, toUserRecord } from "./mappers.js";
export {
  decodeTimestampCursor,
  encodeTimestampCursor,
  escapeRegex,
  toAnnotationRecord,
  toReadingGoalRecord,
  toReadingSessionRecord,
  toVocabularyEntryRecord,
  type DecodedTimestampCursor,
} from "./phase3-mappers.js";
export {
  purgeUserAiPrivateCache,
  purgeUserData,
  purgeUserIdentityAndRecord,
  purgeUserSessions,
  purgeUserSyncState,
  type UserDataPurgeCounts,
} from "./phase7-purge.js";
export { MongoReadingGoalRepository } from "./reading-goal.repository.js";
export { MongoReadingProgressRepository } from "./reading-progress.repository.js";
export { MongoReadingSessionRepository } from "./reading-session.repository.js";
export { MongoReviewRepository, toReviewRecord } from "./review.repository.js";
export { MongoSessionRepository } from "./session.repository.js";
export {
  MongoSyncConflictRepository,
  toSyncConflictRecord,
  type CreateSyncConflictInput,
  type ListSyncConflictsOptions,
  type ResolveSyncConflictInput,
  type SyncConflictPage,
  type SyncConflictRecord,
} from "./sync-conflict.repository.js";
export {
  decodeSyncCursor,
  encodeSyncCursor,
  type SyncCursorWatermark,
  type SyncEntityWatermark,
  type SyncEntityWatermarks,
} from "./sync-cursor.js";
export {
  MongoSyncPullRepository,
  type SyncPullEntityItem,
  type SyncPullOptions,
  type SyncPullResult,
} from "./sync-pull.repository.js";
export {
  MongoSyncReceiptRepository,
  toSyncReceiptRecord,
  type CreateSyncReceiptInput,
  type SyncReceiptRecord,
} from "./sync-receipt.repository.js";
export { MongoUserRepository } from "./user.repository.js";
export { MongoVocabularyEntryRepository } from "./vocabulary-entry.repository.js";
