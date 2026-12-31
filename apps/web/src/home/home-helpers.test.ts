import type { ActivityStatsSummary, BookRecord, VocabularyEntry } from "@lector/contracts";
import { describe, expect, it } from "vitest";
import {
  computeBookLengthWeight,
  computeHomeMetrics,
  computeProgressDotCount,
  computeShelfLengthScale,
  formatDateKeyInTimeZone,
  formatGreeting,
  formatLocalDateKey,
  getBookMonogram,
  getBookPosterPalette,
  getEmptyReadingPrompt,
  getGreetingPeriod,
  sortBooksForHome,
} from "./home-helpers.js";

const ISO_BASE = "2026-12-28T10:00:00.000Z";
const SHA = "a".repeat(64);

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: "11111111-1111-4111-8111-111111111111",
    title: "Gitanjali",
    authors: ["Rabindranath Tagore"],
    format: "epub",
    originalFileName: "gitanjali.epub",
    fileSizeBytes: 250_000,
    contentFingerprint: SHA,
    sources: [{ kind: "web_upload", importedAt: ISO_BASE }],
    status: "want_to_read",
    createdAt: ISO_BASE,
    updatedAt: ISO_BASE,
    ...overrides,
  };
}

function makeVocab(id: string, createdAt: string): VocabularyEntry {
  return {
    publicId: id,
    term: "ephemeral",
    normalizedTerm: "ephemeral",
    reviewStatus: "new",
    schemaVersion: 1,
    revision: 1,
    createdAt,
    updatedAt: createdAt,
  };
}

