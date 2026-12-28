import { describe, expect, it } from "vitest";
import type { BinaryMetaRecord } from "./idb-store.js";
import { planOfflineEvictions, type RetentionBookState } from "./offline-retention.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.parse("2026-12-28T12:00:00.000Z");

function makeMeta(
  publicId: string,
  daysAgoOpened: number,
  sizeBytes = 1024,
  overrides: Partial<BinaryMetaRecord> = {},
): BinaryMetaRecord {
  const openedIso = new Date(NOW_MS - daysAgoOpened * DAY_MS).toISOString();
  return {
    publicId,
    status: "downloaded",
    sizeBytes,
    verifiedAt: openedIso,
    lastOpenedAt: openedIso,
    updatedAt: openedIso,
    ...overrides,
  };
}

function makeBooks(entries: RetentionBookState[]): Map<string, RetentionBookState> {
  return new Map(entries.map((entry) => [entry.publicId, entry]));
}

describe("planOfflineEvictions", () => {
  it("never evicts currently-reading books for age or quota", () => {
    const result = planOfflineEvictions({
      metaRecords: [makeMeta("reading-1", 45, 5000)],
      booksById: makeBooks([{ publicId: "reading-1", status: "reading", hasCloudBackup: true }]),
      retentionDays: 3,
      nowMs: NOW_MS,
      requiredBytes: 10000,
      availableBytes: 100,
      safetyMarginBytes: 0,
    });

    expect(result.evictions).toEqual([]);
    expect(result.reclaimedBytes).toBe(0);
    expect(result.quotaSatisfied).toBe(false);
  });

  it("evicts stale cloud-backed non-reading books beyond retentionDays", () => {
    const result = planOfflineEvictions({
      metaRecords: [
        makeMeta("stale-finished", 4, 2000),
        makeMeta("fresh-finished", 2, 2000),
        makeMeta("stale-want", 8, 3000),
      ],
      booksById: makeBooks([
        { publicId: "stale-finished", status: "finished", hasCloudBackup: true },
        { publicId: "fresh-finished", status: "finished", hasCloudBackup: true },
        { publicId: "stale-want", status: "want_to_read", hasCloudBackup: true },
      ]),
      retentionDays: 3,
      nowMs: NOW_MS,
    });

    expect(result.evictions.map((e) => [e.publicId, e.reason])).toEqual([
      ["stale-finished", "age"],
      ["stale-want", "age"],
    ]);
    expect(result.reclaimedBytes).toBe(5000);
    expect(result.quotaSatisfied).toBe(true);
  });

  it("respects retentionDays options 7, 14, and 30", () => {
    const meta = [makeMeta("book-a", 10, 1000), makeMeta("book-b", 20, 1000)];
    const books = makeBooks([
      { publicId: "book-a", status: "finished", hasCloudBackup: true },
      { publicId: "book-b", status: "finished", hasCloudBackup: true },
    ]);

    expect(
      planOfflineEvictions({
        metaRecords: meta,
        booksById: books,
        retentionDays: 7,
        nowMs: NOW_MS,
      }).evictions.map((e) => e.publicId),
    ).toEqual(["book-a", "book-b"]);

    expect(
      planOfflineEvictions({
        metaRecords: meta,
        booksById: books,
        retentionDays: 14,
        nowMs: NOW_MS,
      }).evictions.map((e) => e.publicId),
    ).toEqual(["book-b"]);

    expect(
      planOfflineEvictions({
        metaRecords: meta,
        booksById: books,
        retentionDays: 30,
        nowMs: NOW_MS,
      }).evictions,
    ).toEqual([]);
  });

  it("protects local-only books from silent age eviction when enabled", () => {
    const result = planOfflineEvictions({
      metaRecords: [makeMeta("local-only", 40, 1500)],
      booksById: makeBooks([
        { publicId: "local-only", status: "want_to_read", hasCloudBackup: false },
      ]),
      retentionDays: 3,
      nowMs: NOW_MS,
      protectLocalOnlyFromAgeEviction: true,
    });

    expect(result.evictions).toEqual([]);
  });

  it("evicts LRU cloud-backed books before local-only books under quota pressure", () => {
    const result = planOfflineEvictions({
      metaRecords: [
        makeMeta("local-old", 20, 1000),
        makeMeta("cloud-newer", 1, 1000),
        makeMeta("cloud-older", 2, 1000),
        makeMeta("protected-id", 2, 5000),
      ],
      booksById: makeBooks([
        { publicId: "local-old", status: "want_to_read", hasCloudBackup: false },
        { publicId: "cloud-newer", status: "finished", hasCloudBackup: true },
        { publicId: "cloud-older", status: "finished", hasCloudBackup: true },
        { publicId: "protected-id", status: "finished", hasCloudBackup: true },
      ]),
      retentionDays: 30,
      nowMs: NOW_MS,
      protectedBookIds: new Set(["protected-id"]),
      requiredBytes: 2500,
      availableBytes: 1000,
      safetyMarginBytes: 0,
    });

    expect(result.evictions.map((e) => [e.publicId, e.reason])).toEqual([
      ["cloud-older", "quota"],
      ["cloud-newer", "quota"],
    ]);
    expect(result.quotaSatisfied).toBe(true);
  });
});
