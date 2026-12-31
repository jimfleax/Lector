import type { MigrationDefinition, MongoDb } from "./types.js";

const INDEX_SPECS = [
  {
    collection: "collection_memberships",
    key: { ownerId: 1, addedAt: 1 } as const,
    name: "idx_memberships_owner_added",
  },
  {
    collection: "sync_receipts",
    key: { ownerId: 1, status: 1, appliedAt: -1 } as const,
    name: "idx_sync_receipts_owner_status_applied",
  },
  {
    collection: "vocabulary_entries",
    key: { ownerId: 1, updatedAt: 1, publicId: 1 } as const,
    name: "idx_vocab_owner_updated_public_asc",
  },
  {
    collection: "book_preferences",
    key: { ownerId: 1, updatedAt: 1, bookId: 1 } as const,
    name: "idx_book_prefs_owner_updated_book_asc",
  },
  {
    collection: "deletion_jobs",
    key: { accountId: 1 } as const,
    unique: true,
    partialFilterExpression: { state: { $in: ["pending", "in_progress"] } },
    name: "uniq_deletion_jobs_account_active",
  },
] as const;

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

function valuesDeepEqual(actual: unknown, expected: unknown): boolean {
  if (actual === expected) {
    return true;
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return (
      actual.length === expected.length &&
      expected.every((value, index) => valuesDeepEqual(actual[index], value))
    );
  }
  if (
    actual === null ||
    expected === null ||
    typeof actual !== "object" ||
    typeof expected !== "object" ||
    Array.isArray(actual) ||
    Array.isArray(expected)
  ) {
    return false;
  }
  const actualObj = actual as Record<string, unknown>;
  const expectedObj = expected as Record<string, unknown>;
  const actualKeys = Object.keys(actualObj);
  const expectedKeys = Object.keys(expectedObj);
  if (actualKeys.length !== expectedKeys.length) {
    return false;
  }
  return expectedKeys.every(
    (key) => Object.hasOwn(actualObj, key) && valuesDeepEqual(actualObj[key], expectedObj[key]),
  );
}

export const migration0013C2Indexes: MigrationDefinition = {
  id: "0013_c2_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0013_c2_indexes",
    indexes: INDEX_SPECS,
  }),

  async up(db: MongoDb): Promise<void> {
    await db.collection(INDEX_SPECS[0].collection).createIndex(INDEX_SPECS[0].key, {
      name: INDEX_SPECS[0].name,
    });
    await db.collection(INDEX_SPECS[1].collection).createIndex(INDEX_SPECS[1].key, {
      name: INDEX_SPECS[1].name,
    });
    await db.collection(INDEX_SPECS[2].collection).createIndex(INDEX_SPECS[2].key, {
      name: INDEX_SPECS[2].name,
    });
    await db.collection(INDEX_SPECS[3].collection).createIndex(INDEX_SPECS[3].key, {
      name: INDEX_SPECS[3].name,
    });
    await db.collection(INDEX_SPECS[4].collection).createIndex(INDEX_SPECS[4].key, {
      name: INDEX_SPECS[4].name,
      unique: INDEX_SPECS[4].unique,
      partialFilterExpression: INDEX_SPECS[4].partialFilterExpression,
    });
  },

  async verify(db: MongoDb): Promise<void> {
    for (const spec of INDEX_SPECS) {
      const existing = await db.collection(spec.collection).indexes();
      const matched = existing.find((idx) => {
        if (!keysMatch(idx.key as Record<string, unknown>, spec.key)) {
          return false;
        }
        if ("unique" in spec && spec.unique === true && idx.unique !== true) {
          return false;
        }
        if (
          "partialFilterExpression" in spec &&
          !valuesDeepEqual(idx.partialFilterExpression, spec.partialFilterExpression)
        ) {
          return false;
        }
        return true;
      });
      if (matched === undefined) {
        throw new Error(`Missing required index ${spec.name} on collection ${spec.collection}`);
      }
    }
  },
};
