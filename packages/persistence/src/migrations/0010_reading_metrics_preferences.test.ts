import { describe, expect, it } from "vitest";
import { computeMigrationChecksum } from "./checksum.js";
import { migration0010ReadingMetricsPreferences } from "./0010_reading_metrics_preferences.js";
import { MIGRATIONS } from "./registry.js";
import type { MongoDb } from "./types.js";

type Doc = Record<string, unknown>;

function getPath(doc: Doc, path: string): { exists: boolean; value: unknown } {
  const parts = path.split(".");
  let current: unknown = doc;
  for (const part of parts) {
    if (current === null || typeof current !== "object" || !(part in current)) {
      return { exists: false, value: undefined };
    }
    current = (current as Doc)[part];
  }
  return { exists: true, value: current };
}

function setPath(doc: Doc, path: string, value: unknown): void {
  const parts = path.split(".");
  let current: Doc = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i] as string;
    if (part === "__proto__" || part === "constructor" || part === "prototype") {
      throw new Error(`Unsafe path segment '${part}'`);
    }
    const next = Object.hasOwn(current, part) ? current[part] : undefined;
    if (next === null || typeof next !== "object") {
      throw new Error(
        `Cannot create field '${parts[i + 1]}' in element {${part}: ${String(next)}}`,
      );
    }
    current = next as Doc;
  }
  const leaf = parts[parts.length - 1] as string;
  if (leaf === "__proto__" || leaf === "constructor" || leaf === "prototype") {
    throw new Error(`Unsafe path segment '${leaf}'`);
  }
  current[leaf] = value;
}

function unsetPath(doc: Doc, path: string): void {
  const parts = path.split(".");
  let current: Doc = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i] as string;
    if (part === "__proto__" || part === "constructor" || part === "prototype") {
      throw new Error(`Unsafe path segment '${part}'`);
    }
    const next = Object.hasOwn(current, part) ? current[part] : undefined;
    if (next === null || typeof next !== "object") {
      return;
    }
    current = next as Doc;
  }
  const leaf = parts[parts.length - 1] as string;
  if (leaf === "__proto__" || leaf === "constructor" || leaf === "prototype") {
    throw new Error(`Unsafe path segment '${leaf}'`);
  }
  delete current[leaf];
}

function isBsonType(value: unknown, type: unknown): boolean {
  if (type === "object") {
    return (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Date)
    );
  }
  if (type === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }
  if (type === "string") {
    return typeof value === "string";
  }
  return false;
}

function matchesCondition(doc: Doc, field: string, condition: unknown): boolean {
  const { exists, value } = getPath(doc, field);
  if (condition === null) {
    return !exists || value === null;
  }
  if (condition && typeof condition === "object" && !Array.isArray(condition)) {
    const ops = condition as Record<string, unknown>;
    for (const [op, operand] of Object.entries(ops)) {
      if (op === "$exists") {
        if (Boolean(operand) !== exists) return false;
      } else if (op === "$nin") {
        if (Array.isArray(operand) && operand.includes(value)) return false;
      } else if (op === "$ne") {
        if (value === operand) return false;
      } else if (op === "$lt") {
        if (typeof value !== "number" || typeof operand !== "number" || !(value < operand)) {
          return false;
        }
      } else if (op === "$gt") {
        if (typeof value !== "number" || typeof operand !== "number" || !(value > operand)) {
          return false;
        }
      } else if (op === "$type") {
        if (!exists || !isBsonType(value, operand)) return false;
      } else if (op === "$not") {
        if (matchesCondition(doc, field, operand)) return false;
      }
    }
    return true;
  }
  return value === condition;
}

function matchesFilter(doc: Doc, filter: Doc): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === "$or") {
      if (!Array.isArray(value) || !value.some((sub) => matchesFilter(doc, sub as Doc))) {
        return false;
      }
    } else if (key === "$and") {
      if (!Array.isArray(value) || !value.every((sub) => matchesFilter(doc, sub as Doc))) {
        return false;
      }
    } else if (!matchesCondition(doc, key, value)) {
      return false;
    }
  }
  return true;
}

function createFakeMongoDb(seed: Record<string, Doc[]>): {
  db: MongoDb;
  store: Record<string, Doc[]>;
} {
  const store: Record<string, Doc[]> = {};
  for (const [name, docs] of Object.entries(seed)) {
    store[name] = docs.map((d) => structuredClone(d));
  }
  const db = {
    collection(name: string) {
      let docs = store[name];
      if (!docs) {
        docs = [];
        store[name] = docs;
      }
      return {
        async updateMany(filter: Doc, update: Doc) {
          let modifiedCount = 0;
          for (const doc of docs) {
            if (!matchesFilter(doc, filter)) continue;
            if (update.$set && typeof update.$set === "object") {
              for (const [k, v] of Object.entries(update.$set as Doc)) {
                setPath(doc, k, structuredClone(v));
              }
            }
            if (update.$unset && typeof update.$unset === "object") {
              for (const k of Object.keys(update.$unset as Doc)) {
                unsetPath(doc, k);
              }
            }
            modifiedCount += 1;
          }
          return { modifiedCount };
        },
        async countDocuments(filter: Doc) {
          return docs.filter((doc) => matchesFilter(doc, filter)).length;
        },
      };
    },
  } as unknown as MongoDb;
  return { db, store };
}

