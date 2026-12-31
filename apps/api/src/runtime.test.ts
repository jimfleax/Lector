import { ConflictError, NotFoundError } from "@lector/application";
import {
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CatalogImportReceiptModel,
  CollectionMembershipModel,
  CollectionModel,
  MongoBookRepository,
  MongoCollectionRepository,
  ReadingGoalModel,
  ReadingProgressModel,
  ReadingSessionModel,
  SyncReceiptModel,
  VocabularyEntryModel,
  type MongoAiUsageRepository,
  type MongoDeletionJobRepository,
  type MongoExportJobRepository,
  type MongoSyncReceiptRepository,
} from "@lector/persistence";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLazyRuntime,
  createMongoAiUsageAdapter,
  createMongoCatalogImportReceiptPort,
  createMongoDeletionJobAdapter,
  createMongoDriveBookSourceAdapter,
  createMongoExportJobAdapter,
  createMongoSyncPullAdapter,
  createMongoSyncReceiptAdapter,
  resolveAppConfig,
} from "./runtime.js";

function mockChain(result: unknown) {
  const limit = vi.fn().mockReturnThis();
  const sort = vi.fn().mockReturnThis();
  const lean = vi.fn().mockReturnThis();
  const exec = vi.fn().mockResolvedValue(result);
  return { query: { sort, limit, lean, exec }, sort, limit };
}

