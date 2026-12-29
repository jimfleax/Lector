import type { MigrationDefinition, MongoDb } from "./types.js";

const INDEX_SPEC = {
  collection: "books",
  key: { ownerId: 1, contentFingerprint: 1 } as const,
  unique: true,
  partialFilterExpression: {
    contentFingerprint: { $type: "string" },
    deletedAt: null,
  },
  name: "uniq_books_owner_content_fingerprint",
} as const;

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

export const migration0009BookContentFingerprintIndex: MigrationDefinition = {
  id: "0009_book_content_fingerprint_index",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0009_book_content_fingerprint_index",
    indexes: [INDEX_SPEC],
  }),

  async up(db: MongoDb): Promise<void> {
    await db.collection(INDEX_SPEC.collection).createIndex(INDEX_SPEC.key, {
      name: INDEX_SPEC.name,
      unique: INDEX_SPEC.unique,
      partialFilterExpression: INDEX_SPEC.partialFilterExpression,
    });
  },

  async verify(db: MongoDb): Promise<void> {
    const existing = await db.collection(INDEX_SPEC.collection).indexes();
    const matched = existing.find((idx) => {
      const keyMatches = keysMatch(idx.key as Record<string, unknown>, INDEX_SPEC.key);
      return keyMatches && idx.unique === true;
    });
    if (matched === undefined) {
      throw new Error(
        `Missing required index ${INDEX_SPEC.name} on collection ${INDEX_SPEC.collection}`,
      );
    }
  },
};
