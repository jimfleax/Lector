import type { PublicId } from "@lector/domain";
import {
  AiCacheModel,
  AiUsageModel,
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CatalogImportReceiptModel,
  CollectionMembershipModel,
  CollectionModel,
  DesktopAuthHandoffModel,
  DriveCredentialModel,
  ExportJobModel,
  ExternalIdentityModel,
  ReadingGoalModel,
  ReadingProgressModel,
  ReadingSessionModel,
  ReviewModel,
  SessionModel,
  SyncConflictModel,
  SyncReceiptModel,
  UserModel,
  VocabularyEntryModel,
} from "../models/index.js";

function assertNonEmptyOwnerId(ownerId: PublicId): void {
  if (typeof ownerId !== "string" || ownerId.trim().length === 0) {
    throw new Error("ownerId must be a non-empty string for purge operations");
  }
}

export interface UserDataPurgeCounts {
  readonly books: number;
  readonly collections: number;
  readonly collectionMemberships: number;
  readonly readingProgress: number;
  readonly bookPreferences: number;
  readonly annotations: number;
  readonly vocabularyEntries: number;
  readonly readingSessions: number;
  readonly readingGoals: number;
  readonly reviews: number;
  readonly exportJobs: number;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function purgeUserSessions(
  ownerId: PublicId,
): Promise<{ readonly deletedCount: number }> {
  assertNonEmptyOwnerId(ownerId);
  const user = await UserModel.findOne({ publicId: ownerId }).select({ _id: 1 }).lean().exec();
  if (user === null) {
    return { deletedCount: 0 };
  }
  const [sessions] = await Promise.all([
    SessionModel.deleteMany({ userId: user._id }).exec(),
    DesktopAuthHandoffModel.deleteMany({ userId: user._id }).exec(),
  ]);
  return { deletedCount: sessions.deletedCount ?? 0 };
}

/**
 * Deletes only `user_private` AI cache entries and user-scoped AI usage buckets owned by `ownerId`.
 * NEVER touches `shared_public` entries or other users' entries.
 */
export async function purgeUserAiPrivateCache(
  ownerId: PublicId,
): Promise<{ readonly deletedCount: number }> {
  assertNonEmptyOwnerId(ownerId);
  const usagePrefix = new RegExp(`^user:${escapeRegex(ownerId)}:`);
  const [cacheResult] = await Promise.all([
    AiCacheModel.deleteMany({
      scope: "user_private",
      ownerId,
    }).exec(),
    AiUsageModel.deleteMany({ bucketKey: usagePrefix }).exec(),
  ]);
  return { deletedCount: cacheResult.deletedCount ?? 0 };
}

export async function purgeUserSyncState(ownerId: PublicId): Promise<{
  readonly deletedConflicts: number;
  readonly deletedReceipts: number;
  readonly deletedCatalogImportReceipts: number;
}> {
  assertNonEmptyOwnerId(ownerId);
  const [conflicts, receipts, catalogImportReceipts] = await Promise.all([
    SyncConflictModel.deleteMany({ ownerId }).exec(),
    SyncReceiptModel.deleteMany({ ownerId }).exec(),
    CatalogImportReceiptModel.deleteMany({ ownerId }).exec(),
  ]);
  return {
    deletedConflicts: conflicts.deletedCount ?? 0,
    deletedReceipts: receipts.deletedCount ?? 0,
    deletedCatalogImportReceipts: catalogImportReceipts.deletedCount ?? 0,
  };
}

export async function purgeUserData(ownerId: PublicId): Promise<UserDataPurgeCounts> {
  assertNonEmptyOwnerId(ownerId);
  const [
    books,
    collections,
    collectionMemberships,
    readingProgress,
    bookPreferences,
    annotations,
    vocabularyEntries,
    readingSessions,
    readingGoals,
    reviews,
    exportJobs,
  ] = await Promise.all([
    BookModel.deleteMany({ ownerId }).exec(),
    CollectionModel.deleteMany({ ownerId }).exec(),
    CollectionMembershipModel.deleteMany({ ownerId }).exec(),
    ReadingProgressModel.deleteMany({ ownerId }).exec(),
    BookPreferencesModel.deleteMany({ ownerId }).exec(),
    AnnotationModel.deleteMany({ ownerId }).exec(),
    VocabularyEntryModel.deleteMany({ ownerId }).exec(),
    ReadingSessionModel.deleteMany({ ownerId }).exec(),
    ReadingGoalModel.deleteMany({ ownerId }).exec(),
    ReviewModel.deleteMany({ ownerId }).exec(),
    ExportJobModel.deleteMany({ ownerId }).exec(),
  ]);

  return {
    books: books.deletedCount ?? 0,
    collections: collections.deletedCount ?? 0,
    collectionMemberships: collectionMemberships.deletedCount ?? 0,
    readingProgress: readingProgress.deletedCount ?? 0,
    bookPreferences: bookPreferences.deletedCount ?? 0,
    annotations: annotations.deletedCount ?? 0,
    vocabularyEntries: vocabularyEntries.deletedCount ?? 0,
    readingSessions: readingSessions.deletedCount ?? 0,
    readingGoals: readingGoals.deletedCount ?? 0,
    reviews: reviews.deletedCount ?? 0,
    exportJobs: exportJobs.deletedCount ?? 0,
  };
}

export async function purgeUserIdentityAndRecord(ownerId: PublicId): Promise<{
  readonly deletedIdentities: number;
  readonly deletedDriveCredentials: number;
  readonly deletedUsers: number;
}> {
  assertNonEmptyOwnerId(ownerId);
  const user = await UserModel.findOne({ publicId: ownerId }).select({ _id: 1 }).lean().exec();
  let deletedIdentities = 0;
  if (user !== null) {
    const identities = await ExternalIdentityModel.deleteMany({ userId: user._id }).exec();
    deletedIdentities = identities.deletedCount ?? 0;
  }
  const [driveCredentials, users] = await Promise.all([
    DriveCredentialModel.deleteMany({ userId: ownerId }).exec(),
    UserModel.deleteMany({ publicId: ownerId }).exec(),
  ]);
  return {
    deletedIdentities,
    deletedDriveCredentials: driveCredentials.deletedCount ?? 0,
    deletedUsers: users.deletedCount ?? 0,
  };
}
