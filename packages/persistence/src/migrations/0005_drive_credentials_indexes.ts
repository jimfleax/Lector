import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly name: string;
}> = [
  {
    collection: "drive_credentials",
    key: { userId: 1, provider: 1 },
    unique: true,
    name: "uniq_drive_credentials_user_provider",
  },
  {
    collection: "drive_credentials",
    key: { status: 1, revocationRequestedAt: 1 },
    name: "idx_drive_credentials_status_revocation_requested_at",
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

export const migration0005DriveCredentialsIndexes: MigrationDefinition = {
  id: "0005_drive_credentials_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0005_drive_credentials_indexes",
    indexes: REQUIRED_INDEXES,
  }),

  async up(db: MongoDb): Promise<void> {
    for (const indexSpec of REQUIRED_INDEXES) {
      const options: {
        name: string;
        unique?: boolean;
      } = { name: indexSpec.name };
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
