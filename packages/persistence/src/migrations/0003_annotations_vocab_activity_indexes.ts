import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly name: string;
}> = [
  {
    collection: "annotations",
    key: { ownerId: 1, publicId: 1 },
    unique: true,
    name: "uniq_annotations_owner_public_id",
  },
  {
    collection: "annotations",
    key: { ownerId: 1, bookId: 1, updatedAt: -1 },
    name: "idx_annotations_owner_book_updated",
  },
  {
    collection: "annotations",
    key: { ownerId: 1, updatedAt: -1, publicId: -1 },
    name: "idx_annotations_owner_updated_public",
  },
  {
    collection: "annotations",
    key: { ownerId: 1, revision: 1 },
    name: "idx_annotations_owner_revision",
  },
  {
    collection: "vocabulary_entries",
    key: { ownerId: 1, publicId: 1 },
    unique: true,
    name: "uniq_vocab_owner_public_id",
  },
  {
    collection: "vocabulary_entries",
    key: { ownerId: 1, normalizedTerm: 1 },
    name: "idx_vocab_owner_normalized_term",
  },
  {
    collection: "vocabulary_entries",
    key: { ownerId: 1, createdAt: -1, publicId: -1 },
    name: "idx_vocab_owner_created_public",
  },
  {
    collection: "vocabulary_entries",
    key: { ownerId: 1, updatedAt: -1, revision: 1 },
    name: "idx_vocab_owner_updated_revision",
  },
  {
    collection: "reading_sessions",
    key: { ownerId: 1, publicId: 1 },
    unique: true,
    name: "uniq_sessions_owner_public_id",
  },
  {
    collection: "reading_sessions",
    key: { ownerId: 1, startedAt: -1, publicId: -1 },
    name: "idx_sessions_owner_started_public",
  },
  {
    collection: "reading_sessions",
    key: { ownerId: 1, bookId: 1, startedAt: -1 },
    name: "idx_sessions_owner_book_started",
  },
  {
    collection: "reading_goals",
    key: { ownerId: 1 },
    unique: true,
    name: "uniq_reading_goals_owner",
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

export const migration0003AnnotationsVocabActivityIndexes: MigrationDefinition = {
  id: "0003_annotations_vocab_activity_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0003_annotations_vocab_activity_indexes",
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
