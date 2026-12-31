import type { MigrationDefinition, MongoDb } from "./types.js";

const INDEX_SPECS = [
  {
    collection: "catalog_import_receipts",
    key: { ownerId: 1, operationId: 1 } as const,
    unique: true,
    name: "uniq_catalog_import_receipts_owner_operation_id",
  },
  {
    collection: "books",
    key: { deletedAt: 1 } as const,
    partialFilterExpression: { deletedAt: { $type: "date" } },
    name: "idx_books_deleted_at_partial",
  },
  {
    collection: "collections",
    key: { deletedAt: 1 } as const,
    partialFilterExpression: { deletedAt: { $type: "date" } },
    name: "idx_collections_deleted_at_partial",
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

export const migration0012CatalogReceiptsAndTombstoneIndexes: MigrationDefinition = {
  id: "0012_catalog_receipts_and_tombstone_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0012_catalog_receipts_and_tombstone_indexes",
    indexes: INDEX_SPECS,
  }),

  async up(db: MongoDb): Promise<void> {
    await db.collection(INDEX_SPECS[0].collection).createIndex(INDEX_SPECS[0].key, {
      name: INDEX_SPECS[0].name,
      unique: INDEX_SPECS[0].unique,
    });
    await db.collection(INDEX_SPECS[1].collection).createIndex(INDEX_SPECS[1].key, {
      name: INDEX_SPECS[1].name,
      partialFilterExpression: INDEX_SPECS[1].partialFilterExpression,
    });
    await db.collection(INDEX_SPECS[2].collection).createIndex(INDEX_SPECS[2].key, {
      name: INDEX_SPECS[2].name,
      partialFilterExpression: INDEX_SPECS[2].partialFilterExpression,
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
