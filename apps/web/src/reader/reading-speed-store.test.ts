import { describe, expect, it } from "vitest";
import {
  clearAllReadingSpeed,
  clearBookReadingSpeed,
  readAllBookReadingSpeeds,
  readBookReadingSpeed,
  readGlobalReadingSpeedWpm,
  writeBookReadingSpeed,
  writeGlobalReadingSpeedWpm,
} from "./reading-speed-store.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe("reading-speed-store", () => {
  it("persists and loads per-book snapshots and global baseline WPM scoped by account", () => {
    const storage = createMemoryStorage();
    const snapshot = {
      emaWpm: 274.5,
      recentWpms: [260, 270, 280, 290],
      sampleCount: 4,
      globalBaselineWpm: 265,
      updatedAt: "2026-12-29T10:00:00.000Z",
    };

    expect(readBookReadingSpeed("book-1", "acct-a", storage)).toBeNull();
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBeNull();

    writeBookReadingSpeed("book-1", snapshot, "acct-a", storage);
    writeGlobalReadingSpeedWpm(268, "acct-a", storage);

    expect(readBookReadingSpeed("book-1", "acct-a", storage)).toEqual(snapshot);
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBe(268);

    // Account isolation
    expect(readBookReadingSpeed("book-1", "acct-b", storage)).toBeNull();
    expect(readGlobalReadingSpeedWpm("acct-b", storage)).toBeNull();

    clearBookReadingSpeed("book-1", "acct-a", storage);
    expect(readBookReadingSpeed("book-1", "acct-a", storage)).toBeNull();
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBe(268);

    clearAllReadingSpeed("acct-a", storage);
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBeNull();
  });

  it("rejects out-of-bounds WPM and corrupt storage gracefully", () => {
    const storage = createMemoryStorage();
    writeGlobalReadingSpeedWpm(10, "acct-a", storage);
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBeNull();
    writeGlobalReadingSpeedWpm(2000, "acct-a", storage);
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBeNull();

    storage.setItem("lector:reading-speed:v1:acct-a", "{not-valid-json");
    expect(readBookReadingSpeed("book-1", "acct-a", storage)).toBeNull();
    expect(readGlobalReadingSpeedWpm("acct-a", storage)).toBeNull();
    expect(readAllBookReadingSpeeds("acct-a", storage)).toEqual({});
  });

  it("returns all stored per-book reading speed snapshots via readAllBookReadingSpeeds", () => {
    const storage = createMemoryStorage();
    const s1 = {
      emaWpm: 252,
      recentWpms: [248, 256],
      sampleCount: 5,
      globalBaselineWpm: 250,
      updatedAt: "2026-12-29T10:00:00.000Z",
    };
    const s2 = {
      emaWpm: 305,
      recentWpms: [300, 310],
      sampleCount: 3,
      globalBaselineWpm: 260,
      updatedAt: "2026-12-29T11:00:00.000Z",
    };
    writeBookReadingSpeed("book-1", s1, "acct-a", storage);
    writeBookReadingSpeed("book-2", s2, "acct-a", storage);

    expect(readAllBookReadingSpeeds("acct-a", storage)).toEqual({
      "book-1": s1,
      "book-2": s2,
    });
    expect(readAllBookReadingSpeeds("acct-b", storage)).toEqual({});
  });
});
