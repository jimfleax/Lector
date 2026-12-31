import { ConflictError } from "@lector/application";
import { randomUUID } from "node:crypto";
import { createInitialDeletionSteps } from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDatabase, disconnectDatabase } from "../connection.js";
import {
  MIGRATIONS,
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  migration0003AnnotationsVocabActivityIndexes,
  migration0004SyncIndexes,
  migration0005DriveCredentialsIndexes,
  migration0006AiIndexes,
  migration0007Phase7Indexes,
  runMigrations,
} from "../migrations/index.js";
import {
  AiCacheModel,
  AiUsageModel,
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CatalogImportReceiptModel,
  CollectionMembershipModel,
  CollectionModel,
  DeletionJobModel,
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
  deletionJobSchema,
  exportJobSchema,
  reviewSchema,
} from "../models/index.js";
import { MongoDeletionJobRepository, toDeletionJobRecord } from "./deletion-job.repository.js";
import { MongoExportJobRepository, toExportJobRecord } from "./export-job.repository.js";
import { MongoReadingGoalRepository } from "./reading-goal.repository.js";
import {
  purgeUserAiPrivateCache,
  purgeUserData,
  purgeUserIdentityAndRecord,
  purgeUserSessions,
  purgeUserSyncState,
} from "./phase7-purge.js";
import { MongoReviewRepository, toReviewRecord } from "./review.repository.js";
import { MongoUserRepository } from "./user.repository.js";

