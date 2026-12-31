import { randomUUID } from "node:crypto";
import { ConflictError, MAX_CURSOR_LENGTH, ValidationError } from "@lector/application";
import type { BookRecord, CollectionRecord } from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDatabase, disconnectDatabase } from "../connection.js";
import {
  MIGRATIONS,
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  migration0003AnnotationsVocabActivityIndexes,
  migration0004SyncIndexes,
  runMigrations,
} from "../migrations/index.js";
import {
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CollectionMembershipModel,
  CollectionModel,
  ReadingGoalModel,
  ReadingProgressModel,
  ReadingSessionModel,
  SYNC_CONFLICT_RESOLVED_TTL_MS,
  SYNC_RECEIPT_DEFAULT_TTL_MS,
  SyncConflictModel,
  SyncReceiptModel,
  VocabularyEntryModel,
  syncConflictSchema,
  syncReceiptSchema,
} from "../models/index.js";
import { MongoBookRepository } from "./book.repository.js";
import { MongoCollectionRepository } from "./collection.repository.js";
import { decodeCursor, toBookRecord, toCollectionRecord } from "./library-mappers.js";
import { decodeTimestampCursor } from "./phase3-mappers.js";
import { decodeSyncCursor, encodeSyncCursor, type SyncCursorWatermark } from "./sync-cursor.js";
import { MongoSyncConflictRepository, toSyncConflictRecord } from "./sync-conflict.repository.js";
import { compareCodeUnit, MongoSyncPullRepository } from "./sync-pull.repository.js";
import { MongoSyncReceiptRepository, toSyncReceiptRecord } from "./sync-receipt.repository.js";

