import { randomUUID } from "node:crypto";
import type { VocabularyEntryRecord } from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDatabase, disconnectDatabase } from "../connection.js";
import {
  MIGRATIONS,
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  migration0003AnnotationsVocabActivityIndexes,
  migration0004SyncIndexes,
  migration0005DriveCredentialsIndexes,
  migration0006AiIndexes,
  runMigrations,
} from "../migrations/index.js";
import {
  AiCacheModel,
  aiCacheSchema,
  aiUsageSchema,
  vocabularyEntrySchema,
} from "../models/index.js";
import { MongoAiCacheRepository, toAiCacheRecord } from "./ai-cache.repository.js";
import { MongoAiUsageRepository, toAiUsageRecord } from "./ai-usage.repository.js";
import { toVocabularyEntryRecord } from "./phase3-mappers.js";
import { MongoVocabularyEntryRepository } from "./vocabulary-entry.repository.js";

describe("ai_cache, ai_usage, and vocabulary aiDefinition schemas & indexes", () => {
  it("defines ai_cache collection and required indexes", () => {
    expect(aiCacheSchema.get("collection")).toBe("ai_cache");
    expect(aiCacheSchema.indexes()).toContainEqual([
      { cacheKey: 1 },
      expect.objectContaining({ unique: true, name: "uniq_ai_cache_key" }),
    ]);
    expect(aiCacheSchema.indexes()).toContainEqual([
      { scope: 1, ownerId: 1, cacheKey: 1 },
      expect.objectContaining({ name: "idx_ai_cache_scope_owner_key" }),
    ]);
    expect(aiCacheSchema.indexes()).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({ expireAfterSeconds: 0, name: "ttl_ai_cache_expires_at" }),
    ]);
  });

  it("requires ownerId on ai_cache only when scope is user_private", () => {
    const now = new Date("2026-12-27T10:00:00.000Z");
    const expiresAt = new Date("2026-12-28T10:00:00.000Z");

    const privateMissingOwner = new AiCacheModel({
      cacheKey: "priv-1",
      scope: "user_private",
      task: "explain",
      sourceLanguage: "en",
      targetLanguage: "en",
      modelId: "m-1",
      providerSlug: "openrouter",
      promptVersion: "2026-12-v1",
      policyVersion: "2026-12-v1",
      normalizedInputHash: "hash-1",
      responseText: "explanation",
      createdAt: now,
      expiresAt,
    });
    expect(privateMissingOwner.validateSync()?.errors.ownerId).toBeDefined();

    const sharedMissingOwner = new AiCacheModel({
      cacheKey: "pub-1",
      scope: "shared_public",
      task: "define",
      sourceLanguage: "en",
      targetLanguage: "en",
      modelId: "m-1",
      providerSlug: "openrouter",
      promptVersion: "2026-12-v1",
      policyVersion: "2026-12-v1",
      normalizedInputHash: "hash-2",
      responseText: "definition",
      createdAt: now,
      expiresAt,
    });
    expect(sharedMissingOwner.validateSync()).toBeUndefined();

    const emptyLanguages = new AiCacheModel({
      cacheKey: "pub-empty-lang",
      scope: "shared_public",
      task: "define",
      sourceLanguage: "",
      targetLanguage: "",
      modelId: "gemini-3.5-flash-lite",
      providerSlug: "google-ai-studio",
      promptVersion: "2026-12-v1",
      policyVersion: "2026-12-v1",
      normalizedInputHash: "hash-empty-lang",
      responseText: "definition",
      createdAt: now,
      expiresAt,
    });
    expect(emptyLanguages.validateSync()).toBeUndefined();
  });

  it("defines ai_usage collection and required indexes", () => {
    expect(aiUsageSchema.get("collection")).toBe("ai_usage");
    expect(aiUsageSchema.indexes()).toContainEqual([
      { bucketKey: 1 },
      expect.objectContaining({ unique: true, name: "uniq_ai_usage_bucket_key" }),
    ]);
    expect(aiUsageSchema.indexes()).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({ expireAfterSeconds: 0, name: "ttl_ai_usage_expires_at" }),
    ]);
  });

  it("adds optional aiDefinition with maxlength 2000 on vocabulary_entries", () => {
    const path = vocabularyEntrySchema.path("aiDefinition") as {
      options?: { maxlength?: number; required?: boolean };
    };
    expect(path).toBeDefined();
    expect(path.options?.maxlength).toBe(2000);
    expect(path.options?.required).toBeFalsy();
  });

  it("registers migration 0006 in MIGRATIONS after 0001-0005", () => {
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

describe("AI & vocabulary aiDefinition mappers", () => {
  it("maps ai_cache doc without _id/__v and clones dates", () => {
    const createdAt = new Date("2026-12-27T10:00:00.000Z");
    const expiresAt = new Date("2026-12-28T10:00:00.000Z");
    const record = toAiCacheRecord({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      cacheKey: "k-1",
      scope: "user_private",
      ownerId: "user-1",
      task: "translate",
      sourceLanguage: "en",
      targetLanguage: "es",
      modelId: "m-1",
      providerSlug: "openrouter",
      promptVersion: "2026-12-v1",
      policyVersion: "2026-12-v1",
      normalizedInputHash: "hash-1",
      responseText: "hola",
      createdAt,
      expiresAt,
    });

    expect("_id" in record).toBe(false);
    expect("__v" in record).toBe(false);
    expect(record.ownerId).toBe("user-1");
    expect(record.createdAt).toEqual(createdAt);
    expect(record.createdAt).not.toBe(createdAt);
    expect(record.expiresAt).toEqual(expiresAt);
    expect(record.expiresAt).not.toBe(expiresAt);
  });

  it("maps ai_usage doc without _id/__v and clones expiresAt", () => {
    const expiresAt = new Date("2026-12-28T10:00:00.000Z");
    const record = toAiUsageRecord({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      bucketKey: "user:u1:2026-12-27",
      requestCount: 4,
      tokenCount: 512,
      cacheHitCount: 2,
      expiresAt,
    });

    expect("_id" in record).toBe(false);
    expect("__v" in record).toBe(false);
    expect(record).toEqual({
      bucketKey: "user:u1:2026-12-27",
      requestCount: 4,
      tokenCount: 512,
      cacheHitCount: 2,
      expiresAt,
    });
    expect(record.expiresAt).not.toBe(expiresAt);
  });

  it("round-trips aiDefinition on vocabulary entry mapper", () => {
    const now = new Date("2026-12-27T10:00:00.000Z");
    const withDef = toVocabularyEntryRecord({
      publicId: "v-1",
      ownerId: "u-1",
      term: "ephemeral",
      normalizedTerm: "ephemeral",
      aiDefinition: "Lasting for a very short time.",
      reviewStatus: "new",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    });
    expect(withDef.aiDefinition).toBe("Lasting for a very short time.");

    const withoutDef = toVocabularyEntryRecord({
      publicId: "v-2",
      ownerId: "u-1",
      term: "lucid",
      normalizedTerm: "lucid",
      reviewStatus: "saved",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    });
    expect("aiDefinition" in withoutDef).toBe(false);
  });

  it("fails closed when querying user_private cache without ownerId", async () => {
    const repo = new MongoAiCacheRepository();
    expect(await repo.findValid("k-priv", "user_private", undefined, new Date())).toBeNull();
    expect(await repo.findValid("k-priv", "user_private", "   ", new Date())).toBeNull();
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("AI persistence integration (MongoDB)", () => {
  const cacheRepo = new MongoAiCacheRepository();
  const usageRepo = new MongoAiUsageRepository();
  const vocabRepo = new MongoVocabularyEntryRepository();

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

  it("runs migrations 0001-0006 idempotently and verify() fails if an index is dropped", async () => {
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
    ];

    const first = await runMigrations({ migrations, operatorRef: "ai-first" });
    expect(first.applied).toEqual(migrations.map((m) => m.id));

    const second = await runMigrations({ migrations, operatorRef: "ai-second" });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(migrations.map((m) => m.id));

    await db.collection("ai_cache").dropIndex("ttl_ai_cache_expires_at");
    await expect(migration0006AiIndexes.verify(db)).rejects.toThrow(/ttl_ai_cache_expires_at/);

    await migration0006AiIndexes.up(db);
    await expect(migration0006AiIndexes.verify(db)).resolves.toBeUndefined();
  });

  it("isolates user_private cache entries across users and treats expired entries as misses", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0006AiIndexes.up(db);

    const userA = randomUUID();
    const userB = randomUUID();
    const now = new Date("2026-12-27T10:00:00.000Z");
    const future = new Date("2026-12-28T10:00:00.000Z");
    const past = new Date("2026-12-27T09:59:59.000Z");

    await cacheRepo.upsert({
      cacheKey: "priv-key-1",
      scope: "user_private",
      ownerId: userA,
      task: "explain",
      sourceLanguage: "en",
      targetLanguage: "en",
      modelId: "m-1",
      providerSlug: "openrouter",
      promptVersion: "2026-12-v1",
      policyVersion: "2026-12-v1",
      normalizedInputHash: "h-1",
      responseText: "private-answer-A",
      createdAt: now,
      expiresAt: future,
    });

    const hitA = await cacheRepo.findValid("priv-key-1", "user_private", userA, now);
    expect(hitA?.responseText).toBe("private-answer-A");
    expect(await cacheRepo.findValid("priv-key-1", "user_private", userB, now)).toBeNull();
    expect(await cacheRepo.findValid("priv-key-1", "user_private", undefined, now)).toBeNull();
    expect(await cacheRepo.findValid("priv-key-1", "shared_public", undefined, now)).toBeNull();

    await cacheRepo.upsert({
      cacheKey: "pub-key-expired",
      scope: "shared_public",
      task: "define",
      sourceLanguage: "en",
      targetLanguage: "en",
      modelId: "m-1",
      providerSlug: "openrouter",
      promptVersion: "2026-12-v1",
      policyVersion: "2026-12-v1",
      normalizedInputHash: "h-2",
      responseText: "stale",
      createdAt: past,
      expiresAt: now,
    });

    expect(
      await cacheRepo.findValid("pub-key-expired", "shared_public", undefined, now),
    ).toBeNull();
  });

  it("enforces atomic $inc quota cap under concurrency and tracks tokens/cache hits", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0006AiIndexes.up(db);

    const bucketKey = `user:${randomUUID()}:2026-12-27`;
    const expiresAt = new Date("2026-12-29T00:00:00.000Z");

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        usageRepo.tryReserveQuota({
          bucketKey,
          maxRequests: 3,
          expiresAt,
          tokenIncrement: 100,
        }),
      ),
    );

    const succeeded = results.filter((r) => r !== null);
    const rejected = results.filter((r) => r === null);
    expect(succeeded).toHaveLength(3);
    expect(rejected).toHaveLength(2);

    const afterHit = await usageRepo.adjustUsage({
      bucketKey,
      expiresAt,
      cacheHitDelta: 2,
      tokenDelta: 50,
    });
    expect(afterHit.requestCount).toBe(3);
    expect(afterHit.tokenCount).toBe(350);
    expect(afterHit.cacheHitCount).toBe(2);

    const readBack = await usageRepo.getUsage(bucketKey);
    expect(readBack?.requestCount).toBe(3);
    expect(readBack?.tokenCount).toBe(350);
    expect(readBack?.cacheHitCount).toBe(2);
  });

  it("persists, updates, and clears vocabulary aiDefinition via PATCH", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0003AnnotationsVocabActivityIndexes.up(db);

    const ownerId = randomUUID();
    const entryId = randomUUID();
    const now = new Date("2026-12-27T10:00:00.000Z");

    const created: VocabularyEntryRecord = await vocabRepo.create({
      publicId: entryId,
      ownerId,
      term: "ephemeral",
      normalizedTerm: "ephemeral",
      aiDefinition: "Short-lived.",
      reviewStatus: "new",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    });
    expect(created.aiDefinition).toBe("Short-lived.");

    const updated = await vocabRepo.update(ownerId, entryId, {
      aiDefinition: "Lasting for a very short time.",
      revision: 2,
      updatedAt: new Date("2026-12-27T10:05:00.000Z"),
    });
    expect(updated?.aiDefinition).toBe("Lasting for a very short time.");

    const cleared = await vocabRepo.update(ownerId, entryId, {
      aiDefinition: null,
      revision: 3,
      updatedAt: new Date("2026-12-27T10:10:00.000Z"),
    });
    expect(cleared?.aiDefinition).toBeUndefined();
    expect("aiDefinition" in (cleared ?? {})).toBe(false);
  });
});