describe("Phase 7 schemas & indexes", () => {
  it("defines reviews collection, validation, and unique compound index", () => {
    expect(reviewSchema.get("collection")).toBe("reviews");
    expect(reviewSchema.indexes()).toContainEqual([
      { ownerId: 1, bookId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_reviews_owner_book" }),
    ]);

    const invalidRating = new ReviewModel({
      publicId: "rev-1",
      ownerId: "u-1",
      bookId: "b-1",
      rating: 6,
      isPrivate: true,
      schemaVersion: 1,
    });
    expect(invalidRating.validateSync()?.errors.rating).toBeDefined();

    const nonIntegerRating = new ReviewModel({
      publicId: "rev-2",
      ownerId: "u-1",
      bookId: "b-1",
      rating: 3.5,
      isPrivate: true,
      schemaVersion: 1,
    });
    expect(nonIntegerRating.validateSync()?.errors.rating).toBeDefined();

    const valid = new ReviewModel({
      publicId: "rev-3",
      ownerId: "u-1",
      bookId: "b-1",
      rating: 5,
      note: "Excellent read.",
      isPrivate: true,
      schemaVersion: 1,
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("defines export_jobs collection, defaults, and required indexes", () => {
    expect(exportJobSchema.get("collection")).toBe("export_jobs");
    expect(exportJobSchema.indexes()).toContainEqual([
      { ownerId: 1, createdAt: -1 },
      expect.objectContaining({ name: "idx_export_jobs_owner_created_at" }),
    ]);
    expect(exportJobSchema.indexes()).toContainEqual([
      { ownerId: 1, publicId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_export_jobs_owner_public_id" }),
    ]);

    const valid = new ExportJobModel({
      publicId: "exp-1",
      ownerId: "u-1",
      state: "pending",
      counts: {
        books: 1,
        collections: 0,
        progress: 1,
        annotations: 2,
        vocabulary: 3,
        reviews: 1,
        goals: 1,
        sessions: 4,
      },
      excludesCommercialBinaries: true,
      includeAiHistory: false,
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("defines deletion_jobs collection, steps, and required indexes", () => {
    expect(deletionJobSchema.get("collection")).toBe("deletion_jobs");
    expect(deletionJobSchema.indexes()).toContainEqual([
      { accountId: 1, state: 1 },
      expect.objectContaining({ name: "idx_deletion_jobs_account_state" }),
    ]);
    expect(deletionJobSchema.indexes()).toContainEqual([
      { accountId: 1 },
      expect.objectContaining({
        unique: true,
        name: "uniq_deletion_jobs_account_active",
        partialFilterExpression: { state: { $in: ["pending", "in_progress"] } },
      }),
    ]);
    expect(deletionJobSchema.indexes()).toContainEqual([
      { state: 1, updatedAt: 1 },
      expect.objectContaining({ name: "idx_deletion_jobs_state_updated_at" }),
    ]);
    expect(deletionJobSchema.indexes()).toContainEqual([
      { resumeTokenHash: 1 },
      expect.objectContaining({ sparse: true, name: "idx_deletion_jobs_resume_token_hash" }),
    ]);

    const valid = new DeletionJobModel({
      publicId: "del-1",
      accountId: "u-1",
      state: "pending",
      confirmDeleteManagedDriveFiles: false,
      steps: createInitialDeletionSteps(false),
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("registers migration 0007 in MIGRATIONS after 0001-0006", () => {
    expect(MIGRATIONS.map((m) => m.id)).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
      "0004_sync_indexes",
      "0005_drive_credentials_indexes",
      "0006_ai_indexes",
      "0007_phase7_indexes",
      "0008_open_catalog_indexes",
      "0009_book_content_fingerprint_index",
      "0010_reading_metrics_preferences",
      "0011_desktop_auth_handoff_indexes",
      "0012_catalog_receipts_and_tombstone_indexes",
      "0013_c2_indexes",
    ]);
  });
});

describe("Phase 7 mappers and fail-closed guards", () => {
  it("maps review, export job, and deletion job docs without _id/__v and clones dates", () => {
    const now = new Date("2026-12-28T00:00:00.000Z");

    const review = toReviewRecord({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      publicId: "rev-1",
      ownerId: "u-1",
      bookId: "b-1",
      rating: 4,
      note: "Thoughtful",
      isPrivate: true,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    expect("_id" in review).toBe(false);
    expect(review.createdAt).not.toBe(now);
    expect(review.updatedAt).not.toBe(now);

    const exportJob = toExportJobRecord({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      publicId: "exp-1",
      ownerId: "u-1",
      state: "completed",
      counts: {
        books: 1,
        collections: 0,
        progress: 1,
        annotations: 0,
        vocabulary: 0,
        reviews: 1,
        goals: 0,
        sessions: 2,
        aiHistory: 3,
      },
      byteSize: 1024,
      excludesCommercialBinaries: true,
      includeAiHistory: true,
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    });
    expect("_id" in exportJob).toBe(false);
    expect(exportJob.counts.aiHistory).toBe(3);
    expect(exportJob.completedAt).not.toBe(now);

    const deletionJob = toDeletionJobRecord({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      publicId: "del-1",
      accountId: "u-1",
      state: "in_progress",
      confirmDeleteManagedDriveFiles: true,
      steps: [
        {
          name: "sessions",
          status: "completed",
          attempts: 1,
          completedAt: now,
        },
      ],
      resumeTokenHash: "hash-1",
      resumeTokenExpiresAt: now,
      createdAt: now,
      updatedAt: now,
    });
    expect("_id" in deletionJob).toBe(false);
    expect(deletionJob.steps[0]?.completedAt).not.toBe(now);
    expect(deletionJob.resumeTokenExpiresAt).not.toBe(now);
  });

  it("rejects empty ownerId on all purge helpers and blank resumeTokenHash", async () => {
    await expect(purgeUserSessions("   ")).rejects.toThrow(/ownerId/);
    await expect(purgeUserAiPrivateCache("")).rejects.toThrow(/ownerId/);
    await expect(purgeUserSyncState(" ")).rejects.toThrow(/ownerId/);
    await expect(purgeUserData("")).rejects.toThrow(/ownerId/);
    await expect(purgeUserIdentityAndRecord("   ")).rejects.toThrow(/ownerId/);

    const deletionRepo = new MongoDeletionJobRepository();
    expect(await deletionRepo.findByResumeTokenHash("   ")).toBeNull();
  });

  it("purges desktop auth handoffs with sessions and user-scoped AI usage buckets with AI cache", async () => {
    const userObjectId = new mongoose.Types.ObjectId();
    vi.spyOn(UserModel, "findOne").mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue({ _id: userObjectId }),
    } as never);
    const sessionDelete = vi
      .spyOn(SessionModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 2 }) } as never);
    const handoffDelete = vi
      .spyOn(DesktopAuthHandoffModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 1 }) } as never);

    expect(await purgeUserSessions("user-123")).toEqual({ deletedCount: 2 });
    expect(sessionDelete).toHaveBeenCalledWith({ userId: userObjectId });
    expect(handoffDelete).toHaveBeenCalledWith({ userId: userObjectId });

    const aiCacheDelete = vi
      .spyOn(AiCacheModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 3 }) } as never);
    const aiUsageDelete = vi
      .spyOn(AiUsageModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 4 }) } as never);

    expect(await purgeUserAiPrivateCache("user.123")).toEqual({ deletedCount: 3 });
    expect(aiCacheDelete).toHaveBeenCalledWith({ scope: "user_private", ownerId: "user.123" });
    const usageFilter = aiUsageDelete.mock.calls[0]?.[0] as unknown as { bucketKey: RegExp };
    expect(usageFilter.bucketKey.test("user:user.123:day:2026-12-31:tokens")).toBe(true);
    expect(usageFilter.bucketKey.test("user:userX123:day:2026-12-31:tokens")).toBe(false);
    expect(usageFilter.bucketKey.test("system:day:2026-12-31")).toBe(false);
    vi.restoreAllMocks();
  });

  it("purges catalog import receipts alongside sync conflicts and sync receipts", async () => {
    const conflictDelete = vi
      .spyOn(SyncConflictModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 2 }) } as never);
    const receiptDelete = vi
      .spyOn(SyncReceiptModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 3 }) } as never);
    const catalogReceiptDelete = vi
      .spyOn(CatalogImportReceiptModel, "deleteMany")
      .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 4 }) } as never);

    expect(await purgeUserSyncState("user-123")).toEqual({
      deletedConflicts: 2,
      deletedReceipts: 3,
      deletedCatalogImportReceipts: 4,
    });
    expect(conflictDelete).toHaveBeenCalledWith({ ownerId: "user-123" });
    expect(receiptDelete).toHaveBeenCalledWith({ ownerId: "user-123" });
    expect(catalogReceiptDelete).toHaveBeenCalledWith({ ownerId: "user-123" });
    vi.restoreAllMocks();
  });

  it("fences MongoDeletionJobRepository.updateStepIfClaimed on status in_progress and attempts", async () => {
    const repo = new MongoDeletionJobRepository();
    const now = new Date("2026-12-31T00:00:00.000Z");
    const findOneAndUpdateSpy = vi.spyOn(DeletionJobModel, "findOneAndUpdate").mockReturnValue({
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(null),
    } as never);

    const fenced = await repo.updateStepIfClaimed(
      "del-1",
      "sessions",
      2,
      { name: "sessions", status: "completed", attempts: 2, completedAt: now },
      now,
    );
    expect(fenced).toBeNull();
    expect(findOneAndUpdateSpy).toHaveBeenCalledWith(
      {
        publicId: "del-1",
        steps: {
          $elemMatch: {
            name: "sessions",
            status: "in_progress",
            attempts: 2,
          },
        },
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          "steps.$.status": "completed",
          "steps.$.completedAt": now,
        }),
      }),
      { returnDocument: "after", runValidators: true },
    );

    vi.restoreAllMocks();
  });

  it("C2C-15 / C2V-01: preserves omitted fields, only unsets explicit clearFields, and enforces expectedRevision OCC", async () => {
    const repo = new MongoReadingGoalRepository();
    const now = new Date("2026-12-31T00:00:00.000Z");
    const spy = vi.spyOn(ReadingGoalModel, "findOneAndUpdate").mockReturnValue({
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(null),
    } as never);

    // Partial update without clearFields must NOT $unset omitted optional fields.
    await expect(
      repo.upsert(
        {
          ownerId: "user-1",
          dailyTargetMinutes: 30,
          updatedAt: now,
          revision: 3,
          schemaVersion: 1,
        },
        { expectedRevision: 2 },
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(spy).toHaveBeenNthCalledWith(
      1,
      { ownerId: "user-1", revision: 2 },
      {
        $set: {
          ownerId: "user-1",
          dailyTargetMinutes: 30,
          updatedAt: now,
          revision: 3,
          schemaVersion: 1,
        },
      },
      { upsert: false, returnDocument: "after", runValidators: true },
    );

    // Explicit clearFields must $unset ONLY those fields and never put them in $set.
    spy.mockReturnValueOnce({
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue({
        ownerId: "user-1",
        dailyTargetMinutes: 30,
        timezone: "UTC",
        updatedAt: now,
        revision: 4,
        schemaVersion: 1,
      }),
    } as never);

    await repo.upsert(
      {
        ownerId: "user-1",
        dailyTargetMinutes: 30,
        dailyTargetPages: 99,
        timezone: "UTC",
        updatedAt: now,
        revision: 4,
        schemaVersion: 1,
      },
      { expectedRevision: 3, clearFields: ["dailyTargetPages"] },
    );

    expect(spy).toHaveBeenNthCalledWith(
      2,
      { ownerId: "user-1", revision: 3 },
      {
        $set: {
          ownerId: "user-1",
          dailyTargetMinutes: 30,
          timezone: "UTC",
          updatedAt: now,
          revision: 4,
          schemaVersion: 1,
        },
        $unset: {
          dailyTargetPages: 1,
        },
      },
      { upsert: false, returnDocument: "after", runValidators: true },
    );

    vi.restoreAllMocks();
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("Phase 7 persistence integration (MongoDB)", () => {
  const reviewRepo = new MongoReviewRepository();
  const exportJobRepo = new MongoExportJobRepository();
  const deletionJobRepo = new MongoDeletionJobRepository();
  const userRepo = new MongoUserRepository();

  beforeAll(async () => {
    await connectDatabase(mongoUri ?? "");
    const db = mongoose.connection.db;
    if (db !== undefined) {
      await db.dropDatabase();
    }
  });

  beforeEach(async () => {
    const db = mongoose.connection.db;
    if (db === undefined) return;
    const cols = await db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("runs migration 0007 idempotently and verify() catches dropped index", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }

    const migrations = [
      migration0001IdentityIndexes,
      migration0002LibraryIndexes,
      migration0003AnnotationsVocabActivityIndexes,
      migration0004SyncIndexes,
      migration0005DriveCredentialsIndexes,
      migration0006AiIndexes,
      migration0007Phase7Indexes,
    ];

    const first = await runMigrations({ migrations, operatorRef: "p7-first" });
    expect(first.applied).toEqual(migrations.map((m) => m.id));

    const second = await runMigrations({ migrations, operatorRef: "p7-second" });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(migrations.map((m) => m.id));

    await db.collection("reviews").dropIndex("uniq_reviews_owner_book");
    await expect(migration0007Phase7Indexes.verify(db)).rejects.toThrow(/uniq_reviews_owner_book/);

    await migration0007Phase7Indexes.up(db);
    await expect(migration0007Phase7Indexes.verify(db)).resolves.toBeUndefined();
  });

  it("enforces reviews unique (ownerId, bookId), upsert, and cross-user isolation", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) throw new Error("DB unavailable");
    await migration0007Phase7Indexes.up(db);

    const userA = randomUUID();
    const userB = randomUUID();
    const bookId = randomUUID();
    const t1 = new Date("2026-12-28T01:00:00.000Z");
    const t2 = new Date("2026-12-28T02:00:00.000Z");

    const createdA = await reviewRepo.upsert({
      publicId: randomUUID(),
      ownerId: userA,
      bookId,
      rating: 4,
      note: "Great start",
      isPrivate: true,
      createdAt: t1,
      updatedAt: t1,
      schemaVersion: 1,
    });
    expect(createdA.rating).toBe(4);
    expect(await reviewRepo.findByOwnerAndBook(userB, bookId)).toBeNull();

    const updatedA = await reviewRepo.upsert({
      publicId: randomUUID(),
      ownerId: userA,
      bookId,
      rating: 5,
      isPrivate: true,
      createdAt: t2,
      updatedAt: t2,
      schemaVersion: 1,
    });
    expect(updatedA.publicId).toBe(createdA.publicId);
    expect(updatedA.rating).toBe(5);
    expect(updatedA.note).toBeUndefined();

    await reviewRepo.upsert({
      publicId: randomUUID(),
      ownerId: userB,
      bookId,
      rating: 2,
      note: "Different user opinion",
      isPrivate: true,
      createdAt: t1,
      updatedAt: t1,
      schemaVersion: 1,
    });

    expect(await reviewRepo.listByOwner(userA)).toHaveLength(1);
    expect(await reviewRepo.listByOwner(userB)).toHaveLength(1);
  });

  it("supports export_jobs CRUD, desc ordering, and owner scoping", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) throw new Error("DB unavailable");
    await migration0007Phase7Indexes.up(db);

    const userA = randomUUID();
    const userB = randomUUID();
    const baseCounts = {
      books: 1,
      collections: 0,
      progress: 1,
      annotations: 0,
      vocabulary: 0,
      reviews: 0,
      goals: 0,
      sessions: 0,
    };

    const j1 = await exportJobRepo.create({
      publicId: randomUUID(),
      ownerId: userA,
      state: "pending",
      counts: baseCounts,
      excludesCommercialBinaries: true,
      includeAiHistory: false,
      createdAt: new Date("2026-12-28T01:00:00.000Z"),
    });
    const j2 = await exportJobRepo.create({
      publicId: randomUUID(),
      ownerId: userA,
      state: "pending",
      counts: baseCounts,
      excludesCommercialBinaries: true,
      includeAiHistory: true,
      createdAt: new Date("2026-12-28T02:00:00.000Z"),
    });

    expect(await exportJobRepo.findByOwnerAndPublicId(userB, j1.publicId)).toBeNull();
    const listA = await exportJobRepo.listByOwner(userA, 1);
    expect(listA).toHaveLength(1);
    expect(listA[0]?.publicId).toBe(j2.publicId);

    const completed = await exportJobRepo.update(userA, j2.publicId, {
      state: "completed",
      byteSize: 4096,
      completedAt: new Date("2026-12-28T02:05:00.000Z"),
    });
    expect(completed?.state).toBe("completed");
    expect(completed?.byteSize).toBe(4096);
  });

  it("supports deletion_jobs CRUD, step updates, and findByResumeTokenHash", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) throw new Error("DB unavailable");
    await migration0007Phase7Indexes.up(db);

    const accountId = randomUUID();
    const now = new Date("2026-12-28T01:00:00.000Z");
    const steps = createInitialDeletionSteps(false);

    const created = await deletionJobRepo.create({
      publicId: randomUUID(),
      accountId,
      state: "pending",
      confirmDeleteManagedDriveFiles: false,
      steps,
      resumeTokenHash: "resume-hash-abc",
      resumeTokenExpiresAt: new Date("2026-12-29T01:00:00.000Z"),
      createdAt: now,
      updatedAt: now,
    });

    const foundByToken = await deletionJobRepo.findByResumeTokenHash("resume-hash-abc");
    expect(foundByToken?.publicId).toBe(created.publicId);

    const updatedSteps = steps.map((s) =>
      s.name === "sessions"
        ? { ...s, status: "completed" as const, attempts: 1, completedAt: now }
        : s,
    );
    const updated = await deletionJobRepo.update(created.publicId, {
      state: "in_progress",
      steps: updatedSteps,
      updatedAt: new Date("2026-12-28T01:05:00.000Z"),
    });
    expect(updated?.state).toBe("in_progress");
    expect(updated?.steps[0]?.status).toBe("completed");

    const latest = await deletionJobRepo.findLatestByAccount(accountId);
    expect(latest?.publicId).toBe(created.publicId);
  });

  it("updates user status to deleting via user.repository.updateStatus", async () => {
    const now = new Date("2026-12-28T01:00:00.000Z");
    const ownerId = randomUUID();
    await userRepo.create({
      publicId: ownerId,
      status: "active",
      interests: ["sci-fi"],
      preferences: {},
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    });

    const updated = await userRepo.updateStatus(
      ownerId,
      "deleting",
      new Date("2026-12-28T01:02:00.000Z"),
    );
    expect(updated?.status).toBe("deleting");
  });

  it("phase7-purge deletes only target user records and preserves User B and shared_public AI cache", async () => {
    const now = new Date("2026-12-28T01:00:00.000Z");
    const expires = new Date("2026-12-29T01:00:00.000Z");
    const userAPub = randomUUID();
    const userBPub = randomUUID();

    const userADoc = await UserModel.create({
      publicId: userAPub,
      status: "deleting",
      interests: [],
      preferences: {},
      schemaVersion: 1,
    });
    const userBDoc = await UserModel.create({
      publicId: userBPub,
      status: "active",
      interests: [],
      preferences: {},
      schemaVersion: 1,
    });

    await SessionModel.create([
      {
        publicId: randomUUID(),
        tokenHash: `tok-a-${randomUUID()}`,
        userId: userADoc._id,
        platform: "web",
        sessionVersion: 1,
        issuedAt: now,
        lastUsedAt: now,
        expiresAt: expires,
      },
      {
        publicId: randomUUID(),
        tokenHash: `tok-b-${randomUUID()}`,
        userId: userBDoc._id,
        platform: "web",
        sessionVersion: 1,
        issuedAt: now,
        lastUsedAt: now,
        expiresAt: expires,
      },
    ]);

    await ExternalIdentityModel.create([
      {
        userId: userADoc._id,
        provider: "google",
        providerSubject: `sub-a-${randomUUID()}`,
      },
      {
        userId: userBDoc._id,
        provider: "google",
        providerSubject: `sub-b-${randomUUID()}`,
      },
    ]);

    await DriveCredentialModel.create([
      {
        userId: userAPub,
        provider: "google_drive",
        status: "connected",
        encryptedRefreshToken: {
          alg: "aes-256-gcm",
          keyVersion: 1,
          iv: "iv",
          authTag: "tag",
          ciphertext: "cipher",
        },
        grantedScopes: ["https://www.googleapis.com/auth/drive.file"],
        updatedAt: now,
        revocationAttempts: 0,
        schemaVersion: 1,
      },
      {
        userId: userBPub,
        provider: "google_drive",
        status: "connected",
        encryptedRefreshToken: {
          alg: "aes-256-gcm",
          keyVersion: 1,
          iv: "iv",
          authTag: "tag",
          ciphertext: "cipher",
        },
        grantedScopes: ["https://www.googleapis.com/auth/drive.file"],
        updatedAt: now,
        revocationAttempts: 0,
        schemaVersion: 1,
      },
    ]);

    await AiCacheModel.create([
      {
        cacheKey: `priv-a-${randomUUID()}`,
        scope: "user_private",
        ownerId: userAPub,
        task: "explain",
        sourceLanguage: "en",
        targetLanguage: "en",
        modelId: "m1",
        providerSlug: "openrouter",
        promptVersion: "v1",
        policyVersion: "v1",
        normalizedInputHash: "ha",
        responseText: "A",
        createdAt: now,
        expiresAt: expires,
      },
      {
        cacheKey: `priv-b-${randomUUID()}`,
        scope: "user_private",
        ownerId: userBPub,
        task: "explain",
        sourceLanguage: "en",
        targetLanguage: "en",
        modelId: "m1",
        providerSlug: "openrouter",
        promptVersion: "v1",
        policyVersion: "v1",
        normalizedInputHash: "hb",
        responseText: "B",
        createdAt: now,
        expiresAt: expires,
      },
      {
        cacheKey: `shared-${randomUUID()}`,
        scope: "shared_public",
        task: "define",
        sourceLanguage: "en",
        targetLanguage: "en",
        modelId: "m1",
        providerSlug: "openrouter",
        promptVersion: "v1",
        policyVersion: "v1",
        normalizedInputHash: "hs",
        responseText: "SHARED",
        createdAt: now,
        expiresAt: expires,
      },
    ]);

    await SyncConflictModel.create([
      {
        conflictId: randomUUID(),
        ownerId: userAPub,
        entityType: "annotation",
        entityPublicId: randomUUID(),
        status: "open",
        serverSnapshot: {},
        clientPayload: {},
        serverRevision: 2,
        createdAt: now,
        schemaVersion: 1,
      },
      {
        conflictId: randomUUID(),
        ownerId: userBPub,
        entityType: "annotation",
        entityPublicId: randomUUID(),
        status: "open",
        serverSnapshot: {},
        clientPayload: {},
        serverRevision: 2,
        createdAt: now,
        schemaVersion: 1,
      },
    ]);

    await SyncReceiptModel.create([
      {
        ownerId: userAPub,
        operationId: randomUUID(),
        deviceId: "dev-a",
        entityType: "annotation",
        entityPublicId: randomUUID(),
        operationType: "create",
        status: "applied",
        serverRevision: 1,
        appliedAt: now,
        expiresAt: expires,
        schemaVersion: 1,
      },
      {
        ownerId: userBPub,
        operationId: randomUUID(),
        deviceId: "dev-b",
        entityType: "annotation",
        entityPublicId: randomUUID(),
        operationType: "create",
        status: "applied",
        serverRevision: 1,
        appliedAt: now,
        expiresAt: expires,
        schemaVersion: 1,
      },
    ]);

    await CatalogImportReceiptModel.create([
      {
        ownerId: userAPub,
        operationId: randomUUID(),
        catalogId: "gutenberg:1001",
        sha256: "sha-a",
        bookPublicId: randomUUID(),
        status: "applied",
      },
      {
        ownerId: userBPub,
        operationId: randomUUID(),
        catalogId: "gutenberg:1002",
        sha256: "sha-b",
        bookPublicId: randomUUID(),
        status: "applied",
      },
    ]);

    const bookAId = randomUUID();
    const bookBId = randomUUID();
    for (const [ownerId, bookId] of [
      [userAPub, bookAId],
      [userBPub, bookBId],
    ] as const) {
      const colId = randomUUID();
      await BookModel.create({
        publicId: bookId,
        ownerId,
        title: "Book",
        authors: [],
        format: "epub",
        originalFileName: "book.epub",
        sources: [{ kind: "web_upload", importedAt: now }],
        status: "want_to_read",
        createdAt: now,
        updatedAt: now,
        revision: 1,
        schemaVersion: 1,
      });
      await CollectionModel.create({
        publicId: colId,
        ownerId,
        name: "Shelf",
        createdAt: now,
        updatedAt: now,
        schemaVersion: 1,
      });
      await CollectionMembershipModel.create({
        ownerId,
        collectionId: colId,
        bookId,
        addedAt: now,
      });
      await ReadingProgressModel.create({
        ownerId,
        bookId,
        format: "epub",
        progress: 0.5,
        location: { cfi: "epubcfi(/6/2)" },
        lastReadAt: now,
        revision: 1,
        updatedAt: now,
        schemaVersion: 1,
      });
      await BookPreferencesModel.create({
        ownerId,
        bookId,
        format: "epub",
        theme: "dark",
        updatedAt: now,
      });
      await AnnotationModel.create({
        publicId: randomUUID(),
        ownerId,
        bookId,
        type: "highlight",
        location: { cfi: "epubcfi(/6/2)" },
        selectedText: "quote",
        color: "yellow",
        anchorState: "resolved",
        createdAt: now,
        updatedAt: now,
        revision: 1,
        schemaVersion: 1,
      });
      await VocabularyEntryModel.create({
        publicId: randomUUID(),
        ownerId,
        term: "lucid",
        normalizedTerm: "lucid",
        reviewStatus: "new",
        createdAt: now,
        updatedAt: now,
        revision: 1,
        schemaVersion: 1,
      });
      await ReadingSessionModel.create({
        publicId: randomUUID(),
        ownerId,
        bookId,
        startedAt: now,
        endedAt: expires,
        durationMs: 60_000,
        activeEventCount: 5,
        estimationMethod: "active_events_capped_idle_v1",
        source: "web",
        createdAt: now,
        updatedAt: now,
        schemaVersion: 1,
      });
      await ReadingGoalModel.create({
        ownerId,
        dailyTargetMinutes: 30,
        updatedAt: now,
        revision: 1,
        schemaVersion: 1,
      });
      await ReviewModel.create({
        publicId: randomUUID(),
        ownerId,
        bookId,
        rating: 5,
        isPrivate: true,
        schemaVersion: 1,
      });
      await ExportJobModel.create({
        publicId: randomUUID(),
        ownerId,
        state: "completed",
        counts: {
          books: 1,
          collections: 1,
          progress: 1,
          annotations: 1,
          vocabulary: 1,
          reviews: 1,
          goals: 1,
          sessions: 1,
        },
        excludesCommercialBinaries: true,
        includeAiHistory: false,
      });
    }

    expect((await purgeUserSessions(userAPub)).deletedCount).toBe(1);
    expect((await purgeUserAiPrivateCache(userAPub)).deletedCount).toBe(1);
    expect(await purgeUserSyncState(userAPub)).toEqual({
      deletedConflicts: 1,
      deletedReceipts: 1,
      deletedCatalogImportReceipts: 1,
    });
    expect(await purgeUserData(userAPub)).toEqual({
      books: 1,
      collections: 1,
      collectionMemberships: 1,
      readingProgress: 1,
      bookPreferences: 1,
      annotations: 1,
      vocabularyEntries: 1,
      readingSessions: 1,
      readingGoals: 1,
      reviews: 1,
      exportJobs: 1,
    });
    expect(await purgeUserIdentityAndRecord(userAPub)).toEqual({
      deletedIdentities: 1,
      deletedDriveCredentials: 1,
      deletedUsers: 1,
    });

    // User B + shared_public cache must remain untouched.
    expect(await SessionModel.countDocuments({ userId: userBDoc._id })).toBe(1);
    expect(await ExternalIdentityModel.countDocuments({ userId: userBDoc._id })).toBe(1);
    expect(await DriveCredentialModel.countDocuments({ userId: userBPub })).toBe(1);
    expect(await UserModel.countDocuments({ publicId: userBPub })).toBe(1);
    expect(await AiCacheModel.countDocuments({ scope: "user_private", ownerId: userBPub })).toBe(1);
    expect(await AiCacheModel.countDocuments({ scope: "shared_public" })).toBe(1);
    expect(await SyncConflictModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await SyncReceiptModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await CatalogImportReceiptModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await BookModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await CollectionModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await CollectionMembershipModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await ReadingProgressModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await BookPreferencesModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await AnnotationModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await VocabularyEntryModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await ReadingSessionModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await ReadingGoalModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await ReviewModel.countDocuments({ ownerId: userBPub })).toBe(1);
    expect(await ExportJobModel.countDocuments({ ownerId: userBPub })).toBe(1);
  });
});
