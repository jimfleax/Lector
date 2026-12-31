import { randomUUID } from "node:crypto";
import { ConflictError, ValidationError } from "@lector/application";
import {
  READING_ESTIMATION_METHOD,
  type AnnotationRecord,
  type ReadingGoalRecord,
  type ReadingSessionRecord,
  type VocabularyEntryRecord,
} from "@lector/domain";
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDatabase, disconnectDatabase } from "../connection.js";
import {
  MIGRATIONS,
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  migration0003AnnotationsVocabActivityIndexes,
  runMigrations,
} from "../migrations/index.js";
import {
  annotationSchema,
  readingGoalSchema,
  readingSessionSchema,
  vocabularyEntrySchema,
} from "../models/index.js";
import { MongoAnnotationRepository } from "./annotation.repository.js";
import {
  decodeTimestampCursor,
  encodeTimestampCursor,
  escapeRegex,
  toAnnotationRecord,
  toReadingGoalRecord,
  toReadingSessionRecord,
  toVocabularyEntryRecord,
} from "./phase3-mappers.js";
import { MongoReadingGoalRepository } from "./reading-goal.repository.js";
import { MongoReadingSessionRepository } from "./reading-session.repository.js";
import { MongoVocabularyEntryRepository } from "./vocabulary-entry.repository.js";

