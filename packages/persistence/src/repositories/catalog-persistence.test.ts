import { randomUUID } from "node:crypto";
import type { CatalogEntry } from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDatabase, disconnectDatabase } from "../connection.js";
import { MIGRATIONS, migration0008OpenCatalogIndexes, runMigrations } from "../migrations/index.js";
import {
  BookModel,
  CatalogEntryModel,
  CatalogProviderStateModel,
  CatalogQueryCacheModel,
  bookSchema,
  catalogEntrySchema,
  catalogProviderStateSchema,
  catalogQueryCacheSchema,
} from "../models/index.js";
import { MongoBookRepository } from "./book.repository.js";
import {
  MongoCatalogEntryRepository,
  findBookByOwnerAndCatalogId,
  listOwnedBooksForMatching,
  listOwnedCatalogIds,
  toCatalogEntry,
} from "./catalog-entry.repository.js";
import { MongoCatalogProviderStateRepository } from "./catalog-provider-state.repository.js";
import { MongoCatalogQueryCacheRepository } from "./catalog-query-cache.repository.js";
import { toBookRecord } from "./library-mappers.js";

function makeSampleEntry(overrides: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    catalogId: "gutenberg:1342",
    source: "gutenberg",
    externalId: "1342",
    title: "Pride and Prejudice",
    normalizedTitle: "pride and prejudice",
    authors: ["Austen, Jane"],
    languages: ["en"],
    subjects: ["fiction", "romance"],
    description: "Classic novel.",
    publicationYear: 1813,
    coverUrl: "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg",
    licenseStatus: "public_domain",
    attributionUrl: "https://www.gutenberg.org/ebooks/1342",
    attributionNotice: "Project Gutenberg eBook #1342",
    assets: [
      {
        assetId: "epub-1342",
        format: "epub",
        mimeType: "application/epub+zip",
        downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub3.images",
        estimatedSizeBytes: 512000,
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "Public Domain",
        verifiedAt: "2026-12-28T00:00:00.000Z",
      },
    ],
    dedupeKey: "meta:pride and prejudice|austen|en",
    popularityScore: 100,
    seedVersion: "2026-12-v1",
    verifiedAt: "2026-12-28T00:00:00.000Z",
    expiresAt: null,
    ...overrides,
  };
}