describe("home-helpers", () => {
  it("computes time-of-day greetings and prompts", () => {
    const morning = new Date(2026, 11, 28, 8, 30);
    const afternoon = new Date(2026, 11, 28, 14, 0);
    const evening = new Date(2026, 11, 28, 20, 15);

    expect(getGreetingPeriod(morning)).toBe("morning");
    expect(getGreetingPeriod(afternoon)).toBe("afternoon");
    expect(getGreetingPeriod(evening)).toBe("evening");

    expect(formatGreeting("Asha Reader", morning)).toBe("Good morning, Asha!");
    expect(formatGreeting("Asha", afternoon)).toBe("Good afternoon, Asha!");
    expect(formatGreeting(null, evening)).toBe("Good evening!");

    expect(getEmptyReadingPrompt(morning)).toBe("Start your day with a book?");
    expect(getEmptyReadingPrompt(afternoon)).toBe("A quiet chapter this afternoon?");
    expect(getEmptyReadingPrompt(evening)).toBe("Let’s call it a day with a book?");
  });

  it("sorts reading books first, then most recently updated", () => {
    const finishedNewest = makeBook({
      publicId: "11111111-1111-4111-8111-111111111111",
      title: "Finished Newest",
      status: "finished",
      updatedAt: "2026-12-28T15:00:00.000Z",
    });
    const readingOlder = makeBook({
      publicId: "22222222-2222-4222-8222-222222222222",
      title: "Reading Older",
      status: "reading",
      updatedAt: "2026-12-26T10:00:00.000Z",
    });
    const readingNewer = makeBook({
      publicId: "33333333-3333-4333-8333-333333333333",
      title: "Reading Newer",
      status: "reading",
      updatedAt: "2026-12-27T12:00:00.000Z",
    });

    const sorted = sortBooksForHome([finishedNewest, readingOlder, readingNewer]);
    expect(sorted.map((book) => book.title)).toEqual([
      "Reading Newer",
      "Reading Older",
      "Finished Newest",
    ]);
  });

  it("scales progress dots proportionally with format weighting and shelf-relative damping", () => {
    // Missing/invalid sizes fall back calmly to default.
    expect(computeProgressDotCount(undefined)).toBe(14);
    expect(computeProgressDotCount(0)).toBe(14);

    // Format-aware weights prevent PDFs/HTML boilerplate from artificially dwarfing TXT/EPUB novels.
    const txtWeight = computeBookLengthWeight(300_000, "txt");
    const pdfWeight = computeBookLengthWeight(300_000, "pdf");
    const epubWeight = computeBookLengthWeight(300_000, "epub");
    expect(epubWeight).toBeGreaterThan(txtWeight ?? 0);
    expect(txtWeight).toBeGreaterThan(pdfWeight ?? 0);

    // Explicit shelf scale spreads genuinely diverse ebooks clearly across MIN..MAX dots.
    const shelf = [
      makeBook({ publicId: "b1", format: "epub", fileSizeBytes: 50_000 }),
      makeBook({ publicId: "b2", format: "epub", fileSizeBytes: 300_000 }),
      makeBook({ publicId: "b3", format: "epub", fileSizeBytes: 1_800_000 }),
    ];
    const shelfScale = computeShelfLengthScale(shelf);
    const shortDots = computeProgressDotCount(50_000, { format: "epub", shelfScale });
    const midDots = computeProgressDotCount(300_000, { format: "epub", shelfScale });
    const longDots = computeProgressDotCount(1_800_000, { format: "epub", shelfScale });
    expect(shortDots).toBe(6);
    expect(longDots).toBe(26);
    expect(midDots).toBeGreaterThan(shortDots + 4);
    expect(longDots).toBeGreaterThan(midDots + 4);

    // Nearly identical books stay visually similar (damped, never artificially exaggerated).
    const similarShelf = [
      makeBook({ publicId: "s1", format: "epub", fileSizeBytes: 400_000 }),
      makeBook({ publicId: "s2", format: "epub", fileSizeBytes: 440_000 }),
    ];
    const similarScale = computeShelfLengthScale(similarShelf);
    const simA = computeProgressDotCount(400_000, { format: "epub", shelfScale: similarScale });
    const simB = computeProgressDotCount(440_000, { format: "epub", shelfScale: similarScale });
    expect(Math.abs(simB - simA)).toBeLessThanOrEqual(2);

    // Standalone fallback still scales monotonically and respects min/max bounds.
    expect(computeProgressDotCount(5_000)).toBe(6);
    expect(computeProgressDotCount(50_000_000)).toBe(26);
    expect(computeProgressDotCount(2_000_000)).toBeGreaterThan(computeProgressDotCount(100_000));
  });

  it("generates deterministic book monograms and palettes", () => {
    expect(getBookMonogram("The Discovery of India")).toBe("DI");
    expect(getBookMonogram("Gitanjali")).toBe("G");
    expect(getBookMonogram("A Passage to India")).toBe("PI");
    expect(getBookMonogram("   ")).toBe("L");
    expect(getBookPosterPalette("Gitanjali")).toEqual(getBookPosterPalette("gitanjali"));
  });

  it("omits zero metrics and switches vocab label when more than 10 collected today", () => {
    const now = new Date("2026-12-28T13:30:00.000Z"); // 19:00 IST
    const todayKey = formatDateKeyInTimeZone(now, "UTC");
    const todayIso = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      12,
      0,
    ).toISOString();
    const yesterdayIso = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      12,
      0,
    ).toISOString();

    expect(computeHomeMetrics({ booksCount: 0, now })).toEqual([]);

    const summary: ActivityStatsSummary = {
      totalDurationMs: 1_200_000,
      totalSessions: 2,
      totalPagesRead: 14,
      totalProgressDelta: 0.2,
      activeDays: 2,
      currentStreakDays: 3,
      dailyBuckets: [
        {
          date: todayKey,
          durationMs: 1_200_000,
          sessionCount: 1,
          pagesRead: 14,
          progressDelta: 0.1,
        },
      ],
      goalProgress: {},
    };

    const tenToday = Array.from({ length: 10 }, (_, idx) =>
      makeVocab(`00000000-0000-4000-8000-0000000000${String(idx).padStart(2, "0")}`, todayIso),
    );
    const withOld = [...tenToday, makeVocab("00000000-0000-4000-8000-000000000099", yesterdayIso)];

    const totalMode = computeHomeMetrics({
      booksCount: 5,
      summary,
      vocabEntries: withOld,
      vocabHasMore: true,
      now,
    });
    expect(totalMode).toEqual([
      { id: "pages-today", value: "14", label: "pages read today" },
      { id: "minutes-today", value: "20", label: "min read today" },
      { id: "vocab-total", value: "11+", label: "words saved" },
      { id: "books-shelf", value: "5", label: "books on the shelf" },
      { id: "streak", value: "3", label: "day streak" },
    ]);

    const elevenToday = [...withOld, makeVocab("00000000-0000-4000-8000-000000000088", todayIso)];
    const todayMode = computeHomeMetrics({
      booksCount: 1,
      booksHasMore: false,
      summary,
      vocabEntries: elevenToday,
      now,
    });
    expect(todayMode.find((item) => item.id === "vocab-today")).toEqual({
      id: "vocab-today",
      value: "11",
      label: "words saved today",
    });
    expect(todayMode.find((item) => item.id === "books-shelf")).toEqual({
      id: "books-shelf",
      value: "1",
      label: "book on the shelf",
    });
  });

  it("matches UTC dailyBuckets across the IST midnight boundary and handles sub-minute and fallback total time", () => {
    // 2026-12-29 04:54 AM IST == 2026-12-28 23:24 UTC
    const earlyMorningIst = new Date("2026-12-28T23:24:00.000Z");
    const utcSummary: ActivityStatsSummary = {
      totalDurationMs: 25_000,
      totalSessions: 1,
      totalPagesRead: 3,
      totalProgressDelta: 0.05,
      activeDays: 1,
      currentStreakDays: 1,
      dailyBuckets: [
        {
          date: "2026-12-28",
          durationMs: 25_000,
          sessionCount: 1,
          pagesRead: 3,
          progressDelta: 0.05,
        },
      ],
      goalProgress: {},
    };

    const defaultUtcMetrics = computeHomeMetrics({
      booksCount: 1,
      summary: utcSummary,
      now: earlyMorningIst,
    });
    expect(defaultUtcMetrics.find((item) => item.id === "minutes-today")).toEqual({
      id: "minutes-today",
      value: "<1",
      label: "min read today",
    });
    expect(defaultUtcMetrics.find((item) => item.id === "pages-today")).toEqual({
      id: "pages-today",
      value: "3",
      label: "pages read today",
    });

    // Explicit Asia/Kolkata timezone matches 2026-12-29 bucket instead of 2026-12-28
    const istSummary: ActivityStatsSummary = {
      ...utcSummary,
      totalDurationMs: 4_500_000,
      dailyBuckets: [
        {
          date: "2026-12-28",
          durationMs: 4_500_000,
          sessionCount: 1,
          pagesRead: 20,
          progressDelta: 0.2,
        },
      ],
    };
    const fallbackTotalMetrics = computeHomeMetrics({
      booksCount: 1,
      summary: istSummary,
      timeZone: "Asia/Kolkata",
      now: earlyMorningIst,
    });
    expect(fallbackTotalMetrics.find((item) => item.id === "minutes-today")).toBeUndefined();
    expect(fallbackTotalMetrics.find((item) => item.id === "minutes-total")).toEqual({
      id: "minutes-total",
      value: "1h 15m",
      label: "read total",
    });
    expect(formatLocalDateKey(new Date(2026, 11, 29, 4, 54))).toBe("2026-12-29");
  });
});
