import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly sparse?: boolean;
  readonly name: string;
}> = [
  {
    collection: "reviews",
    key: { publicId: 1 },
    unique: true,
    name: "publicId_1",
  },
  {
    collection: "reviews",
    key: { ownerId: 1, bookId: 1 },
    unique: true,
    name: "uniq_reviews_owner_book",
  },
  {
    collection: "export_jobs",
    key: { publicId: 1 },
    unique: true,
    name: "publicId_1",
  },
  {
    collection: "export_jobs",
    key: { ownerId: 1, createdAt: -1 },
    name: "idx_export_jobs_owner_created_at",
  },
  {
    collection: "export_jobs",
    key: { ownerId: 1, publicId: 1 },
    unique: true,
    name: "uniq_export_jobs_owner_public_id",
  },
  {
    collection: "deletion_jobs",
    key: { publicId: 1 },
    unique: true,
    name: "publicId_1",
  },
  {
    collection: "deletion_jobs",
    key: { accountId: 1, state: 1 },
    name: "idx_deletion_jobs_account_state",
  },
  {
    collection: "deletion_jobs",
    key: { state: 1, updatedAt: 1 },
    name: "idx_deletion_jobs_state_updated_at",
  },
  {
    collection: "deletion_jobs",
    key: { resumeTokenHash: 1 },
    sparse: true,
    name: "idx_deletion_jobs_resume_token_hash",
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

export const migration0007Phase7Indexes: MigrationDefinition = {
  id: "0007_phase7_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0007_phase7_indexes",
    indexes: REQUIRED_INDEXES,
  }),

  async up(db: MongoDb): Promise<void> {
    for (const indexSpec of REQUIRED_INDEXES) {
      const options: {
        name: string;
        unique?: boolean;
        sparse?: boolean;
      } = { name: indexSpec.name };
      if (indexSpec.unique === true) {
        options.unique = true;
      }
      if (indexSpec.sparse === true) {
        options.sparse = true;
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
        return keyMatches && uniqueMatches && sparseMatches;
      });
      if (matched === undefined) {
        throw new Error(
          `Missing required index ${indexSpec.name} on collection ${indexSpec.collection}`,
        );
      }
    }
  },
};