describe("sync Mongoose schemas & indexes", () => {
  it("defines unique and TTL indexes for sync_receipts", () => {
    expect(syncReceiptSchema.indexes()).toContainEqual([
      { ownerId: 1, operationId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_sync_receipts_owner_operation_id" }),
    ]);
    expect(syncReceiptSchema.indexes()).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({ expireAfterSeconds: 0, name: "ttl_sync_receipts_expires_at" }),
    ]);
    expect(SYNC_RECEIPT_DEFAULT_TTL_MS).toBe(90 * 24 * 60 * 60 * 1000);
  });

  it("defines unique, query, and resolved-only TTL indexes for sync_conflicts", () => {
    expect(syncConflictSchema.indexes()).toContainEqual([
      { ownerId: 1, conflictId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_sync_conflicts_owner_conflict_id" }),
    ]);
    expect(syncConflictSchema.indexes()).toContainEqual([
      { ownerId: 1, status: 1, createdAt: -1 },
      expect.objectContaining({ name: "idx_sync_conflicts_owner_status_created" }),
    ]);
    expect(syncConflictSchema.indexes()).toContainEqual([
      { ownerId: 1, entityType: 1, entityPublicId: 1 },
      expect.objectContaining({ name: "idx_sync_conflicts_owner_entity" }),
    ]);
    expect(syncConflictSchema.indexes()).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({ expireAfterSeconds: 0, name: "ttl_sync_conflicts_expires_at" }),
    ]);
    expect(SYNC_CONFLICT_RESOLVED_TTL_MS).toBe(180 * 24 * 60 * 60 * 1000);
  });

  it("registers migration 0004 in MIGRATIONS after 0001, 0002, and 0003", () => {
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

describe("sync cursor watermark codec", () => {
  it("round-trips v:1 watermarks deterministically", () => {
    const watermarks: SyncCursorWatermark["watermarks"] = {
      book: { ts: "2026-12-27T10:00:00.000Z", id: "book-1" },
      annotation: { ts: "2026-12-27T11:30:00.500Z", id: "ann-2" },
    };

    const encoded = encodeSyncCursor(watermarks);
    const decoded = decodeSyncCursor(encoded);

    expect(decoded).toEqual({ v: 1, watermarks });
  });

  it("accepts empty watermarks object with v:1", () => {
    const encoded = encodeSyncCursor({});
    expect(decodeSyncCursor(encoded)).toEqual({ v: 1, watermarks: {} });
  });

  it("rejects malformed, wrong-version, unknown-entity, or invalid-timestamp cursors", () => {
    expect(() => decodeSyncCursor("!!!not-base64!!!")).toThrow(ValidationError);

    const wrongVersion = Buffer.from(JSON.stringify({ v: 2, watermarks: {} }), "utf8").toString(
      "base64url",
    );
    expect(() => decodeSyncCursor(wrongVersion)).toThrow(ValidationError);

    const unknownEntity = Buffer.from(
      JSON.stringify({
        v: 1,
        watermarks: { bogus: { ts: "2026-12-27T10:00:00.000Z", id: "x" } },
      }),
      "utf8",
    ).toString("base64url");
    expect(() => decodeSyncCursor(unknownEntity)).toThrow(ValidationError);

    const badTs = Buffer.from(
      JSON.stringify({ v: 1, watermarks: { book: { ts: "not-a-date", id: "b1" } } }),
      "utf8",
    ).toString("base64url");
    expect(() => decodeSyncCursor(badTs)).toThrow(ValidationError);

    const emptyId = Buffer.from(
      JSON.stringify({
        v: 1,
        watermarks: { book: { ts: "2026-12-27T10:00:00.000Z", id: "" } },
      }),
      "utf8",
    ).toString("base64url");
    expect(() => decodeSyncCursor(emptyId)).toThrow(ValidationError);
  });

  it("rejects oversized cursors exceeding MAX_CURSOR_LENGTH across all persistence decoders (C2C-13)", () => {
    const oversized = "a".repeat(MAX_CURSOR_LENGTH + 1);
    expect(() => decodeSyncCursor(oversized)).toThrow(ValidationError);
    expect(() => decodeCursor(oversized)).toThrow(ValidationError);
    expect(() => decodeTimestampCursor(oversized)).toThrow(ValidationError);
    expect(() => decodeCursor("   ")).toThrow(ValidationError);
    expect(() => decodeTimestampCursor("   ")).toThrow(ValidationError);
  });
});

describe("C2C-01 MongoSyncConflictRepository.resolve status guard", () => {
  it("filters status: open atomically and returns null when conflict is already resolved", async () => {
    const repo = new MongoSyncConflictRepository();
    const resolvedAt = new Date("2026-12-27T11:00:00.000Z");
    const spy = vi.spyOn(SyncConflictModel, "findOneAndUpdate").mockReturnValueOnce({
      lean: () => ({
        exec: async () => null,
      }),
    } as never);

    const result = await repo.resolve("owner-1", "conf-1", {
      resolution: "keep_server",
      resolvedAt,
    });
    expect(result).toBeNull();
    expect(spy).toHaveBeenCalledWith(
      { ownerId: "owner-1", conflictId: "conf-1", status: "open" },
      {
        $set: {
          status: "resolved",
          resolution: "keep_server",
          resolvedAt,
          expiresAt: new Date(resolvedAt.getTime() + SYNC_CONFLICT_RESOLVED_TTL_MS),
        },
      },
      { returnDocument: "after", runValidators: true },
    );

    vi.restoreAllMocks();
  });
});

describe("sync mappers", () => {
  it("maps sync receipt doc with cloned dates", () => {
    const appliedAt = new Date("2026-12-27T10:00:00.000Z");
    const expiresAt = new Date(appliedAt.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS);
    const record = toSyncReceiptRecord({
      ownerId: "owner-1",
      operationId: "op-1",
      deviceId: "dev-1",
      entityType: "annotation",
      entityPublicId: "ann-1",
      operationType: "create",
      status: "applied",
      serverRevision: 1,
      appliedAt,
      expiresAt,
      schemaVersion: 1,
    });
    expect(record.appliedAt).toEqual(appliedAt);
    expect(record.appliedAt).not.toBe(appliedAt);
    expect(record.expiresAt).toEqual(expiresAt);
    expect(record.serverRevision).toBe(1);
    expect(record.pending).toBeUndefined();

    const pendingRecord = toSyncReceiptRecord({
      ownerId: "owner-1",
      operationId: "op-2",
      deviceId: "dev-1",
      entityType: "annotation",
      entityPublicId: "ann-2",
      operationType: "create",
      status: "duplicate",
      reason: "IN_PROGRESS",
      pending: true,
      appliedAt,
      expiresAt,
      schemaVersion: 1,
    });
    expect(pendingRecord.pending).toBe(true);
    expect(pendingRecord.reason).toBe("IN_PROGRESS");
  });

  it("maps open sync conflict without expiresAt", () => {
    const createdAt = new Date("2026-12-27T10:00:00.000Z");
    const record = toSyncConflictRecord({
      conflictId: "conf-1",
      ownerId: "owner-1",
      entityType: "annotation",
      entityPublicId: "ann-1",
      status: "open",
      serverSnapshot: { note: "server" },
      clientPayload: { note: "client" },
      serverRevision: 2,
      baseRevision: 1,
      deviceId: "dev-1",
      createdAt,
      resolvedAt: null,
      resolution: null,
      expiresAt: null,
      schemaVersion: 1,
    });
    expect(record.status).toBe("open");
    expect(record.expiresAt).toBeNull();
    expect(record.serverSnapshot).toEqual({ note: "server" });
    expect(record.clientPayload).toEqual({ note: "client" });
  });

  it("maps deletedAt and revision on BookRecord and CollectionRecord", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const book = toBookRecord({
      publicId: "book-1",
      ownerId: "owner-1",
      title: "Tombstoned",
      authors: [],
      format: "epub",
      sources: [],
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
      revision: 3,
      schemaVersion: 1,
    });
    expect(book.deletedAt).toEqual(now);
    expect(book.revision).toBe(3);

    const collection = toCollectionRecord({
      publicId: "col-1",
      ownerId: "owner-1",
      name: "Old Shelf",
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
      revision: 2,
      schemaVersion: 1,
    });
    expect(collection.deletedAt).toEqual(now);
    expect(collection.revision).toBe(2);
  });
});

describe("F-06 sync receipt reserve/finalize/releasePending", () => {
  it("supports F-06 reserve, finalize, releasePending, and excludes pending from findLastAppliedAt", async () => {
    const repo = new MongoSyncReceiptRepository();
    const now = new Date("2026-12-27T10:00:00.000Z");

    const createSpy = vi.spyOn(SyncReceiptModel, "create").mockResolvedValueOnce({
      toObject: () => ({
        ownerId: "u1",
        operationId: "op1",
        deviceId: "d1",
        entityType: "annotation",
        entityPublicId: "a1",
        operationType: "create",
        status: "duplicate",
        serverRevision: null,
        conflictId: null,
        reason: "IN_PROGRESS",
        pending: true,
        appliedAt: now,
        expiresAt: new Date(now.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS),
        schemaVersion: 1,
      }),
    } as never);

    const reserved = await repo.reserve({
      ownerId: "u1",
      operationId: "op1",
      deviceId: "d1",
      entityType: "annotation",
      entityPublicId: "a1",
      operationType: "create",
      appliedAt: now,
    });
    expect(reserved.pending).toBe(true);
    expect(reserved.reason).toBe("IN_PROGRESS");
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "u1", operationId: "op1", pending: true }),
    );

    const updateSpy = vi.spyOn(SyncReceiptModel, "findOneAndUpdate").mockReturnValueOnce({
      lean: () => ({
        exec: async () => ({
          ownerId: "u1",
          operationId: "op1",
          deviceId: "d1",
          entityType: "annotation",
          entityPublicId: "a1",
          operationType: "create",
          status: "applied",
          serverRevision: 1,
          conflictId: null,
          reason: null,
          pending: false,
          appliedAt: now,
          expiresAt: new Date(now.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS),
          schemaVersion: 1,
        }),
      }),
    } as never);

    const finalized = await repo.finalize({
      ownerId: "u1",
      operationId: "op1",
      status: "applied",
      serverRevision: 1,
      appliedAt: now,
    });
    expect(finalized?.status).toBe("applied");
    expect(finalized?.pending).toBe(false);
    expect(updateSpy).toHaveBeenCalledWith(
      { ownerId: "u1", operationId: "op1", pending: true },
      expect.objectContaining({
        $set: expect.objectContaining({ status: "applied", pending: false, serverRevision: 1 }),
      }),
      { returnDocument: "after" },
    );

    const deleteSpy = vi.spyOn(SyncReceiptModel, "deleteOne").mockReturnValueOnce({
      exec: async () => ({ deletedCount: 1 }),
    } as never);
    expect(await repo.releasePending("u1", "op1")).toBe(true);
    expect(deleteSpy).toHaveBeenCalledWith({ ownerId: "u1", operationId: "op1", pending: true });

    const findOneSpy = vi.spyOn(SyncReceiptModel, "findOne").mockReturnValueOnce({
      sort: () => ({
        lean: () => ({
          exec: async () => ({ appliedAt: now }),
        }),
      }),
    } as never);
    expect(await repo.findLastAppliedAt("u1")).toEqual(now);
    expect(findOneSpy).toHaveBeenCalledWith(
      { ownerId: "u1", status: "applied", pending: { $ne: true } },
      { appliedAt: 1 },
    );

    vi.restoreAllMocks();
  });

  it("reclaims stale pending sync receipt atomically and returns null for fresh/missing pending receipt", async () => {
    const repo = new MongoSyncReceiptRepository();
    const staleBefore = new Date("2026-12-27T09:55:00.000Z");
    const appliedAt = new Date("2026-12-27T10:00:00.000Z");
    const expiresAt = new Date(appliedAt.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS);

    const updateSpy = vi
      .spyOn(SyncReceiptModel, "findOneAndUpdate")
      .mockReturnValueOnce({
        lean: () => ({
          exec: async () => ({
            ownerId: "u1",
            operationId: "op-stale",
            deviceId: "d1",
            entityType: "annotation",
            entityPublicId: "a1",
            operationType: "create",
            status: "duplicate",
            serverRevision: null,
            conflictId: null,
            reason: "IN_PROGRESS",
            pending: true,
            appliedAt,
            expiresAt,
            schemaVersion: 1,
          }),
        }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({
          exec: async () => null,
        }),
      } as never);

    const reclaimed = await repo.reclaimStalePending(
      "u1",
      "op-stale",
      staleBefore,
      appliedAt,
      expiresAt,
    );
    expect(reclaimed).toMatchObject({
      ownerId: "u1",
      operationId: "op-stale",
      pending: true,
      status: "duplicate",
      reason: "IN_PROGRESS",
      appliedAt,
      expiresAt,
    });
    expect(updateSpy).toHaveBeenNthCalledWith(
      1,
      {
        ownerId: "u1",
        operationId: "op-stale",
        pending: true,
        appliedAt: { $lte: staleBefore },
      },
      {
        $set: {
          status: "duplicate",
          reason: "IN_PROGRESS",
          pending: true,
          appliedAt,
          expiresAt,
        },
      },
      { returnDocument: "after" },
    );

    const freshOrMissing = await repo.reclaimStalePending(
      "u1",
      "op-fresh",
      staleBefore,
      appliedAt,
      expiresAt,
    );
    expect(freshOrMissing).toBeNull();
    expect(updateSpy).toHaveBeenNthCalledWith(
      2,
      {
        ownerId: "u1",
        operationId: "op-fresh",
        pending: true,
        appliedAt: { $lte: staleBefore },
      },
      {
        $set: {
          status: "duplicate",
          reason: "IN_PROGRESS",
          pending: true,
          appliedAt,
          expiresAt,
        },
      },
      { returnDocument: "after" },
    );

    vi.restoreAllMocks();
  });

  it("defines pending boolean field on syncReceiptSchema", () => {
    const pendingPath = syncReceiptSchema.path("pending");
    expect(pendingPath).toBeDefined();
    expect(pendingPath.options.default).toBe(false);
  });
});

