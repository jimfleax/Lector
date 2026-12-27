import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly expireAfterSeconds?: number;
  readonly name: string;
}> = [
  {
    collection: "ai_cache",
    key: { cacheKey: 1 },
    unique: true,
    name: "uniq_ai_cache_key",
  },
  {
    collection: "ai_cache",
    key: { scope: 1, ownerId: 1, cacheKey: 1 },
    name: "idx_ai_cache_scope_owner_key",
  },
  {
    collection: "ai_cache",
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    name: "ttl_ai_cache_expires_at",
  },
  {
    collection: "ai_usage",
    key: { bucketKey: 1 },
    unique: true,
    name: "uniq_ai_usage_bucket_key",
  },
  {
    collection: "ai_usage",
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    name: "ttl_ai_usage_expires_at",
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

export const migration0006AiIndexes: MigrationDefinition = {
  id: "0006_ai_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0006_ai_indexes",
    indexes: REQUIRED_INDEXES,
  }),

  async up(db: MongoDb): Promise<void> {
    for (const indexSpec of REQUIRED_INDEXES) {
      const options: {
        name: string;
        unique?: boolean;
        expireAfterSeconds?: number;
      } = { name: indexSpec.name };
      if (indexSpec.unique === true) {
        options.unique = true;
      }
      if (indexSpec.expireAfterSeconds !== undefined) {
        options.expireAfterSeconds = indexSpec.expireAfterSeconds;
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
        const ttlMatches =
          indexSpec.expireAfterSeconds !== undefined
            ? (idx as { expireAfterSeconds?: unknown }).expireAfterSeconds ===
              indexSpec.expireAfterSeconds
            : true;
        return keyMatches && uniqueMatches && ttlMatches;
      });
      if (matched === undefined) {
        throw new Error(
          `Missing required index ${indexSpec.name} on collection ${indexSpec.collection}`,
        );
      }
    }
  },
};