describe("migration 0010_reading_metrics_preferences", () => {
  it("is registered after 0009 with a stable deterministic checksum", () => {
    const ids = MIGRATIONS.map((m) => m.id);
    const idx = ids.indexOf("0010_reading_metrics_preferences");
    expect(idx).toBeGreaterThan(0);
    expect(ids[idx - 1]).toBe("0009_book_content_fingerprint_index");
    expect(computeMigrationChecksum(migration0010ReadingMetricsPreferences.checksumSource)).toBe(
      computeMigrationChecksum(migration0010ReadingMetricsPreferences.checksumSource),
    );
  });

  it("backfills missing/invalid user preferences, sanitizes invalid readingSpeed docs, and verifies idempotently", async () => {
    const validUpdatedAt = new Date("2026-12-29T10:00:00.000Z");
    const { db, store } = createFakeMongoDb({
      users: [
        { publicId: "u-missing-prefs" },
        { publicId: "u-null-prefs", preferences: null },
        { publicId: "u-invalid-metric", preferences: { theme: "dark", progressMetric: "words" } },
        {
          publicId: "u-valid",
          preferences: { theme: "light", progressMetric: "location", readingSpeedWpm: 270 },
        },
        {
          publicId: "u-bad-wpm",
          preferences: { progressMetric: "time-left-in-book", readingSpeedWpm: 1500 },
        },
      ],
      book_preferences: [
        {
          ownerId: "u-valid",
          bookId: "b-valid",
          readingSpeed: {
            emaWpm: 265,
            recentWpms: [260, 270],
            sampleCount: 2,
            globalBaselineWpm: 250,
            updatedAt: validUpdatedAt,
          },
        },
        { ownerId: "u-valid", bookId: "b-none", fontSize: 18 },
        { ownerId: "u-valid", bookId: "b-null", readingSpeed: null },
        {
          ownerId: "u-valid",
          bookId: "b-oob",
          readingSpeed: {
            emaWpm: 1200,
            recentWpms: [1200],
            sampleCount: 1,
            globalBaselineWpm: null,
            updatedAt: validUpdatedAt,
          },
        },
        {
          ownerId: "u-valid",
          bookId: "b-missing-date",
          readingSpeed: {
            emaWpm: 250,
            recentWpms: [250],
            sampleCount: 1,
            globalBaselineWpm: null,
          },
        },
      ],
    });

    await expect(migration0010ReadingMetricsPreferences.verify(db)).rejects.toThrow();

    await migration0010ReadingMetricsPreferences.up(db);
    await expect(migration0010ReadingMetricsPreferences.verify(db)).resolves.toBeUndefined();

    const usersById = new Map((store.users ?? []).map((u) => [u.publicId, u]));
    expect(usersById.get("u-missing-prefs")?.preferences).toEqual({
      progressMetric: "percentage",
    });
    expect(usersById.get("u-null-prefs")?.preferences).toEqual({
      progressMetric: "percentage",
    });
    expect(usersById.get("u-invalid-metric")?.preferences).toEqual({
      theme: "dark",
      progressMetric: "percentage",
    });
    expect(usersById.get("u-valid")?.preferences).toEqual({
      theme: "light",
      progressMetric: "location",
      readingSpeedWpm: 270,
    });
    expect(usersById.get("u-bad-wpm")?.preferences).toEqual({
      progressMetric: "time-left-in-book",
    });

    const bookPrefsById = new Map((store.book_preferences ?? []).map((p) => [p.bookId, p]));
    expect(bookPrefsById.get("b-valid")?.readingSpeed).toEqual({
      emaWpm: 265,
      recentWpms: [260, 270],
      sampleCount: 2,
      globalBaselineWpm: 250,
      updatedAt: validUpdatedAt,
    });
    expect("readingSpeed" in (bookPrefsById.get("b-none") ?? {})).toBe(false);
    expect("readingSpeed" in (bookPrefsById.get("b-null") ?? {})).toBe(false);
    expect("readingSpeed" in (bookPrefsById.get("b-oob") ?? {})).toBe(false);
    expect("readingSpeed" in (bookPrefsById.get("b-missing-date") ?? {})).toBe(false);

    // Idempotent second run
    const snapshot = structuredClone(store);
    await migration0010ReadingMetricsPreferences.up(db);
    await expect(migration0010ReadingMetricsPreferences.verify(db)).resolves.toBeUndefined();
    expect(store).toEqual(snapshot);
  });

  it("rejects unsafe prototype-pollution path keys in fake mongo updates", async () => {
    const { db } = createFakeMongoDb({ users: [{ publicId: "u-1", preferences: {} }] });
    const col = db.collection("users") as unknown as {
      updateMany: (filter: Doc, update: Doc) => Promise<{ modifiedCount: number }>;
    };

    for (const unsafePath of [
      "__proto__.polluted",
      "preferences.__proto__",
      "constructor.prototype.polluted",
      "prototype.polluted",
    ]) {
      await expect(
        col.updateMany({ publicId: "u-1" }, { $set: { [unsafePath]: true } }),
      ).rejects.toThrow(/Unsafe path segment/);
      await expect(
        col.updateMany({ publicId: "u-1" }, { $unset: { [unsafePath]: "" } }),
      ).rejects.toThrow(/Unsafe path segment/);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