describe("F-11 sync pull code-unit ordering & bounded membership queries", () => {
  it("compares mixed-case and punctuation IDs using code-unit order matching >", () => {
    const ids = ["a-2:z", "a:y", "B-1", "a-1:x", "0-item", "_item"];
    const sorted = [...ids].sort(compareCodeUnit);
    expect(sorted).toEqual(["0-item", "B-1", "_item", "a-1:x", "a-2:z", "a:y"]);
    for (let i = 1; i < sorted.length; i += 1) {
      expect((sorted[i] ?? "") > (sorted[i - 1] ?? "")).toBe(true);
    }
  });

  it("bounds same-timestamp collection_membership query with $limit and $expr tie-breaker and sorts by code unit", async () => {
    const ts = new Date("2026-12-27T10:00:00.000Z");
    const emptyFind = () => ({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: async () => [],
          }),
        }),
      }),
    });

    vi.spyOn(BookModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(BookPreferencesModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(CollectionModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(ReadingProgressModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(ReadingGoalModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(ReadingSessionModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(VocabularyEntryModel, "find").mockReturnValue(emptyFind() as never);
    vi.spyOn(AnnotationModel, "find").mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: async () => [
              { publicId: "a-1", updatedAt: ts, revision: 1 },
              { publicId: "B-1", updatedAt: ts, revision: 1 },
            ],
          }),
        }),
      }),
    } as never);

    const membershipDocs = [
      { ownerId: "u1", collectionId: "a", bookId: "y", addedAt: ts },
      { ownerId: "u1", collectionId: "a-2", bookId: "z", addedAt: ts },
      { ownerId: "u1", collectionId: "a-1", bookId: "x", addedAt: ts },
    ];
    const aggSpy = vi
      .spyOn(CollectionMembershipModel, "aggregate")
      .mockReturnValueOnce({ exec: async () => membershipDocs } as never)
      .mockReturnValueOnce({ exec: async () => [] } as never);

    const repo = new MongoSyncPullRepository();
    const cursor = encodeSyncCursor({
      collection_membership: { ts: ts.toISOString(), id: "a-0:start" },
    });
    const res = await repo.pull("u1", { cursor, limit: 2 });

    expect(aggSpy).toHaveBeenCalledTimes(2);
    const sameTsPipeline = aggSpy.mock.calls[0]?.[0] as unknown as Array<Record<string, unknown>>;
    expect(sameTsPipeline).toContainEqual({ $limit: 3 });
    expect(sameTsPipeline[0]).toMatchObject({
      $match: {
        ownerId: "u1",
        addedAt: ts,
        $expr: {
          $gt: [{ $concat: ["$collectionId", ":", "$bookId"] }, "a-0:start"],
        },
      },
    });
    const strictlyAfterPipeline = aggSpy.mock.calls[1]?.[0] as unknown as Array<
      Record<string, unknown>
    >;
    expect(strictlyAfterPipeline).toContainEqual({ $limit: 3 });

    // Code-unit order puts "B-1" before "a-1" before "a-2:z" before "a:y"
    expect(res.items.map((i) => `${i.entityType}:${i.entityPublicId}`)).toEqual([
      "annotation:B-1",
      "annotation:a-1",
    ]);
    expect(res.hasMore).toBe(true);

    vi.restoreAllMocks();
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("sync persistence integration (MongoDB)", () => {
  const receipts = new MongoSyncReceiptRepository();
  const conflicts = new MongoSyncConflictRepository();
  const books = new MongoBookRepository();
  const collections = new MongoCollectionRepository();
  const pullRepo = new MongoSyncPullRepository();

  function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      title: "Sample Book",
      authors: ["Author"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: now }],
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      revision: 1,
      schemaVersion: 1,
      ...overrides,
    };
  }

  function makeCollection(overrides: Partial<CollectionRecord> = {}): CollectionRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      name: "Sample Shelf",
      createdAt: now,
      updatedAt: now,
      revision: 1,
      schemaVersion: 1,
      ...overrides,
    };
  }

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

  it("runs 0001-0004 idempotently on empty & seeded DBs and verify fails if index missing", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }

    const first = await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
        migration0004SyncIndexes,
      ],
      operatorRef: "sync-empty",
    });
    expect(first.applied).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
      "0004_sync_indexes",
    ]);

    const now = new Date("2026-12-27T10:00:00.000Z");
    await db.collection("sync_receipts").insertOne({
      ownerId: randomUUID(),
      operationId: randomUUID(),
      deviceId: "dev-1",
      entityType: "book",
      entityPublicId: randomUUID(),
      operationType: "create",
      status: "applied",
      appliedAt: now,
      expiresAt: new Date(now.getTime() + SYNC_RECEIPT_DEFAULT_TTL_MS),
      schemaVersion: 1,
    });
    await db.collection("sync_conflicts").insertOne({
      conflictId: randomUUID(),
      ownerId: randomUUID(),
      entityType: "annotation",
      entityPublicId: randomUUID(),
      status: "open",
      serverSnapshot: {},
      clientPayload: {},
      serverRevision: 1,
      createdAt: now,
      resolvedAt: null,
      resolution: null,
      expiresAt: null,
      schemaVersion: 1,
    });

    const second = await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
        migration0004SyncIndexes,
      ],
      operatorRef: "sync-seeded",
    });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
      "0004_sync_indexes",
    ]);

    await db.collection("sync_receipts").dropIndex("ttl_sync_receipts_expires_at");
    await expect(migration0004SyncIndexes.verify(db)).rejects.toThrow(
      /ttl_sync_receipts_expires_at/,
    );
    await migration0004SyncIndexes.up(db);
    await expect(migration0004SyncIndexes.verify(db)).resolves.toBeUndefined();
  });

  it("translates duplicate (ownerId, operationId) E11000 into ConflictError", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0004SyncIndexes.up(db);
    const ownerId = randomUUID();
    const operationId = randomUUID();
    const now = new Date("2026-12-27T10:00:00.000Z");

    await receipts.create({
      ownerId,
      operationId,
      deviceId: "dev-1",
      entityType: "annotation",
      entityPublicId: randomUUID(),
      operationType: "create",
      status: "applied",
      serverRevision: 1,
      appliedAt: now,
    });

    await expect(
      receipts.create({
        ownerId,
        operationId,
        deviceId: "dev-1",
        entityType: "annotation",
        entityPublicId: randomUUID(),
        operationType: "create",
        status: "applied",
        serverRevision: 1,
        appliedAt: now,
      }),
    ).rejects.toThrow(ConflictError);
  });

  it("keeps open conflicts without expiresAt and sets expiresAt when resolved", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0004SyncIndexes.up(db);
    const ownerId = randomUUID();
    const conflictId = randomUUID();
    const createdAt = new Date("2026-12-27T10:00:00.000Z");

    const open = await conflicts.create({
      conflictId,
      ownerId,
      entityType: "annotation",
      entityPublicId: randomUUID(),
      serverSnapshot: { note: "server" },
      clientPayload: { note: "device" },
      serverRevision: 2,
      baseRevision: 1,
      deviceId: "dev-1",
      createdAt,
    });
    expect(open.status).toBe("open");
    expect(open.expiresAt ?? null).toBeNull();
    expect(await conflicts.countOpen(ownerId)).toBe(1);

    const resolvedAt = new Date("2026-12-27T11:00:00.000Z");
    const resolved = await conflicts.resolve(ownerId, conflictId, {
      resolution: "keep_server",
      resolvedAt,
    });
    expect(resolved?.status).toBe("resolved");
    expect(resolved?.expiresAt).toEqual(
      new Date(resolvedAt.getTime() + SYNC_CONFLICT_RESOLVED_TTL_MS),
    );
    expect(await conflicts.countOpen(ownerId)).toBe(0);
  });

  it("hides tombstoned books/collections from library reads while returning them in sync pull", async () => {
    await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
        migration0004SyncIndexes,
      ],
      operatorRef: "sync-tombstone",
    });

    const ownerId = randomUUID();
    const liveBook = makeBook({ ownerId, updatedAt: new Date("2026-12-27T10:00:00.000Z") });
    const deletedBook = makeBook({ ownerId, updatedAt: new Date("2026-12-27T10:01:00.000Z") });
    const liveCol = makeCollection({ ownerId, updatedAt: new Date("2026-12-27T10:02:00.000Z") });
    const deletedCol = makeCollection({ ownerId, updatedAt: new Date("2026-12-27T10:03:00.000Z") });

    await books.create(liveBook);
    await books.create(deletedBook);
    await collections.create(liveCol);
    await collections.create(deletedCol);

    const tombstoneAt = new Date("2026-12-27T10:05:00.000Z");
    await BookModel.updateOne(
      { ownerId, publicId: deletedBook.publicId },
      { $set: { deletedAt: tombstoneAt, updatedAt: tombstoneAt, revision: 2 } },
    ).exec();
    await CollectionModel.updateOne(
      { ownerId, publicId: deletedCol.publicId },
      { $set: { deletedAt: tombstoneAt, updatedAt: tombstoneAt, revision: 2 } },
    ).exec();

    const bookPage = await books.listByOwner(ownerId);
    expect(bookPage.items.map((b) => b.publicId)).toEqual([liveBook.publicId]);
    expect(await books.findByPublicId(ownerId, deletedBook.publicId)).toBeNull();

    const colPage = await collections.listByOwner(ownerId);
    expect(colPage.items.map((c) => c.publicId)).toEqual([liveCol.publicId]);
    expect(await collections.findByPublicId(ownerId, deletedCol.publicId)).toBeNull();

    const firstPull = await pullRepo.pull(ownerId, { limit: 2 });
    expect(firstPull.items).toHaveLength(2);
    expect(firstPull.hasMore).toBe(true);
    expect(firstPull.nextCursor).not.toBeNull();

    const secondPull = await pullRepo.pull(ownerId, {
      cursor: firstPull.nextCursor ?? undefined,
      limit: 10,
    });
    expect(secondPull.hasMore).toBe(false);

    const allPulled = [...firstPull.items, ...secondPull.items];
    expect(allPulled.map((i) => i.entityPublicId)).toContain(deletedBook.publicId);
    expect(allPulled.map((i) => i.entityPublicId)).toContain(deletedCol.publicId);

    const deletedBookItem = allPulled.find((i) => i.entityPublicId === deletedBook.publicId);
    expect(deletedBookItem?.operationType).toBe("delete");
    expect(deletedBookItem?.deletedAt).toEqual(tombstoneAt);
    expect(deletedBookItem?.data).toBeNull();
  });
});