describe("Slice 6 runtime adapter fixes (F-12, F-13, F-14, F-15b, F-21b)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("F-12: queries only the requested entity collection in createMongoSyncPullAdapter", async () => {
    const updatedAt = new Date("2026-12-30T10:00:00.000Z");
    const annotationQuery = mockChain([
      {
        _id: "mongo-id",
        __v: 0,
        publicId: "ann-1",
        ownerId: "user-1",
        revision: 2,
        updatedAt,
        deletedAt: null,
        selectedText: "quote",
      },
      {
        _id: "mongo-id-2",
        __v: 0,
        publicId: "ann-2",
        ownerId: "user-1",
        revision: 3,
        updatedAt,
        deletedAt: updatedAt,
      },
    ]);
    const annFind = vi
      .spyOn(AnnotationModel, "find")
      .mockReturnValue(annotationQuery.query as never);
    const bookFind = vi.spyOn(BookModel, "find");
    const prefFind = vi.spyOn(BookPreferencesModel, "find");
    const colFind = vi.spyOn(CollectionModel, "find");
    const memFind = vi.spyOn(CollectionMembershipModel, "find");
    const progFind = vi.spyOn(ReadingProgressModel, "find");
    const vocabFind = vi.spyOn(VocabularyEntryModel, "find");
    const goalFind = vi.spyOn(ReadingGoalModel, "find");
    const sessionFind = vi.spyOn(ReadingSessionModel, "find");

    const adapter = createMongoSyncPullAdapter();
    const items = await adapter.listEntityChangesAfter("user-1", "annotation", null, 20);

    expect(annFind).toHaveBeenCalledTimes(1);
    expect(annotationQuery.limit).toHaveBeenCalledWith(20);
    expect(bookFind).not.toHaveBeenCalled();
    expect(prefFind).not.toHaveBeenCalled();
    expect(colFind).not.toHaveBeenCalled();
    expect(memFind).not.toHaveBeenCalled();
    expect(progFind).not.toHaveBeenCalled();
    expect(vocabFind).not.toHaveBeenCalled();
    expect(goalFind).not.toHaveBeenCalled();
    expect(sessionFind).not.toHaveBeenCalled();

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      entityType: "annotation",
      entityPublicId: "ann-1",
      operationType: "update",
      revision: 2,
      deletedAt: null,
    });
    expect(items[0]?.data).not.toHaveProperty("_id");
    expect(items[0]?.data).not.toHaveProperty("__v");
    expect(items[1]).toMatchObject({
      entityType: "annotation",
      entityPublicId: "ann-2",
      operationType: "delete",
      revision: 3,
      deletedAt: updatedAt,
      data: null,
    });
  });

  it("F-12/R2-04: uses bounded _syncId aggregation for same-timestamp and strictly-after collection_membership queries and sorts by code-unit order", async () => {
    const ts = new Date("2026-12-30T10:00:00.000Z");
    const memFind = vi.spyOn(CollectionMembershipModel, "find");
    const memAggregate = vi
      .spyOn(CollectionMembershipModel, "aggregate")
      .mockReturnValueOnce({
        exec: vi.fn().mockResolvedValue([
          { collectionId: "c", bookId: "b", ownerId: "user-1", addedAt: ts },
          { collectionId: "c", bookId: "Z", ownerId: "user-1", addedAt: ts },
        ]),
      } as never)
      .mockReturnValueOnce({
        exec: vi.fn().mockResolvedValue([]),
      } as never);

    const adapter = createMongoSyncPullAdapter();
    const items = await adapter.listEntityChangesAfter(
      "user-1",
      "collection_membership",
      { ts: ts.toISOString(), id: "c:A" },
      10,
    );

    expect(memFind).not.toHaveBeenCalled();
    expect(memAggregate).toHaveBeenCalledTimes(2);
    expect(memAggregate).toHaveBeenNthCalledWith(1, [
      {
        $match: {
          ownerId: "user-1",
          addedAt: ts,
          $expr: {
            $gt: [{ $concat: ["$collectionId", ":", "$bookId"] }, "c:A"],
          },
        },
      },
      { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
      { $sort: { _syncId: 1 } },
      { $limit: 10 },
      { $project: { _syncId: 0 } },
    ]);
    expect(memAggregate).toHaveBeenNthCalledWith(2, [
      {
        $match: {
          ownerId: "user-1",
          addedAt: { $gt: ts },
        },
      },
      { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
      { $sort: { addedAt: 1, _syncId: 1 } },
      { $limit: 10 },
      { $project: { _syncId: 0 } },
    ]);
    // Code-unit order: "c:Z" < "c:b" (uppercase ASCII 90 < lowercase ASCII 98).
    expect(items.map((i) => i.entityPublicId)).toEqual(["c:Z", "c:b"]);
  });

  it("R2-04: uses _syncId aggregation for initial collection_membership pull and clamps fetchLimit", async () => {
    const ts = new Date("2026-12-30T10:00:00.000Z");
    const memFind = vi.spyOn(CollectionMembershipModel, "find");
    const memAggregate = vi.spyOn(CollectionMembershipModel, "aggregate").mockReturnValueOnce({
      exec: vi.fn().mockResolvedValue([
        { collectionId: "a-1", bookId: "b", ownerId: "user-1", addedAt: ts },
        { collectionId: "a", bookId: "z", ownerId: "user-1", addedAt: ts },
      ]),
    } as never);

    const adapter = createMongoSyncPullAdapter();
    const items = await adapter.listEntityChangesAfter("user-1", "collection_membership", null, 200);

    expect(memFind).not.toHaveBeenCalled();
    expect(memAggregate).toHaveBeenCalledTimes(1);
    expect(memAggregate).toHaveBeenCalledWith([
      { $match: { ownerId: "user-1" } },
      { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
      { $sort: { addedAt: 1, _syncId: 1 } },
      { $limit: 101 },
      { $project: { _syncId: 0 } },
    ]);
    // Code-unit order on composite ID: "a-1:b" ('-' = 45) < "a:z" (':' = 58).
    expect(items.map((i) => i.entityPublicId)).toEqual(["a-1:b", "a:z"]);
  });

  it("R2-04: preserves same-timestamp collection_membership rows past watermark when >fetchLimit share addedAt", async () => {
    const ts = new Date("2026-12-30T10:00:00.000Z");
    const memAggregate = vi
      .spyOn(CollectionMembershipModel, "aggregate")
      .mockImplementationOnce((pipeline) => {
        const match = (
          pipeline[0] as { $match?: { $expr?: { $gt?: [unknown, string] } } } | undefined
        )?.$match;
        expect(match?.$expr?.$gt).toEqual([{ $concat: ["$collectionId", ":", "$bookId"] }, "c:02"]);
        return {
          exec: vi.fn().mockResolvedValue([
            { collectionId: "c", bookId: "03", ownerId: "user-1", addedAt: ts },
            { collectionId: "c", bookId: "04", ownerId: "user-1", addedAt: ts },
          ]),
        } as never;
      })
      .mockReturnValueOnce({ exec: vi.fn().mockResolvedValue([]) } as never);

    const adapter = createMongoSyncPullAdapter();
    const items = await adapter.listEntityChangesAfter(
      "user-1",
      "collection_membership",
      { ts: ts.toISOString(), id: "c:02" },
      2,
    );

    expect(memAggregate).toHaveBeenCalledTimes(2);
    expect(items.map((i) => i.entityPublicId)).toEqual(["c:03", "c:04"]);
  });

  it("F-13: stores and retrieves catalog import receipts from CatalogImportReceiptModel", async () => {
    const longCatalogId = `openlib:${"x".repeat(192)}`;
    const syncFind = vi.spyOn(SyncReceiptModel, "findOne");
    const createSpy = vi
      .spyOn(CatalogImportReceiptModel, "create")
      .mockResolvedValue({} as never);
    const findOneSpy = vi.spyOn(CatalogImportReceiptModel, "findOne").mockReturnValue({
      lean: () => ({
        exec: async () => ({
          ownerId: "user-1",
          operationId: "op-1",
          catalogId: longCatalogId,
          sha256: "abc123",
          bookPublicId: "book-1",
          status: "applied",
        }),
      }),
    } as never);

    const port = createMongoCatalogImportReceiptPort();
    await port.recordReceipt("user-1", "op-1", "book-1", "abc123", longCatalogId);
    expect(createSpy).toHaveBeenCalledWith({
      ownerId: "user-1",
      operationId: "op-1",
      catalogId: longCatalogId,
      sha256: "abc123",
      bookPublicId: "book-1",
      status: "applied",
    });

    const found = await port.findByOwnerOperation("user-1", "op-1");
    expect(findOneSpy).toHaveBeenCalledWith({ ownerId: "user-1", operationId: "op-1" });
    expect(syncFind).not.toHaveBeenCalled();
    expect(found).toEqual({
      ownerId: "user-1",
      operationId: "op-1",
      bookId: "book-1",
      sha256: "abc123",
      catalogId: longCatalogId,
    });
  });

  it("F-14: reserves tokens atomically, rolls back on cap/error, releases quota, and reconciles delta", async () => {
    const now = new Date("2026-12-30T12:00:00.000Z");
    const limits = {
      perUserDailyTasks: { define: 10, explain: 10, translate: 10, summarize: 10 },
      perUserDailyTokens: 1000,
      systemDailyRequests: 100,
      systemRpm: 20,
    };

    const makeMockRepo = () => ({
      getUsage: vi.fn().mockResolvedValue(null),
      tryReserveTokens: vi.fn().mockResolvedValue({
        bucketKey: "tokens",
        requestCount: 0,
        tokenCount: 200,
        cacheHitCount: 0,
        expiresAt: now,
      }),
      tryReserveQuota: vi.fn().mockResolvedValue({
        bucketKey: "bucket",
        requestCount: 1,
        tokenCount: 0,
        cacheHitCount: 0,
        expiresAt: now,
      }),
      releaseQuota: vi.fn().mockResolvedValue(null),
      adjustUsage: vi.fn().mockResolvedValue({
        bucketKey: "bucket",
        requestCount: 1,
        tokenCount: 0,
        cacheHitCount: 0,
        expiresAt: now,
      }),
    });

    // 1. Token budget cap exceeded -> returns user_token_daily without touching request buckets.
    const capRepo = makeMockRepo();
    capRepo.tryReserveTokens.mockResolvedValueOnce(null);
    const capAdapter = createMongoAiUsageAdapter(capRepo as unknown as MongoAiUsageRepository);
    const capRes = await capAdapter.reserveQuota({
      ownerId: "user-1",
      requestId: "r1",
      task: "define",
      estimatedTokens: 200,
      now,
      limits,
    });
    expect(capRes).toMatchObject({ allowed: false, reason: "user_token_daily" });
    expect(capRepo.tryReserveQuota).not.toHaveBeenCalled();

    // 2. Later bucket throws -> previously reserved buckets (tokens + sysRpm) rolled back.
    const errRepo = makeMockRepo();
    errRepo.tryReserveQuota
      .mockResolvedValueOnce({
        bucketKey: "system:min:2026-12-30T12:00",
        requestCount: 1,
        tokenCount: 0,
        cacheHitCount: 0,
        expiresAt: now,
      })
      .mockRejectedValueOnce(new Error("db hiccup"));
    const errAdapter = createMongoAiUsageAdapter(errRepo as unknown as MongoAiUsageRepository);
    await expect(
      errAdapter.reserveQuota({
        ownerId: "user-1",
        requestId: "r2",
        task: "define",
        estimatedTokens: 200,
        now,
        limits,
      }),
    ).rejects.toThrow("db hiccup");
    expect(errRepo.releaseQuota).toHaveBeenCalledWith({
      bucketKey: "system:min:2026-12-30T12:00",
      requestDelta: 1,
    });
    expect(errRepo.releaseQuota).toHaveBeenCalledWith({
      bucketKey: "user:user-1:day:2026-12-30:tokens",
      tokenDelta: 200,
    });

    // 2b. Task bucket hits cap -> tokens, sysRpm, and sysDay are all rolled back.
    const taskCapRepo = makeMockRepo();
    taskCapRepo.tryReserveQuota
      .mockResolvedValueOnce({
        bucketKey: "system:min:2026-12-30T12:00",
        requestCount: 1,
        tokenCount: 0,
        cacheHitCount: 0,
        expiresAt: now,
      })
      .mockResolvedValueOnce({
        bucketKey: "system:day:2026-12-30",
        requestCount: 1,
        tokenCount: 0,
        cacheHitCount: 0,
        expiresAt: now,
      })
      .mockResolvedValueOnce(null);
    const taskCapAdapter = createMongoAiUsageAdapter(
      taskCapRepo as unknown as MongoAiUsageRepository,
    );
    const taskCapRes = await taskCapAdapter.reserveQuota({
      ownerId: "user-1",
      requestId: "r2b",
      task: "define",
      estimatedTokens: 200,
      now,
      limits,
    });
    expect(taskCapRes).toMatchObject({ allowed: false, reason: "user_task_daily" });
    expect(taskCapRepo.releaseQuota).toHaveBeenCalledWith({
      bucketKey: "system:day:2026-12-30",
      requestDelta: 1,
    });
    expect(taskCapRepo.releaseQuota).toHaveBeenCalledWith({
      bucketKey: "system:min:2026-12-30T12:00",
      requestDelta: 1,
    });
    expect(taskCapRepo.releaseQuota).toHaveBeenCalledWith({
      bucketKey: "user:user-1:day:2026-12-30:tokens",
      tokenDelta: 200,
    });

    // 3. releaseQuota refunds all 4 buckets.
    const relRepo = makeMockRepo();
    const relAdapter = createMongoAiUsageAdapter(relRepo as unknown as MongoAiUsageRepository);
    await relAdapter.releaseQuota?.({
      ownerId: "user-1",
      requestId: "r3",
      task: "define",
      estimatedTokens: 150,
      now,
    });
    expect(relRepo.releaseQuota).toHaveBeenCalledTimes(4);

    // 4. recordUsage reconciles negative delta (refund) and positive delta (adjust).
    const recRepo = makeMockRepo();
    const recAdapter = createMongoAiUsageAdapter(recRepo as unknown as MongoAiUsageRepository);
    await recAdapter.recordUsage({
      ownerId: "user-1",
      requestId: "r4",
      task: "define",
      cacheHit: false,
      inputTokens: 40,
      outputTokens: 60,
      reservedTokens: 250,
      now,
    });
    expect(recRepo.releaseQuota).toHaveBeenCalledWith({
      bucketKey: "user:user-1:day:2026-12-30:tokens",
      tokenDelta: 150,
    });
    await recAdapter.recordUsage({
      ownerId: "user-1",
      requestId: "r5",
      task: "define",
      cacheHit: false,
      inputTokens: 200,
      outputTokens: 100,
      reservedTokens: 250,
      now,
    });
    expect(recRepo.adjustUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        bucketKey: "user:user-1:day:2026-12-30:tokens",
        tokenDelta: 50,
      }),
    );
  });

  it("F-15b: throws NotFoundError when export or deletion job update returns null", async () => {
    const exportRepo = {
      create: vi.fn(),
      update: vi.fn().mockResolvedValue(null),
      findByOwnerAndPublicId: vi.fn(),
      listByOwner: vi.fn(),
    } as unknown as MongoExportJobRepository;
    const exportAdapter = createMongoExportJobAdapter(exportRepo);
    await expect(
      exportAdapter.update({
        publicId: "exp-1",
        ownerId: "user-1",
        state: "completed",
        counts: {
          books: 0,
          collections: 0,
          progress: 0,
          annotations: 0,
          vocabulary: 0,
          reviews: 0,
          goals: 0,
          sessions: 0,
        },
        excludesCommercialBinaries: true,
        includeAiHistory: false,
        createdAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const deletionRepo = {
      create: vi.fn(),
      findLatestByAccount: vi.fn(),
      findByPublicId: vi.fn(),
      findByResumeTokenHash: vi.fn(),
      update: vi.fn().mockResolvedValue(null),
    } as unknown as MongoDeletionJobRepository;
    const deletionAdapter = createMongoDeletionJobAdapter(deletionRepo);
    await expect(
      deletionAdapter.update({
        publicId: "del-1",
        accountId: "user-1",
        state: "in_progress",
        confirmDeleteManagedDriveFiles: false,
        steps: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("F-21b: warns loudly on invalid DRIVE_TOKEN_KEY_VERSION and refuses silent fallback to 1", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("DRIVE_TOKEN_KEY_VERSION", "bogus");

    expect(resolveAppConfig().driveTokenKeyVersion).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Invalid DRIVE_TOKEN_KEY_VERSION"),
    );

    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const runtime = createLazyRuntime({
      config: {
        nodeEnv: "test",
        driveTokenEncryptionKey: Buffer.alloc(32, 1).toString("base64"),
        sessionSecret: "a".repeat(32),
        googleClientId: "cid",
        googleClientSecret: "csecret",
        googleDriveRedirectUri: "http://localhost:3001/cb",
      },
      bookRepo: {} as never,
      driveCredentialRepo: {} as never,
      driveBookSourceRepo: {} as never,
      logger,
    });

    const driveDeps = await runtime.resolveDriveDeps();
    expect(driveDeps).toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      "drive_token_key_version_invalid",
      expect.objectContaining({
        message: expect.stringContaining("refusing to fall back"),
      }),
    );
  });

  it("delegates claimStep on createMongoDeletionJobAdapter and reserve/finalize/releasePending on createMongoSyncReceiptAdapter", async () => {
    const now = new Date("2026-12-31T00:00:00.000Z");
    const expiresAt = new Date("2027-01-30T00:00:00.000Z");

    const claimedJob = {
      publicId: "del-1",
      accountId: "user-1",
      state: "in_progress" as const,
      confirmDeleteManagedDriveFiles: false,
      steps: [{ name: "sessions" as const, status: "in_progress" as const, attempts: 1 }],
      createdAt: now,
      updatedAt: now,
    };
    const deletionRepo = {
      create: vi.fn(),
      findLatestByAccount: vi.fn(),
      findByPublicId: vi.fn(),
      findByResumeTokenHash: vi.fn(),
      update: vi.fn(),
      claimStep: vi.fn().mockResolvedValue(claimedJob),
    } as unknown as MongoDeletionJobRepository;
    const deletionAdapter = createMongoDeletionJobAdapter(deletionRepo);
    await expect(
      deletionAdapter.claimStep?.("del-1", "sessions", ["pending", "failed"], now),
    ).resolves.toEqual(claimedJob);
    expect(deletionRepo.claimStep).toHaveBeenCalledWith(
      "del-1",
      "sessions",
      ["pending", "failed"],
      now,
    );

    const persistedReceipt = {
      ownerId: "user-1",
      operationId: "op-1",
      deviceId: "dev-1",
      entityType: "book" as const,
      entityPublicId: "book-1",
      operationType: "create" as const,
      status: "applied" as const,
      serverRevision: 2,
      conflictId: null,
      reason: null,
      appliedAt: now,
      expiresAt,
    };
    const receiptRepo = {
      findByOperationId: vi.fn(),
      create: vi.fn(),
      reserve: vi.fn().mockResolvedValue({ ...persistedReceipt, status: "duplicate", serverRevision: null, reason: "IN_PROGRESS" }),
      finalize: vi.fn().mockResolvedValueOnce(persistedReceipt).mockResolvedValueOnce(null),
      releasePending: vi.fn().mockResolvedValue(true),
      findLastAppliedAt: vi.fn(),
    } as unknown as MongoSyncReceiptRepository;
    const receiptAdapter = createMongoSyncReceiptAdapter(receiptRepo);

    const reserved = await receiptAdapter.reserve({
      ownerId: "user-1",
      operationId: "op-1",
      deviceId: "dev-1",
      sequence: 7,
      entityType: "book",
      entityPublicId: "book-1",
      operationType: "create",
      status: "duplicate",
      errorCode: "IN_PROGRESS",
      completedAt: now,
      expiresAt,
    });
    expect(receiptRepo.reserve).toHaveBeenCalledWith({
      ownerId: "user-1",
      operationId: "op-1",
      deviceId: "dev-1",
      entityType: "book",
      entityPublicId: "book-1",
      operationType: "create",
      appliedAt: now,
      expiresAt,
    });
    expect(reserved).toMatchObject({ sequence: 7, errorCode: "IN_PROGRESS", status: "duplicate" });

    const finalized = await receiptAdapter.finalize({
      ownerId: "user-1",
      operationId: "op-1",
      deviceId: "dev-1",
      sequence: 7,
      entityType: "book",
      entityPublicId: "book-1",
      operationType: "create",
      status: "applied",
      resultRevision: 2,
      completedAt: now,
      expiresAt,
    });
    expect(receiptRepo.finalize).toHaveBeenCalledWith({
      ownerId: "user-1",
      operationId: "op-1",
      status: "applied",
      serverRevision: 2,
      conflictId: null,
      reason: null,
      appliedAt: now,
      expiresAt,
    });
    expect(finalized).toMatchObject({ sequence: 7, status: "applied", resultRevision: 2 });

    await expect(
      receiptAdapter.finalize({
        ownerId: "user-1",
        operationId: "op-1",
        deviceId: "dev-1",
        sequence: 7,
        entityType: "book",
        entityPublicId: "book-1",
        operationType: "create",
        status: "applied",
        completedAt: now,
        expiresAt,
      }),
    ).resolves.toBeNull();

    await expect(receiptAdapter.releasePending("user-1", "op-1")).resolves.toBe(true);
    expect(receiptRepo.releasePending).toHaveBeenCalledWith("user-1", "op-1");
  });

  it("R2-01: excludes soft-deleted books in createMongoDriveBookSourceAdapter.updateSources", async () => {
    const updatedAt = new Date("2026-12-31T01:00:00.000Z");
    const createdAt = new Date("2026-12-01T00:00:00.000Z");
    const sources = [
      {
        kind: "google_drive" as const,
        driveFileId: "drive-file-1",
        isLectorManaged: true,
        importedAt: updatedAt,
      },
    ];
    const findOneAndUpdate = vi
      .spyOn(BookModel, "findOneAndUpdate")
      .mockReturnValueOnce({
        lean: () => ({ exec: vi.fn().mockResolvedValue(null) }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({
          exec: vi.fn().mockResolvedValue({
            publicId: "book-1",
            ownerId: "user-1",
            title: "Sample Book",
            authors: ["Author"],
            format: "epub",
            sources,
            status: "want_to_read",
            createdAt,
            updatedAt,
            deletedAt: null,
            revision: 2,
            schemaVersion: 1,
          }),
        }),
      } as never);

    const adapter = createMongoDriveBookSourceAdapter();

    // Soft-deleted book -> filter rejects it and adapter returns null (triggering F-09 compensating delete).
    await expect(adapter.updateSources("user-1", "book-1", sources, updatedAt)).resolves.toBeNull();
    expect(findOneAndUpdate).toHaveBeenNthCalledWith(
      1,
      {
        ownerId: "user-1",
        publicId: "book-1",
        $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
      },
      { $set: { sources, updatedAt } },
      { returnDocument: "after", runValidators: true },
    );

    // Live book -> returns mapped BookRecord.
    const updated = await adapter.updateSources("user-1", "book-1", sources, updatedAt);
    expect(updated).toMatchObject({
      publicId: "book-1",
      ownerId: "user-1",
      sources,
      updatedAt,
    });
  });

  it("R2-10b: handles duplicate-key E11000 cleanly in createMongoCatalogImportReceiptPort.recordReceipt", async () => {
    const dupError = Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
    const otherError = new Error("connection lost");

    const createSpy = vi
      .spyOn(CatalogImportReceiptModel, "create")
      .mockRejectedValueOnce(dupError)
      .mockRejectedValueOnce(dupError)
      .mockRejectedValueOnce(dupError)
      .mockRejectedValueOnce(dupError)
      .mockRejectedValueOnce(otherError);
    const findOneSpy = vi
      .spyOn(CatalogImportReceiptModel, "findOne")
      .mockReturnValueOnce({
        lean: () => ({
          exec: async () => ({
            ownerId: "user-1",
            operationId: "op-1",
            catalogId: "gutenberg:1",
            sha256: "abc123",
            bookPublicId: "book-1",
            status: "applied",
          }),
        }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({
          exec: async () => ({
            ownerId: "user-1",
            operationId: "op-1",
            catalogId: null,
            sha256: "abc123",
            bookPublicId: "book-1",
            status: "applied",
          }),
        }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({
          exec: async () => ({
            ownerId: "user-1",
            operationId: "op-1",
            catalogId: "gutenberg:1",
            sha256: "different-sha",
            bookPublicId: "book-1",
            status: "applied",
          }),
        }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({
          exec: async () => null,
        }),
      } as never);

    const port = createMongoCatalogImportReceiptPort();

    // Exact concurrent replay (matching catalogId) resolves cleanly.
    await expect(
      port.recordReceipt("user-1", "op-1", "book-1", "abc123", "gutenberg:1"),
    ).resolves.toBeUndefined();

    // Exact concurrent replay (null vs undefined catalogId) resolves cleanly.
    await expect(
      port.recordReceipt("user-1", "op-1", "book-1", "abc123"),
    ).resolves.toBeUndefined();

    // Duplicate operationId with mismatched payload throws ConflictError instead of raw E11000.
    await expect(
      port.recordReceipt("user-1", "op-1", "book-1", "abc123", "gutenberg:1"),
    ).rejects.toBeInstanceOf(ConflictError);

    // Duplicate key when existing receipt lookup returns null throws ConflictError.
    await expect(
      port.recordReceipt("user-1", "op-1", "book-1", "abc123", "gutenberg:1"),
    ).rejects.toBeInstanceOf(ConflictError);

    // Non-duplicate error is rethrown unchanged.
    await expect(
      port.recordReceipt("user-1", "op-1", "book-1", "abc123", "gutenberg:1"),
    ).rejects.toBe(otherError);

    expect(createSpy).toHaveBeenCalledTimes(5);
    expect(findOneSpy).toHaveBeenCalledTimes(4);
  });

  it("R2-02: delegates reclaimStalePending on createMongoSyncReceiptAdapter", async () => {
    const now = new Date("2026-12-31T00:00:00.000Z");
    const staleBefore = new Date("2026-12-30T23:55:00.000Z");
    const expiresAt = new Date("2027-01-30T00:00:00.000Z");
    const persisted = {
      ownerId: "user-1",
      operationId: "op-stale",
      deviceId: "dev-1",
      entityType: "book" as const,
      entityPublicId: "book-1",
      operationType: "update" as const,
      status: "duplicate" as const,
      serverRevision: null,
      conflictId: null,
      reason: "IN_PROGRESS",
      appliedAt: now,
      expiresAt,
    };
    const receiptRepo = {
      findByOperationId: vi.fn(),
      create: vi.fn(),
      reserve: vi.fn(),
      finalize: vi.fn(),
      releasePending: vi.fn(),
      reclaimStalePending: vi.fn().mockResolvedValueOnce(persisted).mockResolvedValueOnce(null),
      findLastAppliedAt: vi.fn(),
    } as unknown as MongoSyncReceiptRepository;

    const adapter = createMongoSyncReceiptAdapter(receiptRepo);
    const pendingReceipt = {
      ownerId: "user-1",
      operationId: "op-stale",
      deviceId: "dev-1",
      sequence: 12,
      entityType: "book" as const,
      entityPublicId: "book-1",
      operationType: "update" as const,
      status: "duplicate" as const,
      errorCode: "IN_PROGRESS",
      completedAt: now,
      expiresAt,
    };

    const reclaimed = await adapter.reclaimStalePending(pendingReceipt, staleBefore);
    expect(receiptRepo.reclaimStalePending).toHaveBeenCalledWith(
      "user-1",
      "op-stale",
      staleBefore,
      now,
      expiresAt,
    );
    expect(reclaimed).toMatchObject({
      ownerId: "user-1",
      operationId: "op-stale",
      sequence: 12,
      status: "duplicate",
      errorCode: "IN_PROGRESS",
    });

    await expect(adapter.reclaimStalePending(pendingReceipt, staleBefore)).resolves.toBeNull();
  });

  it("R2-08: resolves tombstone purge handler only when mongodbUri is configured and delegates to repos", async () => {
    const olderThan = new Date("2026-10-01T00:00:00.000Z");
    const unconfiguredRuntime = createLazyRuntime({
      config: { nodeEnv: "test", mongodbUri: undefined },
    });
    await expect(unconfiguredRuntime.resolvePurgeTombstones()).resolves.toBeNull();

    const ensureDbConnected = vi.fn().mockResolvedValue(undefined);
    const bookCounts = {
      purgedBooks: 1,
      purgedPreferences: 1,
      purgedMemberships: 2,
      purgedProgress: 1,
      purgedAnnotations: 3,
      purgedVocabularyEntries: 0,
      purgedReadingSessions: 2,
      purgedReviews: 0,
    };
    const collectionCounts = {
      purgedCollections: 1,
      purgedMemberships: 1,
    };
    const purgeBooksSpy = vi
      .spyOn(MongoBookRepository.prototype, "purgeExpiredDeletedBooks")
      .mockResolvedValue(bookCounts);
    const purgeCollectionsSpy = vi
      .spyOn(MongoCollectionRepository.prototype, "purgeExpiredDeletedCollections")
      .mockResolvedValue(collectionCounts);

    const configuredRuntime = createLazyRuntime({
      config: { nodeEnv: "test", mongodbUri: "mongodb://localhost:27017/lector-test" },
      ensureDbConnected,
    });
    const handler = await configuredRuntime.resolvePurgeTombstones();
    expect(handler).not.toBeNull();
    expect(ensureDbConnected).toHaveBeenCalledWith("mongodb://localhost:27017/lector-test");

    const result = await handler?.({ olderThan, limit: 50 });
    expect(purgeBooksSpy).toHaveBeenCalledWith(olderThan, 50);
    expect(purgeCollectionsSpy).toHaveBeenCalledWith(olderThan, 50);
    expect(result).toEqual({ books: bookCounts, collections: collectionCounts });
  });
});
