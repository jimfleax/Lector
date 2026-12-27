import type { MigrationDefinition, MongoDb } from "./types.js";

const REQUIRED_INDEXES: ReadonlyArray<{
  readonly collection: string;
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly unique?: boolean;
  readonly name: string;
}> = [
  { collection: "users", key: { publicId: 1 }, unique: true, name: "publicId_1" },
  {
    collection: "external_identities",
    key: { provider: 1, providerSubject: 1 },
    unique: true,
    name: "uniq_provider_subject",
  },
  { collection: "external_identities", key: { userId: 1 }, name: "userId_1" },
  { collection: "sessions", key: { publicId: 1 }, unique: true, name: "publicId_1" },
  { collection: "sessions", key: { tokenHash: 1 }, unique: true, name: "tokenHash_1" },
  {
    collection: "sessions",
    key: { userId: 1, expiresAt: 1 },
    name: "idx_sessions_user_expires",
  },
  { collection: "migration_history", key: { migrationId: 1 }, unique: true, name: "migrationId_1" },
  { collection: "migration_locks", key: { lockId: 1 }, unique: true, name: "lockId_1" },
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

export const migration0001IdentityIndexes: MigrationDefinition = {
  id: "0001_identity_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0001_identity_indexes",
    indexes: REQUIRED_INDEXES,
    backfill: {
      collection: "users",
      fields: ["schemaVersion", "interests", "preferences", "eligibility"],
    },
  }),

  async up(db: MongoDb): Promise<void> {
    for (const indexSpec of REQUIRED_INDEXES) {
      const options: { name: string; unique?: boolean } = { name: indexSpec.name };
      if (indexSpec.unique === true) {
        options.unique = true;
      }
      await db.collection(indexSpec.collection).createIndex(indexSpec.key, options);
    }

    const users = db.collection("users");
    await users.updateMany({ schemaVersion: { $exists: false } }, { $set: { schemaVersion: 1 } });
    await users.updateMany({ interests: { $exists: false } }, { $set: { interests: [] } });
    await users.updateMany({ preferences: { $exists: false } }, { $set: { preferences: {} } });
    await users.updateMany({ eligibility: { $exists: false } }, { $set: { eligibility: {} } });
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
