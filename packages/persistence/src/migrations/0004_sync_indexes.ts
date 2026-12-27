import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly expireAfterSeconds?: number;
  readonly name: string;
}> = [
  {
    collection: "sync_receipts",
    key: { ownerId: 1, operationId: 1 },
    unique: true,
    name: "uniq_sync_receipts_owner_operation_id",
  },
  {
    collection: "sync_receipts",
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    name: "ttl_sync_receipts_expires_at",
  },
  {
    collection: "sync_conflicts",
    key: { ownerId: 1, conflictId: 1 },
    unique: true,
    name: "uniq_sync_conflicts_owner_conflict_id",
  },
  {
    collection: "sync_conflicts",
    key: { ownerId: 1, status: 1, createdAt: -1 },
    name: "idx_sync_conflicts_owner_status_created",
  },
  {
    collection: "sync_conflicts",
    key: { ownerId: 1, entityType: 1, entityPublicId: 1 },
    name: "idx_sync_conflicts_owner_entity",
  },
  {
    collection: "sync_conflicts",
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    name: "ttl_sync_conflicts_expires_at",
  },
  {
    collection: "books",
    key: { ownerId: 1, updatedAt: 1, publicId: 1 },
    name: "idx_books_owner_updated_public_asc",
  },
  {
    collection: "collections",
    key: { ownerId: 1, updatedAt: 1, publicId: 1 },
    name: "idx_collections_owner_updated_public_asc",
  },
  {
    collection: "reading_progress",
    key: { ownerId: 1, updatedAt: 1, bookId: 1 },
    name: "idx_progress_owner_updated_book_asc",
  },
  {
    collection: "reading_sessions",
    key: { ownerId: 1, updatedAt: 1, publicId: 1 },
    name: "idx_sessions_owner_updated_public_asc",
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

export const migration0004SyncIndexes: MigrationDefinition = {
  id: "0004_sync_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0004_sync_indexes",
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
