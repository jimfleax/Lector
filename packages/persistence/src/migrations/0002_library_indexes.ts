import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly name: string;
}> = [
  {
    collection: "books",
    key: { ownerId: 1, updatedAt: -1 },
    name: "idx_books_owner_updated",
  },
  {
    collection: "books",
    key: { ownerId: 1, publicId: 1 },
    unique: true,
    name: "uniq_books_owner_public_id",
  },
  {
    collection: "book_preferences",
    key: { ownerId: 1, bookId: 1 },
    unique: true,
    name: "uniq_book_prefs_owner_book",
  },
  {
    collection: "collections",
    key: { ownerId: 1, updatedAt: -1 },
    name: "idx_collections_owner_updated",
  },
  {
    collection: "collections",
    key: { ownerId: 1, publicId: 1 },
    unique: true,
    name: "uniq_collections_owner_public_id",
  },
  {
    collection: "collection_memberships",
    key: { ownerId: 1, collectionId: 1, bookId: 1 },
    unique: true,
    name: "uniq_memberships_owner_collection_book",
  },
  {
    collection: "collection_memberships",
    key: { ownerId: 1, bookId: 1 },
    name: "idx_memberships_owner_book",
  },
  {
    collection: "reading_progress",
    key: { ownerId: 1, bookId: 1 },
    unique: true,
    name: "uniq_progress_owner_book",
  },
  {
    collection: "reading_progress",
    key: { ownerId: 1, lastReadAt: -1 },
    name: "idx_progress_owner_last_read",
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

export const migration0002LibraryIndexes: MigrationDefinition = {
  id: "0002_library_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0002_library_indexes",
    indexes: REQUIRED_INDEXES,
  }),

  async up(db: MongoDb): Promise<void> {
    for (const indexSpec of REQUIRED_INDEXES) {
      const options: { name: string; unique?: boolean } = { name: indexSpec.name };
      if (indexSpec.unique === true) {
        options.unique = true;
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
        return keyMatches && uniqueMatches;
      });
      if (matched === undefined) {
        throw new Error(
          `Missing required index ${indexSpec.name} on collection ${indexSpec.collection}`,
        );
      }
    }
  },
};
