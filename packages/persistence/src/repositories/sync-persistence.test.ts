import { randomUUID } from "node:crypto";
import { ConflictError, ValidationError } from "@lector/application";
import type { BookRecord, CollectionRecord } from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  BookModel,
  CollectionModel,
  SYNC_CONFLICT_RESOLVED_TTL_MS,
  SYNC_RECEIPT_DEFAULT_TTL_MS,
  syncConflictSchema,
  syncReceiptSchema,
} from "../models/index.js";
import { MongoBookRepository } from "./book.repository.js";
import { MongoCollectionRepository } from "./collection.repository.js";
import { toBookRecord, toCollectionRecord } from "./library-mappers.js";
import { decodeSyncCursor, encodeSyncCursor, type SyncCursorWatermark } from "./sync-cursor.js";
import { MongoSyncConflictRepository, toSyncConflictRecord } from "./sync-conflict.repository.js";
import { MongoSyncPullRepository } from "./sync-pull.repository.js";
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
    expect(SYNC_CONFLICT_RESOLVED_TTL_MS).toBe(90 * 24 * 60 * 60 * 1000);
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