describe("phase 3 Mongoose schemas & indexes", () => {
  it("defines required indexes for annotations, vocabulary_entries, reading_sessions, and reading_goals", () => {
    expect(annotationSchema.indexes()).toContainEqual([
      { ownerId: 1, publicId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_annotations_owner_public_id" }),
    ]);
    expect(annotationSchema.indexes()).toContainEqual([
      { ownerId: 1, bookId: 1, updatedAt: -1 },
      expect.objectContaining({ name: "idx_annotations_owner_book_updated" }),
    ]);
    expect(annotationSchema.indexes()).toContainEqual([
      { ownerId: 1, updatedAt: -1, publicId: -1 },
      expect.objectContaining({ name: "idx_annotations_owner_updated_public" }),
    ]);
    expect(annotationSchema.indexes()).toContainEqual([
      { ownerId: 1, revision: 1 },
      expect.objectContaining({ name: "idx_annotations_owner_revision" }),
    ]);

    expect(vocabularyEntrySchema.indexes()).toContainEqual([
      { ownerId: 1, publicId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_vocab_owner_public_id" }),
    ]);
    expect(vocabularyEntrySchema.indexes()).toContainEqual([
      { ownerId: 1, normalizedTerm: 1 },
      expect.objectContaining({ name: "idx_vocab_owner_normalized_term" }),
    ]);
    expect(vocabularyEntrySchema.indexes()).toContainEqual([
      { ownerId: 1, createdAt: -1, publicId: -1 },
      expect.objectContaining({ name: "idx_vocab_owner_created_public" }),
    ]);
    expect(vocabularyEntrySchema.indexes()).toContainEqual([
      { ownerId: 1, updatedAt: -1, revision: 1 },
      expect.objectContaining({ name: "idx_vocab_owner_updated_revision" }),
    ]);

    expect(readingSessionSchema.indexes()).toContainEqual([
      { ownerId: 1, publicId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_sessions_owner_public_id" }),
    ]);
    expect(readingSessionSchema.indexes()).toContainEqual([
      { ownerId: 1, startedAt: -1, publicId: -1 },
      expect.objectContaining({ name: "idx_sessions_owner_started_public" }),
    ]);
    expect(readingSessionSchema.indexes()).toContainEqual([
      { ownerId: 1, bookId: 1, startedAt: -1 },
      expect.objectContaining({ name: "idx_sessions_owner_book_started" }),
    ]);

    expect(readingGoalSchema.indexes()).toContainEqual([
      { ownerId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_reading_goals_owner" }),
    ]);
  });

  it("registers migration 0003 in MIGRATIONS after 0001 and 0002", () => {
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

describe("escapeRegex", () => {
  it("escapes regex metacharacters to prevent ReDoS and unintended matching", () => {
    const hostile = ["foo.*+?^$", "{}()|[]\\bar"].join("");
    const escaped = escapeRegex(hostile);
    expect(escaped).toBe("foo\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\bar");
    const regex = new RegExp(escaped, "i");
    expect(regex.test(hostile)).toBe(true);
    expect(regex.test("fooxxxbar")).toBe(false);
  });
});

describe("phase 3 timestamp cursor codec", () => {
  it("round-trips timestamp and publicId deterministically", () => {
    const ts = new Date("2026-12-27T11:22:33.444Z");
    const publicId = "11111111-1111-4111-8111-111111111111";
    const encoded = encodeTimestampCursor(ts, publicId);

    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = decodeTimestampCursor(encoded);
    expect(decoded.timestamp.getTime()).toBe(ts.getTime());
    expect(decoded.publicId).toBe(publicId);
  });

  it("throws ValidationError on malformed cursors", () => {
    expect(() => decodeTimestampCursor("!!!not-base64!!!")).toThrow(ValidationError);
    expect(() => decodeTimestampCursor(Buffer.from("{}").toString("base64url"))).toThrow(
      ValidationError,
    );
    expect(() =>
      decodeTimestampCursor(
        Buffer.from(JSON.stringify({ ts: "not-a-date", publicId: "a" })).toString("base64url"),
      ),
    ).toThrow(ValidationError);
    expect(() =>
      decodeTimestampCursor(
        Buffer.from(JSON.stringify({ ts: "2026-12-27T00:00:00.000Z", publicId: "" })).toString(
          "base64url",
        ),
      ),
    ).toThrow(ValidationError);
  });
});

describe("phase 3 doc-to-domain mappers", () => {
  const now = new Date("2026-12-27T10:00:00.000Z");

  it("maps AnnotationDoc without leaking _id or __v and clones date and location", () => {
    const location = { cfi: "epubcfi(/6/4!/4/2/1:0)" };
    const mapped = toAnnotationRecord({
      _id: new Types.ObjectId(),
      publicId: "ann-1",
      ownerId: "user-1",
      bookId: "book-1",
      type: "highlight",
      selectedText: "Fear is the mind-killer",
      location,
      color: "yellow",
      anchorState: "resolved",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    });

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped).not.toHaveProperty("__v");
    expect(mapped.location).toEqual(location);
    expect(mapped.location).not.toBe(location);
    expect(mapped.createdAt).not.toBe(now);
    expect(mapped.deletedAt).toBeNull();
    expect("note" in mapped).toBe(false);
    expect("anchorConfidence" in mapped).toBe(false);
  });

  it("maps VocabularyEntryDoc without leaking _id or __v", () => {
    const mapped = toVocabularyEntryRecord({
      _id: new Types.ObjectId(),
      publicId: "voc-1",
      ownerId: "user-1",
      term: "Saudade",
      normalizedTerm: "saudade",
      reviewStatus: "learning",
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
      revision: 2,
      schemaVersion: 1,
    });

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.term).toBe("Saudade");
    expect(mapped.deletedAt).toEqual(now);
    expect(mapped.deletedAt).not.toBe(now);
    expect("bookId" in mapped).toBe(false);
    expect("context" in mapped).toBe(false);
  });

  it("maps ReadingSessionDoc without leaking _id or __v", () => {
    const mapped = toReadingSessionRecord({
      _id: new Types.ObjectId(),
      publicId: "sess-1",
      ownerId: "user-1",
      bookId: "book-1",
      startedAt: now,
      endedAt: null,
      durationMs: 120_000,
      activeEventCount: 5,
      estimationMethod: READING_ESTIMATION_METHOD,
      source: "web",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    });

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.endedAt).toBeNull();
    expect(mapped.startedAt).not.toBe(now);
    expect("deviceId" in mapped).toBe(false);
    expect("pagesRead" in mapped).toBe(false);
  });

  it("maps ReadingGoalDoc without leaking _id or __v", () => {
    const mapped = toReadingGoalRecord({
      _id: new Types.ObjectId(),
      ownerId: "user-1",
      dailyTargetMinutes: 30,
      timezone: "UTC",
      updatedAt: now,
      revision: 1,
      schemaVersion: 1,
    });

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.dailyTargetMinutes).toBe(30);
    expect(mapped.updatedAt).not.toBe(now);
    expect("weeklyTargetMinutes" in mapped).toBe(false);
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("phase 3 persistence integration (real MongoDB)", () => {
  const annotations = new MongoAnnotationRepository();
  const vocab = new MongoVocabularyEntryRepository();
  const sessions = new MongoReadingSessionRepository();
  const goals = new MongoReadingGoalRepository();

  function makeAnnotation(overrides: Partial<AnnotationRecord> = {}): AnnotationRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      bookId: randomUUID(),
      type: "highlight",
      selectedText: "Sample highlight",
      location: { cfi: "epubcfi(/6/2!/4/2/1:0)" },
      color: "yellow",
      anchorState: "resolved",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
      ...overrides,
    };
  }

  function makeVocab(overrides: Partial<VocabularyEntryRecord> = {}): VocabularyEntryRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      term: "Ephemeral",
      normalizedTerm: "ephemeral",
      reviewStatus: "new",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
      ...overrides,
    };
  }

  function makeSession(overrides: Partial<ReadingSessionRecord> = {}): ReadingSessionRecord {
    const now = new Date("2026-12-27T10:00:00.000Z");
    return {
      publicId: randomUUID(),
      ownerId: randomUUID(),
      bookId: randomUUID(),
      startedAt: now,
      endedAt: null,
      durationMs: 60_000,
      activeEventCount: 3,
      estimationMethod: READING_ESTIMATION_METHOD,
      source: "web",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
      ...overrides,
    };
  }

  beforeAll(async () => {
    await connectDatabase(mongoUri as string);
    await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
      ],
      operatorRef: "phase3-integration-setup",
    });
  });

  beforeEach(async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable in test setup");
    }
    for (const name of [
      "annotations",
      "vocabulary_entries",
      "reading_sessions",
      "reading_goals",
      "migration_history",
      "migration_locks",
    ]) {
      await db.collection(name).deleteMany({});
    }
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("runs 0001, 0002, 0003 idempotently on empty & seeded DBs and verify fails if index missing", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }

    const first = await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
      ],
      operatorRef: "phase3-empty",
    });
    expect(first.applied).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
    ]);

    await db.collection("annotations").insertOne(makeAnnotation());
    await db.collection("vocabulary_entries").insertOne(makeVocab());
    await db.collection("reading_sessions").insertOne(makeSession());

    const second = await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
      ],
      operatorRef: "phase3-seeded",
    });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
    ]);

    await db.collection("reading_goals").dropIndex("uniq_reading_goals_owner");
    await expect(migration0003AnnotationsVocabActivityIndexes.verify(db)).rejects.toThrow(
      /uniq_reading_goals_owner/,
    );
    await migration0003AnnotationsVocabActivityIndexes.up(db);
    await expect(migration0003AnnotationsVocabActivityIndexes.verify(db)).resolves.toBeUndefined();
  });

  it("enforces cross-owner isolation for annotations, vocabulary, sessions, and goals", async () => {
    const ownerA = randomUUID();
    const ownerB = randomUUID();
    const annB = await annotations.create(makeAnnotation({ ownerId: ownerB, note: "Bob's note" }));
    const vocB = await vocab.create(makeVocab({ ownerId: ownerB, term: "BobWord" }));
    const sessB = await sessions.create(makeSession({ ownerId: ownerB }));
    await goals.upsert({
      ownerId: ownerB,
      dailyTargetMinutes: 45,
      updatedAt: new Date(),
      revision: 1,
      schemaVersion: 1,
    });

    expect(await annotations.findByPublicId(ownerA, annB.publicId)).toBeNull();
    expect(
      await annotations.update(ownerA, annB.publicId, {
        note: "Hijacked",
        revision: 2,
        updatedAt: new Date(),
      }),
    ).toBeNull();
    expect((await annotations.listByOwner(ownerA)).items).toEqual([]);

    expect(await vocab.findByPublicId(ownerA, vocB.publicId)).toBeNull();
    expect(
      await vocab.update(ownerA, vocB.publicId, {
        note: "Hijacked",
        revision: 2,
        updatedAt: new Date(),
      }),
    ).toBeNull();
    expect((await vocab.listByOwner(ownerA)).items).toEqual([]);

    expect(await sessions.findByPublicId(ownerA, sessB.publicId)).toBeNull();
    expect(
      await sessions.update(ownerA, sessB.publicId, {
        durationMs: 999,
        activeEventCount: 1,
        updatedAt: new Date(),
      }),
    ).toBeNull();
    expect(await sessions.listByOwner(ownerA)).toEqual([]);

    expect(await goals.findByOwner(ownerA)).toBeNull();
  });

  it("handles tombstone soft-delete and includeDeleted filtering for annotations and vocabulary", async () => {
    const ownerId = randomUUID();
    const deletedAt = new Date("2026-12-27T12:00:00.000Z");

    const ann = await annotations.create(makeAnnotation({ ownerId }));
    const updatedAnn = await annotations.update(ownerId, ann.publicId, {
      deletedAt,
      revision: 2,
      updatedAt: deletedAt,
    });
    expect(updatedAnn?.deletedAt).toEqual(deletedAt);
    expect(updatedAnn?.revision).toBe(2);

    expect(await annotations.findByPublicId(ownerId, ann.publicId)).toBeNull();
    expect(
      (await annotations.findByPublicId(ownerId, ann.publicId, { includeDeleted: true }))?.revision,
    ).toBe(2);
    expect((await annotations.listByOwner(ownerId)).items).toEqual([]);
    expect((await annotations.listByOwner(ownerId, { includeDeleted: true })).items).toHaveLength(
      1,
    );

    const voc = await vocab.create(makeVocab({ ownerId }));
    await vocab.update(ownerId, voc.publicId, {
      deletedAt,
      revision: 2,
      updatedAt: deletedAt,
    });
    expect(await vocab.findByPublicId(ownerId, voc.publicId)).toBeNull();
    expect(
      (await vocab.findByPublicId(ownerId, voc.publicId, { includeDeleted: true }))?.deletedAt,
    ).toEqual(deletedAt);
    expect((await vocab.listByOwner(ownerId)).items).toEqual([]);
    expect((await vocab.listByOwner(ownerId, { includeDeleted: true })).items).toHaveLength(1);
  });

  it("maps duplicate key 11000 to ConflictError for annotations, vocabulary, and sessions", async () => {
    const ownerId = randomUUID();

    const ann = makeAnnotation({ ownerId, publicId: "dup-ann" });
    await annotations.create(ann);
    await expect(annotations.create(ann)).rejects.toBeInstanceOf(ConflictError);

    const voc = makeVocab({ ownerId, publicId: "dup-voc" });
    await vocab.create(voc);
    await expect(vocab.create(voc)).rejects.toBeInstanceOf(ConflictError);

    const sess = makeSession({ ownerId, publicId: "dup-sess" });
    await sessions.create(sess);
    await expect(sessions.create(sess)).rejects.toBeInstanceOf(ConflictError);
  });

  it("enforces unique (ownerId) upsert on reading_goals", async () => {
    const ownerId = randomUUID();
    const t1 = new Date("2026-12-27T10:00:00.000Z");
    const t2 = new Date("2026-12-27T11:00:00.000Z");

    const goal1: ReadingGoalRecord = {
      ownerId,
      dailyTargetMinutes: 20,
      timezone: "UTC",
      updatedAt: t1,
      revision: 1,
      schemaVersion: 1,
    };
    const created = await goals.upsert(goal1);
    expect(created.dailyTargetMinutes).toBe(20);
    expect(created.revision).toBe(1);

    const updated = await goals.upsert({
      ...goal1,
      dailyTargetMinutes: 45,
      weeklyTargetPages: 100,
      updatedAt: t2,
      revision: 2,
    });
    expect(updated.dailyTargetMinutes).toBe(45);
    expect(updated.weeklyTargetPages).toBe(100);
    expect(updated.revision).toBe(2);

    const db = mongoose.connection.db;
    expect(await db?.collection("reading_goals").countDocuments({ ownerId })).toBe(1);
  });

  it("paginates deterministically on timestamp ties via publicId desc tie-breaker", async () => {
    const ownerId = randomUUID();
    const tiedTime = new Date("2026-12-27T12:00:00.000Z");

    for (const id of ["a-1", "a-2", "a-3", "a-4"]) {
      await annotations.create(makeAnnotation({ ownerId, publicId: id, updatedAt: tiedTime }));
      await vocab.create(makeVocab({ ownerId, publicId: id, createdAt: tiedTime }));
      await sessions.create(makeSession({ ownerId, publicId: id, startedAt: tiedTime }));
    }

    const annP1 = await annotations.listByOwner(ownerId, { limit: 2 });
    expect(annP1.items.map((a) => a.publicId)).toEqual(["a-4", "a-3"]);
    const annP2 = await annotations.listByOwner(ownerId, {
      limit: 2,
      cursor: annP1.nextCursor ?? undefined,
    });
    expect(annP2.items.map((a) => a.publicId)).toEqual(["a-2", "a-1"]);
    expect(annP2.nextCursor).toBeNull();

    const vocP1 = await vocab.listByOwner(ownerId, { limit: 2 });
    expect(vocP1.items.map((v) => v.publicId)).toEqual(["a-4", "a-3"]);
    const vocP2 = await vocab.listByOwner(ownerId, {
      limit: 2,
      cursor: vocP1.nextCursor ?? undefined,
    });
    expect(vocP2.items.map((v) => v.publicId)).toEqual(["a-2", "a-1"]);
    expect(vocP2.nextCursor).toBeNull();

    const sessP1 = await sessions.listPageByOwner(ownerId, { limit: 2 });
    expect(sessP1.items.map((s) => s.publicId)).toEqual(["a-4", "a-3"]);
    const sessP2 = await sessions.listPageByOwner(ownerId, {
      limit: 2,
      cursor: sessP1.nextCursor ?? undefined,
    });
    expect(sessP2.items.map((s) => s.publicId)).toEqual(["a-2", "a-1"]);
    expect(sessP2.nextCursor).toBeNull();
  });
});
