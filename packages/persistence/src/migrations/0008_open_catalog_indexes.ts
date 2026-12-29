import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly sparse?: boolean;
  readonly expireAfterSeconds?: number;
  readonly partialFilterExpression?: Readonly<Record<string, unknown>>;
  readonly name: string;
}> = [
  {
    collection: "catalog_entries",
    key: { source: 1, externalId: 1 },
    unique: true,
    name: "uniq_catalog_entries_source_external_id",
  },
  {
    collection: "catalog_entries",
    key: { catalogId: 1 },
    unique: true,
    name: "uniq_catalog_entries_catalog_id",
  },
  {
    collection: "catalog_entries",
    key: { languages: 1, popularityScore: -1 },
    name: "idx_catalog_entries_lang_pop",
  },
  {
    collection: "catalog_entries",
    key: { subjects: 1, popularityScore: -1 },
    name: "idx_catalog_entries_subj_pop",
  },
  {
    collection: "catalog_entries",
    key: { dedupeKey: 1 },
    name: "idx_catalog_entries_dedupe_key",
  },
  {
    collection: "catalog_entries",
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    partialFilterExpression: { expiresAt: { $type: "date" } },
    name: "ttl_catalog_entries_expires_at",
  },
  {
    collection: "catalog_query_cache",
    key: { cacheKey: 1 },
    unique: true,
    name: "uniq_catalog_query_cache_key",
  },
  {
    collection: "catalog_query_cache",
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    name: "ttl_catalog_query_cache_expires_at",
  },
  {
    collection: "catalog_provider_state",
    key: { provider: 1 },
    unique: true,
    name: "uniq_catalog_provider_state_provider",
  },
  {
    collection: "books",
    key: { ownerId: 1, "catalogProvenance.catalogId": 1 },
    sparse: true,
    name: "idx_books_owner_catalog_id",
  },
];

function keysMatch(
  actual: Readonly<Record<string, unknown>>,
  expected: Readonly<Record<string, 1 | -1>>,
): boolean {
  const actualEntries = Object.entries(actual);
  const expectedEntries = Object.entries(expected);
  if (actualEntries.length !== expectedEntries.length) {
    return false;
  }
  return expectedEntries.every(([key, dir]) => actual[key] === dir);
}

export const migration0008OpenCatalogIndexes: MigrationDefinition = {
  id: "0008_open_catalog_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0008_open_catalog_indexes",
    indexes: REQUIRED_INDEXES,
  }),

  async up(db: MongoDb): Promise<void> {
    const catalogCollection = db.collection("catalog_entries");
    const existingIndexes = await catalogCollection.indexes().catch(() => []);
    if (existingIndexes.some((idx) => idx.name === "idx_catalog_entries_lang_subj_pop")) {
      await catalogCollection.dropIndex("idx_catalog_entries_lang_subj_pop");
    }

    for (const indexSpec of REQUIRED_INDEXES) {
      const options: {
        name: string;
        unique?: boolean;
        sparse?: boolean;
        expireAfterSeconds?: number;
        partialFilterExpression?: Record<string, unknown>;
      } = { name: indexSpec.name };
      if (indexSpec.unique === true) {
        options.unique = true;
      }
      if (indexSpec.sparse === true) {
        options.sparse = true;
      }
      if (indexSpec.expireAfterSeconds !== undefined) {
        options.expireAfterSeconds = indexSpec.expireAfterSeconds;
      }
      if (indexSpec.partialFilterExpression !== undefined) {
        options.partialFilterExpression = { ...indexSpec.partialFilterExpression };
      }
      await db.collection(indexSpec.collection).createIndex(indexSpec.key, options);
    }
  },

  async verify(db: MongoDb): Promise<void> {
    for (const indexSpec of REQUIRED_INDEXES) {
      const existing = await db.collection(indexSpec.collection).indexes();
      const matched = existing.find((idx) => {
        const keyMatches = keysMatch(idx.key as Record<string, unknown>, indexSpec.key);
        const uniqueMatches = indexSpec.unique === true ? idx.unique === true : true;
        const sparseMatches =
          indexSpec.sparse === true ? (idx as { sparse?: unknown }).sparse === true : true;
        const ttlMatches =
          indexSpec.expireAfterSeconds !== undefined
            ? (idx as { expireAfterSeconds?: unknown }).expireAfterSeconds ===
              indexSpec.expireAfterSeconds
            : true;
        return keyMatches && uniqueMatches && sparseMatches && ttlMatches;
      });
      if (matched === undefined) {
        throw new Error(
          `Missing required index ${indexSpec.name} on collection ${indexSpec.collection}`,
        );
      }
    }
  },
};
