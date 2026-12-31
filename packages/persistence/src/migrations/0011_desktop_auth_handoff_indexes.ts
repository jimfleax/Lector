import type { MigrationDefinition, MongoDb } from "./types.js";

const INDEX_SPECS = [
  {
    collection: "desktop_auth_handoffs",
    key: { codeHash: 1 } as const,
    unique: true,
    name: "codeHash_1",
  },
  {
    collection: "desktop_auth_handoffs",
    key: { userId: 1 } as const,
    name: "userId_1",
  },
  {
    collection: "desktop_auth_handoffs",
    key: { expiresAt: 1 } as const,
    expireAfterSeconds: 0,
    name: "ttl_desktop_auth_handoffs_expires_at",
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

export const migration0011DesktopAuthHandoffIndexes: MigrationDefinition = {
  id: "0011_desktop_auth_handoff_indexes",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0011_desktop_auth_handoff_indexes",
    indexes: INDEX_SPECS,
  }),

  async up(db: MongoDb): Promise<void> {
    const col = db.collection("desktop_auth_handoffs");
    await col.createIndex(INDEX_SPECS[0].key, {
      name: INDEX_SPECS[0].name,
      unique: INDEX_SPECS[0].unique,
    });
    await col.createIndex(INDEX_SPECS[1].key, {
      name: INDEX_SPECS[1].name,
    });
    await col.createIndex(INDEX_SPECS[2].key, {
      name: INDEX_SPECS[2].name,
      expireAfterSeconds: INDEX_SPECS[2].expireAfterSeconds,
    });
  },

  async verify(db: MongoDb): Promise<void> {
    const existing = await db.collection("desktop_auth_handoffs").indexes();
    for (const spec of INDEX_SPECS) {
      const matched = existing.find((idx) => {
        if (!keysMatch(idx.key as Record<string, unknown>, spec.key)) {
          return false;
        }
        if ("unique" in spec && spec.unique === true && idx.unique !== true) {
          return false;
        }
        if ("expireAfterSeconds" in spec && idx.expireAfterSeconds !== spec.expireAfterSeconds) {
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
