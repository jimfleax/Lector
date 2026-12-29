import { randomUUID } from "node:crypto";
import { ConflictError, ValidationError } from "@lector/application";
import type {
  BookPreferencesRecord,
  BookRecord,
  CollectionRecord,
  ReadingProgressRecord,
} from "@lector/domain";
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDatabase, disconnectDatabase } from "./connection.js";
import {
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  runMigrations,
} from "./migrations/index.js";
import {
  BookModel,
  bookPreferencesSchema,
  bookSchema,
  collectionMembershipSchema,
  collectionSchema,
  readingProgressSchema,
} from "./models/index.js";
import {
  decodeCursor,
  encodeCursor,
  MongoBookPreferencesRepository,
  MongoBookRepository,
  MongoCollectionMembershipRepository,
  MongoCollectionRepository,
  MongoReadingProgressRepository,
  toBookPreferencesRecord,
  toBookRecord,
  toCollectionMembershipRecord,
  toCollectionRecord,
  toReadingProgressRecord,
} from "./repositories/index.js";

describe("library Mongoose schemas & indexes", () => {
  it("defines required indexes for books, preferences, collections, memberships, and progress", () => {
    expect(bookSchema.indexes()).toContainEqual([
      { ownerId: 1, updatedAt: -1 },
      expect.objectContaining({ name: "idx_books_owner_updated" }),
    ]);
    expect(bookSchema.indexes()).toContainEqual([
      { ownerId: 1, publicId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_books_owner_public_id" }),
    ]);

    expect(bookPreferencesSchema.indexes()).toContainEqual([
      { ownerId: 1, bookId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_book_prefs_owner_book" }),
    ]);

    expect(collectionSchema.indexes()).toContainEqual([
      { ownerId: 1, updatedAt: -1 },
      expect.objectContaining({ name: "idx_collections_owner_updated" }),
    ]);
    expect(collectionSchema.indexes()).toContainEqual([
      { ownerId: 1, publicId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_collections_owner_public_id" }),
    ]);

    expect(collectionMembershipSchema.indexes()).toContainEqual([
      { ownerId: 1, collectionId: 1, bookId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_memberships_owner_collection_book" }),
    ]);
    expect(collectionMembershipSchema.indexes()).toContainEqual([
      { ownerId: 1, bookId: 1 },
      expect.objectContaining({ name: "idx_memberships_owner_book" }),
    ]);

    expect(readingProgressSchema.indexes()).toContainEqual([
      { ownerId: 1, bookId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_progress_owner_book" }),
    ]);
    expect(readingProgressSchema.indexes()).toContainEqual([
      { ownerId: 1, lastReadAt: -1 },
      expect.objectContaining({ name: "idx_progress_owner_last_read" }),
    ]);
  });
});

describe("cursor codec", () => {
  it("round-trips updatedAt and publicId deterministically", () => {
    const updatedAt = new Date("2026-12-27T10:15:30.456Z");
    const publicId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const encoded = encodeCursor(updatedAt, publicId);

    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = decodeCursor(encoded);
    expect(decoded.updatedAt.getTime()).toBe(updatedAt.getTime());
    expect(decoded.publicId).toBe(publicId);
  });

  it("throws ValidationError on malformed cursors", () => {
    expect(() => decodeCursor("not-valid-base64!!!")).toThrow(ValidationError);
    expect(() => decodeCursor(Buffer.from("{}").toString("base64url"))).toThrow(ValidationError);
    expect(() =>
      decodeCursor(
        Buffer.from(JSON.stringify({ updatedAt: "invalid-date", publicId: "abc" })).toString(
          "base64url",
        ),
      ),
    ).toThrow(ValidationError);
  });
});

describe("library doc-to-domain mappers", () => {
  const now = new Date("2026-12-27T10:00:00.000Z");

  it("maps BookDoc without leaking _id or __v and clones dates/arrays", () => {
    const doc = {
      _id: new Types.ObjectId(),
      __v: 0,
      publicId: "book-1",
      ownerId: "user-1",
      title: "Dune",
      authors: ["Frank Herbert"],
      format: "epub" as const,
      sources: [{ kind: "web_upload" as const, importedAt: now }],
      status: "reading" as const,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };

    const mapped = toBookRecord(doc);
    expect(mapped).not.toHaveProperty("_id");
    expect(mapped).not.toHaveProperty("__v");
    expect(mapped.title).toBe("Dune");
    expect(mapped.authors).toEqual(["Frank Herbert"]);
    expect(mapped.authors).not.toBe(doc.authors);
    expect(mapped.createdAt).not.toBe(now);
    expect(mapped.sources[0]?.importedAt).not.toBe(now);
    expect("description" in mapped).toBe(false);
    expect("cover" in mapped).toBe(false);
  });

  it("maps BookPreferencesDoc without leaking _id or __v", () => {
    const mapped = toBookPreferencesRecord({
      _id: new Types.ObjectId(),
      ownerId: "user-1",
      bookId: "book-1",
      format: "epub",
      epubLayout: "paginated",
      fontSize: 16,
      theme: "dark",
      updatedAt: now,
    });

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.epubLayout).toBe("paginated");
    expect(mapped.fontSize).toBe(16);
    expect("pdfZoom" in mapped).toBe(false);
  });

  it("maps CollectionDoc and CollectionMembershipDoc without leaking _id or __v", () => {
    const collection = toCollectionRecord({
      _id: new Types.ObjectId(),
      publicId: "col-1",
      ownerId: "user-1",
      name: "Favorites",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    });
    expect(collection).not.toHaveProperty("_id");
    expect("description" in collection).toBe(false);

    const membership = toCollectionMembershipRecord({
      _id: new Types.ObjectId(),
      ownerId: "user-1",
      collectionId: "col-1",
      bookId: "book-1",
      order: 2,
      addedAt: now,
    });
    expect(membership).not.toHaveProperty("_id");
    expect(membership.order).toBe(2);
  });

  it("maps ReadingProgressDoc without leaking _id or __v", () => {
    const location = { cfi: "epubcfi(/6/4!/4/2/1:0)" };
    const mapped = toReadingProgressRecord({
      _id: new Types.ObjectId(),
      ownerId: "user-1",
      bookId: "book-1",
      format: "epub",
      progress: 0.42,
      location,
      lastReadAt: now,
      revision: 3,
      updatedAt: now,
      schemaVersion: 1,
    });
    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.progress).toBe(0.42);
    expect(mapped.location).toEqual(location);
    expect(mapped.location).not.toBe(location);
    expect("sourceDeviceId" in mapped).toBe(false);
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("library persistence integration (real MongoDB)", () => {
  const books = new MongoBookRepository();
  const prefs = new MongoBookPreferencesRepository();
  const collections = new MongoCollectionRepository();
  const memberships = new MongoCollectionMembershipRepository();
  const progress = new MongoReadingProgressRepository();

  function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      title: "Sample Book",
      authors: ["Author A"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: now }],
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
      ...overrides,
    };
  }

  function makeCollection(overrides: Partial<CollectionRecord> = {}): CollectionRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      name: "Reading List",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
      ...overrides,
    };
  }

  beforeAll(async () => {
    await connectDatabase(mongoUri as string);
    await runMigrations({
      migrations: [migration0001IdentityIndexes, migration0002LibraryIndexes],
      operatorRef: "library-integration-setup",
    });
  });

  beforeEach(async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable in test setup");
    }
    for (const name of [
      "books",
      "book_preferences",
      "collections",
      "collection_memberships",
      "reading_progress",
      "migration_history",
      "migration_locks",
    ]) {
      await db.collection(name).deleteMany({});
    }
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("runs 0001 and 0002 idempotently on empty and seeded DBs and verify fails if index dropped", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }

    const first = await runMigrations({
      migrations: [migration0001IdentityIndexes, migration0002LibraryIndexes],
      operatorRef: "test-empty",
    });
    expect(first.applied).toEqual(["0001_identity_indexes", "0002_library_indexes"]);

    await db.collection("books").insertOne(makeBook());
    const second = await runMigrations({
      migrations: [migration0001IdentityIndexes, migration0002LibraryIndexes],
      operatorRef: "test-seeded",
    });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(["0001_identity_indexes", "0002_library_indexes"]);

    await db.collection("books").dropIndex("uniq_books_owner_public_id");
    await expect(migration0002LibraryIndexes.verify(db)).rejects.toThrow(
      /uniq_books_owner_public_id/,
    );
    await migration0002LibraryIndexes.up(db);
    await expect(migration0002LibraryIndexes.verify(db)).resolves.toBeUndefined();
  });

  it("enforces cross-owner read, update, and delete isolation", async () => {
    const ownerA = randomUUID();
    const ownerB = randomUUID();
    const bookB = await books.create(makeBook({ ownerId: ownerB, title: "Bob's Book" }));
    const colB = await collections.create(makeCollection({ ownerId: ownerB, name: "Bob's Shelf" }));

    expect(await books.findByPublicId(ownerA, bookB.publicId)).toBeNull();
    expect(
      await books.update(ownerA, bookB.publicId, { title: "Hijacked", updatedAt: new Date() }),
    ).toBeNull();
    expect(await books.delete(ownerA, bookB.publicId)).toBe(false);

    expect(await collections.findByPublicId(ownerA, colB.publicId)).toBeNull();
    expect(
      await collections.update(ownerA, colB.publicId, { name: "Hijacked", updatedAt: new Date() }),
    ).toBeNull();
    expect(await collections.delete(ownerA, colB.publicId)).toBe(false);

    expect((await books.findByPublicId(ownerB, bookB.publicId))?.title).toBe("Bob's Book");
  });

  it("paginates deterministically with updatedAt ties via publicId desc tie-breaker", async () => {
    const ownerId = randomUUID();
    const tiedTime = new Date("2026-12-27T12:00:00.000Z");

    await books.create(makeBook({ ownerId, publicId: "b-1", updatedAt: tiedTime }));
    await books.create(makeBook({ ownerId, publicId: "b-2", updatedAt: tiedTime }));
    await books.create(makeBook({ ownerId, publicId: "b-3", updatedAt: tiedTime }));
    await books.create(makeBook({ ownerId, publicId: "b-4", updatedAt: tiedTime }));

    const page1 = await books.listByOwner(ownerId, { limit: 2 });
    expect(page1.items.map((b) => b.publicId)).toEqual(["b-4", "b-3"]);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await books.listByOwner(ownerId, {
      limit: 2,
      cursor: page1.nextCursor ?? undefined,
    });
    expect(page2.items.map((b) => b.publicId)).toEqual(["b-2", "b-1"]);
    expect(page2.nextCursor).toBeNull();
  });

  it("maps duplicate key 11000 to ConflictError for books and collections", async () => {
    const ownerId = randomUUID();
    const book = makeBook({ ownerId, publicId: "dup-book" });
    await books.create(book);
    await expect(books.create(book)).rejects.toBeInstanceOf(ConflictError);

    const col = makeCollection({ ownerId, publicId: "dup-col" });
    await collections.create(col);
    await expect(collections.create(col)).rejects.toBeInstanceOf(ConflictError);
  });

  it("enforces unique contentFingerprint per owner via partial index and allows re-import after soft delete", async () => {
    const ownerA = randomUUID();
    const ownerB = randomUUID();
    const hash = "f0".repeat(32);

    const first = await books.create(
      makeBook({ ownerId: ownerA, publicId: "fp-1", contentFingerprint: hash.toUpperCase() }),
    );
    expect(first.contentFingerprint).toBe(hash);
    expect((await books.findByContentFingerprint(ownerA, hash.toUpperCase()))?.publicId).toBe(
      "fp-1",
    );

    // Duplicate hash for same owner with different publicId must be rejected atomically.
    await expect(
      books.create(makeBook({ ownerId: ownerA, publicId: "fp-2", contentFingerprint: hash })),
    ).rejects.toBeInstanceOf(ConflictError);

    // Same hash for a different owner is allowed.
    await expect(
      books.create(makeBook({ ownerId: ownerB, publicId: "fp-b", contentFingerprint: hash })),
    ).resolves.toMatchObject({ ownerId: ownerB, contentFingerprint: hash });

    // Multiple books without contentFingerprint are allowed (partial index).
    await expect(
      books.create(makeBook({ ownerId: ownerA, publicId: "no-fp-1" })),
    ).resolves.toBeDefined();
    await expect(
      books.create(makeBook({ ownerId: ownerA, publicId: "no-fp-2" })),
    ).resolves.toBeDefined();

    // Soft-deleted book does not block re-importing the same content hash.
    await BookModel.updateOne(
      { ownerId: ownerA, publicId: "fp-1" },
      { $set: { deletedAt: new Date("2026-12-28T00:00:00.000Z") } },
    ).exec();
    expect(await books.findByContentFingerprint(ownerA, hash)).toBeNull();
    await expect(
      books.create(makeBook({ ownerId: ownerA, publicId: "fp-3", contentFingerprint: hash })),
    ).resolves.toMatchObject({ publicId: "fp-3", contentFingerprint: hash });
  });

  it("cascades deleteBook to preferences, memberships, and progress", async () => {
    const ownerId = randomUUID();
    const now = new Date("2026-12-27T12:00:00.000Z");
    const book = await books.create(makeBook({ ownerId }));
    const col = await collections.create(makeCollection({ ownerId }));

    await prefs.upsert(ownerId, book.publicId, {
      format: "epub",
      epubLayout: "scroll",
      updatedAt: now,
    } satisfies Omit<BookPreferencesRecord, "ownerId" | "bookId">);
    await memberships.add({
      ownerId,
      collectionId: col.publicId,
      bookId: book.publicId,
      addedAt: now,
    });
    await progress.upsert({
      ownerId,
      bookId: book.publicId,
      format: "epub",
      progress: 0.5,
      lastReadAt: now,
      revision: 1,
      updatedAt: now,
      schemaVersion: 1,
    });

    expect(await books.delete(ownerId, book.publicId)).toBe(true);
    expect(await prefs.findByBook(ownerId, book.publicId)).toBeNull();
    expect(await memberships.listBookIdsByCollection(ownerId, col.publicId)).toEqual([]);
    expect(await progress.findByBook(ownerId, book.publicId)).toBeNull();
  });

  it("enforces monotonic progress upsert on revision and updatedAt", async () => {
    const ownerId = randomUUID();
    const bookId = randomUUID();
    const t1 = new Date("2026-12-27T10:00:00.000Z");
    const t2 = new Date("2026-12-27T10:05:00.000Z");

    const base: ReadingProgressRecord = {
      ownerId,
      bookId,
      format: "epub",
      progress: 0.4,
      lastReadAt: t1,
      revision: 2,
      updatedAt: t2,
      schemaVersion: 1,
    };

    const created = await progress.upsert(base);
    expect(created.progress).toBe(0.4);
    expect(created.revision).toBe(2);

    // Lower revision must not overwrite
    const stale = await progress.upsert({
      ...base,
      progress: 0.1,
      revision: 1,
      updatedAt: new Date(t2.getTime() + 60_000),
    });
    expect(stale.progress).toBe(0.4);
    expect(stale.revision).toBe(2);

    // Higher revision advances progress
    const advanced = await progress.upsert({
      ...base,
      progress: 0.75,
      revision: 3,
      updatedAt: new Date(t2.getTime() + 60_000),
    });
    expect(advanced.progress).toBe(0.75);
    expect(advanced.revision).toBe(3);
  });
});