describe("Open Catalog schemas & indexes", () => {
  it("defines catalog_entries collection, validation, and required indexes", () => {
    expect(catalogEntrySchema.get("collection")).toBe("catalog_entries");
    const indexes = catalogEntrySchema.indexes();
    expect(indexes).toContainEqual([
      { source: 1, externalId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_catalog_entries_source_external_id" }),
    ]);
    expect(indexes).toContainEqual([
      { catalogId: 1 },
      expect.objectContaining({ unique: true, name: "uniq_catalog_entries_catalog_id" }),
    ]);
    expect(indexes).toContainEqual([
      { languages: 1, popularityScore: -1 },
      expect.objectContaining({ name: "idx_catalog_entries_lang_pop" }),
    ]);
    expect(indexes).toContainEqual([
      { subjects: 1, popularityScore: -1 },
      expect.objectContaining({ name: "idx_catalog_entries_subj_pop" }),
    ]);
    expect(indexes).toContainEqual([
      { dedupeKey: 1 },
      expect.objectContaining({ name: "idx_catalog_entries_dedupe_key" }),
    ]);
    expect(indexes).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({
        expireAfterSeconds: 0,
        partialFilterExpression: { expiresAt: { $type: "date" } },
        name: "ttl_catalog_entries_expires_at",
      }),
    ]);

    const valid = new CatalogEntryModel(makeSampleEntry());
    expect(valid.validateSync()).toBeUndefined();

    const invalidLicense = new CatalogEntryModel(
      makeSampleEntry({ licenseStatus: "copyrighted" as CatalogEntry["licenseStatus"] }),
    );
    expect(invalidLicense.validateSync()?.errors.licenseStatus).toBeDefined();

    const sampleAsset = makeSampleEntry().assets[0];
    if (!sampleAsset) throw new Error("Expected sample asset");
    const invalidFormat = new CatalogEntryModel(
      makeSampleEntry({
        assets: [
          {
            ...sampleAsset,
            format: "mobi" as CatalogEntry["assets"][number]["format"],
          },
        ],
      }),
    );
    expect(invalidFormat.validateSync()?.errors["assets.0.format"]).toBeDefined();
  });

  it("defines catalog_query_cache collection and TTL index", () => {
    expect(catalogQueryCacheSchema.get("collection")).toBe("catalog_query_cache");
    const indexes = catalogQueryCacheSchema.indexes();
    expect(indexes).toContainEqual([
      { cacheKey: 1 },
      expect.objectContaining({ unique: true, name: "uniq_catalog_query_cache_key" }),
    ]);
    expect(indexes).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({
        expireAfterSeconds: 0,
        name: "ttl_catalog_query_cache_expires_at",
      }),
    ]);

    const valid = new CatalogQueryCacheModel({
      cacheKey: "a".repeat(64),
      payload: { items: [], total: 0 },
      createdAt: new Date("2026-12-28T00:00:00.000Z"),
      expiresAt: new Date("2026-12-28T01:00:00.000Z"),
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("defines catalog_provider_state collection and unique provider index", () => {
    expect(catalogProviderStateSchema.get("collection")).toBe("catalog_provider_state");
    expect(catalogProviderStateSchema.indexes()).toContainEqual([
      { provider: 1 },
      expect.objectContaining({ unique: true, name: "uniq_catalog_provider_state_provider" }),
    ]);

    const valid = new CatalogProviderStateModel({
      provider: "gutenberg",
      windowStart: new Date("2026-12-28T00:00:00.000Z"),
      requestCount: 1,
      consecutiveFailures: 0,
      circuitState: "closed",
    });
    expect(valid.validateSync()).toBeUndefined();

    const invalidCircuit = new CatalogProviderStateModel({
      provider: "gutenberg",
      windowStart: new Date("2026-12-28T00:00:00.000Z"),
      circuitState: "broken",
    });
    expect(invalidCircuit.validateSync()?.errors.circuitState).toBeDefined();
  });

  it("adds optional sourceType, catalogProvenance, and sparse index on books", () => {
    expect(bookSchema.indexes()).toContainEqual([
      { ownerId: 1, "catalogProvenance.catalogId": 1 },
      expect.objectContaining({ sparse: true, name: "idx_books_owner_catalog_id" }),
    ]);

    const now = new Date("2026-12-28T00:00:00.000Z");
    const book = new BookModel({
      publicId: randomUUID(),
      ownerId: "user-1",
      title: "Pride and Prejudice",
      authors: ["Austen, Jane"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: now }],
      sourceType: "open_catalog",
      catalogProvenance: {
        catalogId: "gutenberg:1342",
        source: "gutenberg",
        externalId: "1342",
        assetId: "epub-1342",
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/1342",
        originalFilename: "pride-and-prejudice.epub",
        sha256: "b".repeat(64),
        importedAt: "2026-12-28T00:00:00.000Z",
      },
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    });
    expect(book.validateSync()).toBeUndefined();

    const legacyBook = new BookModel({
      publicId: randomUUID(),
      ownerId: "user-1",
      title: "Legacy Book",
      authors: [],
      format: "epub",
      sources: [{ kind: "google_drive", driveFileId: "drv-1", importedAt: now }],
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    });
    expect(legacyBook.validateSync()).toBeUndefined();
  });

  it("registers migration 0008 in MIGRATIONS after 0001-0007", () => {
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

describe("Open Catalog mappers", () => {
  it("maps CatalogEntryDoc without _id/__v and converts expiresAt", () => {
    const expiresAt = new Date("2026-12-29T00:00:00.000Z");
    const sample = makeSampleEntry();
    const mapped = toCatalogEntry({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      catalogId: sample.catalogId,
      source: sample.source,
      externalId: sample.externalId,
      title: sample.title,
      normalizedTitle: sample.normalizedTitle,
      authors: [...sample.authors],
      languages: [...sample.languages],
      subjects: [...sample.subjects],
      licenseStatus: sample.licenseStatus,
      attributionUrl: sample.attributionUrl,
      assets: sample.assets.map((asset) => ({
        assetId: asset.assetId,
        format: asset.format,
        mimeType: asset.mimeType,
        deliveryMode: asset.deliveryMode,
        directCorsAllowed: asset.directCorsAllowed,
        requiresGeneration: asset.requiresGeneration,
        licenseLabel: asset.licenseLabel,
        verifiedAt: asset.verifiedAt,
        ...(asset.downloadUrl !== undefined ? { downloadUrl: asset.downloadUrl } : {}),
        ...(asset.estimatedSizeBytes !== undefined
          ? { estimatedSizeBytes: asset.estimatedSizeBytes }
          : {}),
      })),
      dedupeKey: sample.dedupeKey,
      verifiedAt: sample.verifiedAt,
      expiresAt,
    });
    expect(mapped).not.toHaveProperty("_id");
    expect(mapped).not.toHaveProperty("__v");
    expect(mapped.expiresAt).toBe(expiresAt.toISOString());

    const seeded = toCatalogEntry({
      _id: new mongoose.Types.ObjectId(),
      catalogId: sample.catalogId,
      source: sample.source,
      externalId: sample.externalId,
      title: sample.title,
      normalizedTitle: sample.normalizedTitle,
      authors: [...sample.authors],
      languages: [...sample.languages],
      subjects: [...sample.subjects],
      licenseStatus: sample.licenseStatus,
      attributionUrl: sample.attributionUrl,
      assets: sample.assets.map((asset) => ({
        assetId: asset.assetId,
        format: asset.format,
        mimeType: asset.mimeType,
        deliveryMode: asset.deliveryMode,
        directCorsAllowed: asset.directCorsAllowed,
        requiresGeneration: asset.requiresGeneration,
        licenseLabel: asset.licenseLabel,
        verifiedAt: asset.verifiedAt,
      })),
      dedupeKey: sample.dedupeKey,
      verifiedAt: sample.verifiedAt,
      expiresAt: null,
    });
    expect(seeded.expiresAt).toBeNull();
  });

  it("round-trips book sourceType and catalogProvenance in toBookRecord", () => {
    const now = new Date("2026-12-28T00:00:00.000Z");
    const provenance = {
      catalogId: "gutenberg:1342",
      source: "gutenberg" as const,
      externalId: "1342",
      assetId: "epub-1342",
      licenseStatus: "public_domain" as const,
      attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      originalFilename: "pride-and-prejudice.epub",
      sha256: "c".repeat(64),
      importedAt: "2026-12-28T00:00:00.000Z",
    };

    const record = toBookRecord({
      publicId: "book-1",
      ownerId: "user-1",
      title: "Pride and Prejudice",
      authors: ["Austen, Jane"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: now }],
      sourceType: "open_catalog",
      catalogProvenance: provenance,
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      schemaVersion: 1,
    });

    expect(record.sourceType).toBe("open_catalog");
    expect(record.catalogProvenance).toEqual(provenance);
    expect(record.sources).toEqual([{ kind: "web_upload", importedAt: now }]);
  });
});

describe("MongoBookRepository & catalog ownership lookup (unit)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("persists sourceType and catalogProvenance in MongoBookRepository.create", async () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    const provenance = {
      catalogId: "cat_gutenberg_1342",
      source: "gutenberg" as const,
      externalId: "1342",
      assetId: "pg-1342-epub",
      licenseStatus: "public_domain" as const,
      attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      originalFilename: "pride-and-prejudice.epub",
      sha256: "d".repeat(64),
      importedAt: now.toISOString(),
    };

    const createSpy = vi.spyOn(BookModel, "create").mockImplementation((async (
      payload: Record<string, unknown>,
    ) => ({
      toObject: () => ({ ...payload, _id: new mongoose.Types.ObjectId() }),
    })) as unknown as typeof BookModel.create);

    const repo = new MongoBookRepository();
    const created = await repo.create({
      publicId: "book-1",
      ownerId: "user-1",
      title: "Pride and Prejudice",
      authors: ["Jane Austen"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: now }],
      sourceType: "open_catalog",
      catalogProvenance: provenance,
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      schemaVersion: 1,
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    const savedPayload = createSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(savedPayload.sourceType).toBe("open_catalog");
    expect(savedPayload.catalogProvenance).toEqual(provenance);
    expect(created.sourceType).toBe("open_catalog");
    expect(created.catalogProvenance).toEqual(provenance);
  });

  it("queries non-deleted books (null or missing deletedAt) in findBookByOwnerAndCatalogId, listOwnedCatalogIds, and listOwnedBooksForMatching", async () => {
    const execFindOne = vi.fn(async () => null);
    const leanFindOne = vi.fn(() => ({ exec: execFindOne }));
    const findOneSpy = vi
      .spyOn(BookModel, "findOne")
      .mockReturnValue({ lean: leanFindOne } as unknown as ReturnType<typeof BookModel.findOne>);

    await findBookByOwnerAndCatalogId("user-1", "cat_gutenberg_1342");
    expect(findOneSpy).toHaveBeenCalledWith({
      ownerId: "user-1",
      "catalogProvenance.catalogId": "cat_gutenberg_1342",
      $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
    });

    const execFind = vi.fn(async () => [
      {
        publicId: "book-1",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "en",
        deletedAt: null,
        catalogProvenance: {
          catalogId: "cat_gutenberg_1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
      {
        publicId: "book-2",
        title: "Moby-Dick",
        authors: ["Herman Melville"],
      },
    ]);
    const leanFind = vi.fn(() => ({ exec: execFind }));
    const limitFind = vi.fn(() => ({ lean: leanFind }));
    const findSpy = vi
      .spyOn(BookModel, "find")
      .mockReturnValue({ limit: limitFind } as unknown as ReturnType<typeof BookModel.find>);

    const ids = await listOwnedCatalogIds("user-1");
    expect(ids).toEqual(["cat_gutenberg_1342"]);
    expect(limitFind).toHaveBeenCalledWith(5000);
    expect(findSpy).toHaveBeenCalledWith(
      {
        ownerId: "user-1",
        "catalogProvenance.catalogId": { $type: "string" },
        $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
      },
      { "catalogProvenance.catalogId": 1 },
    );

    const candidates = await listOwnedBooksForMatching("user-1", 25000);
    expect(limitFind).toHaveBeenLastCalledWith(10000);
    expect(candidates).toEqual([
      {
        publicId: "book-1",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "en",
        deletedAt: null,
        catalogProvenance: {
          catalogId: "cat_gutenberg_1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
      {
        publicId: "book-2",
        title: "Moby-Dick",
        authors: ["Herman Melville"],
      },
    ]);
    expect(findSpy).toHaveBeenLastCalledWith(
      {
        ownerId: "user-1",
        $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
      },
      {
        publicId: 1,
        title: 1,
        authors: 1,
        language: 1,
        deletedAt: 1,
        catalogProvenance: 1,
      },
    );
  });

  it("clamps querySuggestions limit to 100 (C2C-09)", async () => {
    const exec = vi.fn(async () => []);
    const lean = vi.fn(() => ({ exec }));
    const limit = vi.fn(() => ({ lean }));
    const sort = vi.fn(() => ({ limit }));
    vi.spyOn(CatalogEntryModel, "find").mockReturnValue({ sort } as never);

    const repo = new MongoCatalogEntryRepository();
    await repo.querySuggestions({ limit: 9999 }, new Date("2026-12-31T00:00:00.000Z"));
    expect(limit).toHaveBeenCalledWith(100);

    await repo.querySuggestions({ limit: -5 }, new Date("2026-12-31T00:00:00.000Z"));
    expect(limit).toHaveBeenLastCalledWith(20);
  });

  it("prevents cold-start rate-limit bypass on E11000 race and guards recordFailure against concurrent recordSuccess (C2C-06)", async () => {
    const t0 = new Date("2026-12-31T00:00:00.000Z");
    const repo = new MongoCatalogProviderStateRepository();

    interface ProviderStateSnapshot {
      provider: string;
      windowStart: Date;
      requestCount: number;
      consecutiveFailures: number;
      circuitState: "closed" | "open" | "half_open";
      openUntil: Date | null;
    }
    let stateDoc: ProviderStateSnapshot | null = null;

    // Cold-start simulation: two racers both see null doc, one wins create(), second gets E11000
    // and retries through Case 2 where limit = 1 rejects it cleanly.
    const createSpy = vi.spyOn(CatalogProviderStateModel, "create").mockImplementation((async (
      doc: ProviderStateSnapshot,
    ) => {
      if (stateDoc !== null) {
        throw { code: 11000 };
      }
      stateDoc = { ...doc };
      return stateDoc;
    }) as unknown as typeof CatalogProviderStateModel.create);

    vi.spyOn(CatalogProviderStateModel, "findOne").mockImplementation((() => ({
      lean: () => ({ exec: async () => (stateDoc === null ? null : { ...stateDoc }) }),
    })) as never);

    vi.spyOn(CatalogProviderStateModel, "findOneAndUpdate").mockImplementation(((
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown>; $inc?: Record<string, number> },
    ) => ({
      lean: () => ({
        exec: async () => {
          if (stateDoc === null) {
            return null;
          }
          if (filter.windowStart && typeof filter.windowStart === "object") {
            const ws = filter.windowStart as { $lte?: Date; $gt?: Date };
            if (ws.$lte && stateDoc.windowStart > ws.$lte) return null;
            if (ws.$gt && stateDoc.windowStart <= ws.$gt) return null;
          }
          if (filter.requestCount && typeof filter.requestCount === "object") {
            const rc = filter.requestCount as { $lt?: number };
            if (rc.$lt !== undefined && stateDoc.requestCount >= rc.$lt) return null;
          }
          if (update.$set) {
            Object.assign(stateDoc, update.$set);
          }
          if (update.$inc?.requestCount) {
            stateDoc.requestCount += update.$inc.requestCount;
          }
          return { ...stateDoc };
        },
      }),
    })) as never);

    // Force loser to throw E11000 on create after winner populates stateDoc.
    const r1 = await repo.consumeRateLimit("gutenberg", 10_000, 1, t0);
    expect(r1).toMatchObject({ allowed: true, remaining: 0 });
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Simulate a concurrent cold-start caller whose initial findOne returned null before r1 created.
    const origFindOne = CatalogProviderStateModel.findOne;
    vi.spyOn(CatalogProviderStateModel, "findOne").mockImplementationOnce((() => ({
      lean: () => ({ exec: async () => null }),
    })) as never);
    const r2 = await repo.consumeRateLimit("gutenberg", 10_000, 1, t0);
    expect(r2).toMatchObject({ allowed: false, remaining: 0 });
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(origFindOne).toBeDefined();

    // Circuit-breaker race: recordSuccess resets circuit between $inc and updateOne.
    vi.restoreAllMocks();
    const afterSuccess = {
      provider: "doab",
      windowStart: t0,
      requestCount: 0,
      consecutiveFailures: 0,
      circuitState: "closed" as const,
      openUntil: null,
    };
    vi.spyOn(CatalogProviderStateModel, "findOneAndUpdate").mockReturnValueOnce({
      lean: () => ({
        exec: async () => ({
          ...afterSuccess,
          consecutiveFailures: 3,
          circuitState: "closed" as const,
        }),
      }),
    } as never);
    const updateOneSpy = vi.spyOn(CatalogProviderStateModel, "updateOne").mockReturnValueOnce({
      exec: async () => ({ matchedCount: 0, modifiedCount: 0 }),
    } as never);
    vi.spyOn(CatalogProviderStateModel, "findOne").mockReturnValueOnce({
      lean: () => ({ exec: async () => afterSuccess }),
    } as never);

    const failureRes = await repo.recordFailure("doab", 3, 5000, t0);
    expect(updateOneSpy).toHaveBeenCalledWith(
      {
        provider: "doab",
        $or: [{ circuitState: "half_open" }, { consecutiveFailures: { $gte: 3 } }],
      },
      {
        $set: {
          circuitState: "open",
          openUntil: new Date(t0.getTime() + 5000),
        },
      },
    );
    expect(failureRes).toEqual({
      circuitState: "closed",
      openUntil: null,
      consecutiveFailures: 0,
    });

    // Half-open race: guard requires circuitState === "half_open".
    vi.spyOn(CatalogProviderStateModel, "findOneAndUpdate").mockReturnValueOnce({
      lean: () => ({
        exec: async () => ({
          ...afterSuccess,
          consecutiveFailures: 1,
          circuitState: "half_open" as const,
        }),
      }),
    } as never);
    const halfOpenUpdateSpy = vi.spyOn(CatalogProviderStateModel, "updateOne").mockReturnValueOnce({
      exec: async () => ({ matchedCount: 0, modifiedCount: 0 }),
    } as never);
    vi.spyOn(CatalogProviderStateModel, "findOne").mockReturnValueOnce({
      lean: () => ({ exec: async () => afterSuccess }),
    } as never);

    const halfOpenRes = await repo.recordFailure("doab", 3, 5000, t0);
    expect(halfOpenUpdateSpy).toHaveBeenCalledWith(
      { provider: "doab", circuitState: "half_open" },
      {
        $set: {
          circuitState: "open",
          openUntil: new Date(t0.getTime() + 5000),
        },
      },
    );
    expect(halfOpenRes.circuitState).toBe("closed");
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;
const describeIntegration = mongoUri ? describe : describe.skip;

describeIntegration("Open Catalog persistence integration (mongo:7)", () => {
  const entryRepo = new MongoCatalogEntryRepository();
  const cacheRepo = new MongoCatalogQueryCacheRepository();
  const stateRepo = new MongoCatalogProviderStateRepository();

  beforeAll(async () => {
    if (!mongoUri) throw new Error("TEST_MONGODB_URI is required");
    await connectDatabase(mongoUri);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await CatalogEntryModel.deleteMany({}).exec();
    await CatalogQueryCacheModel.deleteMany({}).exec();
    await CatalogProviderStateModel.deleteMany({}).exec();
    await BookModel.deleteMany({}).exec();
  });

  it("runs migration 0008 idempotently twice", async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error("Missing Mongo connection db");

    const first = await runMigrations({
      db,
      migrations: [migration0008OpenCatalogIndexes],
      operatorRef: "test-1",
    });
    expect(first.applied).toEqual(["0008_open_catalog_indexes"]);

    const second = await runMigrations({
      db,
      migrations: [migration0008OpenCatalogIndexes],
      operatorRef: "test-2",
    });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(["0008_open_catalog_indexes"]);
  });

  it("upserts catalog entries idempotently and filters/sorts suggestions with TTL exclusion", async () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    const seeded = makeSampleEntry({
      catalogId: "gutenberg:1",
      externalId: "1",
      popularityScore: 50,
      expiresAt: null,
    });
    const popular = makeSampleEntry({
      catalogId: "gutenberg:2",
      externalId: "2",
      title: "Moby-Dick",
      normalizedTitle: "moby dick",
      subjects: ["fiction", "adventure"],
      popularityScore: 95,
      publicationYear: 1851,
      expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    });
    const expired = makeSampleEntry({
      catalogId: "gutenberg:3",
      externalId: "3",
      title: "Expired Entry",
      normalizedTitle: "expired entry",
      popularityScore: 999,
      expiresAt: new Date(now.getTime() - 1000).toISOString(),
    });

    await entryRepo.upsertMany([seeded, popular, expired]);
    await entryRepo.upsertMany([{ ...seeded, popularityScore: 60 }]);

    const count = await CatalogEntryModel.countDocuments({}).exec();
    expect(count).toBe(3);

    const suggestions = await entryRepo.querySuggestions(
      { languages: ["en"], topics: ["fiction"], sort: "popular", limit: 10 },
      now,
    );
    expect(suggestions.map((e) => e.catalogId)).toEqual(["gutenberg:2", "gutenberg:1"]);

    expect(await entryRepo.findByCatalogId("gutenberg:3", now)).toBeNull();
    expect(await entryRepo.findByCatalogId("gutenberg:1", now)).not.toBeNull();
  });

  it("caches query payloads and expires stale entries", async () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    expect(await cacheRepo.get("missing", now)).toBeNull();

    await cacheRepo.set("k1", { ids: ["gutenberg:1"] }, new Date(now.getTime() + 5000), now);
    expect(await cacheRepo.get("k1", now)).toEqual({ ids: ["gutenberg:1"] });
    expect(await cacheRepo.get("k1", new Date(now.getTime() + 6000))).toBeNull();
  });

  it("enforces atomic sliding-window rate limits and circuit breaker transitions", async () => {
    const t0 = new Date("2026-12-28T12:00:00.000Z");

    const r1 = await stateRepo.consumeRateLimit("gutenberg", 10_000, 2, t0);
    expect(r1).toMatchObject({ allowed: true, remaining: 1 });
    const r2 = await stateRepo.consumeRateLimit("gutenberg", 10_000, 2, t0);
    expect(r2).toMatchObject({ allowed: true, remaining: 0 });
    const r3 = await stateRepo.consumeRateLimit("gutenberg", 10_000, 2, t0);
    expect(r3).toMatchObject({ allowed: false, remaining: 0 });

    const rolled = await stateRepo.consumeRateLimit(
      "gutenberg",
      10_000,
      2,
      new Date(t0.getTime() + 10_001),
    );
    expect(rolled).toMatchObject({ allowed: true, remaining: 1 });

    // Circuit breaker: closed -> open -> half_open -> closed
    expect((await stateRepo.getCircuitState("doab", t0)).circuitState).toBe("closed");
    const f1 = await stateRepo.recordFailure("doab", 2, 5000, t0);
    expect(f1.circuitState).toBe("closed");
    const f2 = await stateRepo.recordFailure("doab", 2, 5000, t0);
    expect(f2.circuitState).toBe("open");
    expect((await stateRepo.getCircuitState("doab", t0)).circuitState).toBe("open");
    expect(
      (await stateRepo.getCircuitState("doab", new Date(t0.getTime() + 5001))).circuitState,
    ).toBe("half_open");
    await stateRepo.recordSuccess("doab", new Date(t0.getTime() + 6000));
    expect(
      (await stateRepo.getCircuitState("doab", new Date(t0.getTime() + 6000))).circuitState,
    ).toBe("closed");
  });

  it("looks up owned catalog books via findBookByOwnerAndCatalogId and listOwnedCatalogIds", async () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    await BookModel.create({
      publicId: randomUUID(),
      ownerId: "user-1",
      title: "Pride and Prejudice",
      authors: ["Austen, Jane"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: now }],
      sourceType: "open_catalog",
      catalogProvenance: {
        catalogId: "gutenberg:1342",
        source: "gutenberg",
        externalId: "1342",
        assetId: "epub-1342",
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/1342",
        originalFilename: "pride-and-prejudice.epub",
        sha256: "d".repeat(64),
        importedAt: now.toISOString(),
      },
      status: "want_to_read",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      schemaVersion: 1,
    });

    const found = await findBookByOwnerAndCatalogId("user-1", "gutenberg:1342");
    expect(found?.catalogProvenance?.catalogId).toBe("gutenberg:1342");
    expect(await findBookByOwnerAndCatalogId("user-2", "gutenberg:1342")).toBeNull();
    expect(await listOwnedCatalogIds("user-1", ["gutenberg:1342", "gutenberg:999"])).toEqual([
      "gutenberg:1342",
    ]);
  });
});
