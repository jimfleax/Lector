import type { AnnotationRecord, VocabularyEntry } from "@lector/contracts";
import { describe, expect, it } from "vitest";
import {
  DIGEST_MAX_ITEMS,
  DIGEST_SPLIT_THRESHOLD,
  formatDigestDate,
  selectDailyDigestItems,
  shouldShowDailyDigest,
  truncateDigestText,
} from "./daily-digest.js";

const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-28T10:00:00.000Z";

function makeHighlight(index: number, overrides: Partial<AnnotationRecord> = {}): AnnotationRecord {
  const id = `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`;
  return {
    publicId: id,
    bookId: BOOK_ID,
    type: "highlight",
    selectedText: `Highlight passage number ${index} from a calm literary afternoon.`,
    location: {
      kind: "txt",
      offset: index * 10,
      startOffset: index * 10,
      endOffset: index * 10 + 25,
    },
    color: "yellow",
    anchorState: "resolved",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

function makeVocab(index: number, overrides: Partial<VocabularyEntry> = {}): VocabularyEntry {
  const id = `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;
  return {
    publicId: id,
    bookId: BOOK_ID,
    term: `word${index}`,
    normalizedTerm: `word${index}`,
    aiDefinition: `Definition for word ${index}.`,
    reviewStatus: "new",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("daily-digest", () => {
  it("evaluates split threshold at 0, 2, 3, and 5+ combined items", () => {
    expect(DIGEST_SPLIT_THRESHOLD).toBe(3);
    expect(shouldShowDailyDigest([], [])).toBe(false);
    expect(shouldShowDailyDigest([makeHighlight(1)], [makeVocab(1)])).toBe(false);
    expect(shouldShowDailyDigest([makeHighlight(1), makeHighlight(2)], [makeVocab(1)])).toBe(true);
    expect(
      shouldShowDailyDigest(
        [makeHighlight(1), makeHighlight(2), makeHighlight(3)],
        [makeVocab(1), makeVocab(2)],
      ),
    ).toBe(true);
  });

  it("ignores deleted items, non-highlight annotations, and blank highlights", () => {
    const highlights = [
      makeHighlight(1, { deletedAt: ISO_NOW }),
      makeHighlight(2, { type: "note" }),
      makeHighlight(3, { selectedText: "   " }),
      makeHighlight(4),
    ];
    const vocab = [makeVocab(1, { deletedAt: ISO_NOW }), makeVocab(2)];

    expect(shouldShowDailyDigest(highlights, vocab)).toBe(false);
    expect(
      selectDailyDigestItems({ highlights, vocab, now: new Date(2026, 11, 28) }).map((i) => i.id),
    ).toHaveLength(2);
  });

  it("returns deterministic same-day picks regardless of input order", () => {
    const highlights = [1, 2, 3, 4].map((i) => makeHighlight(i));
    const vocab = [1, 2, 3, 4].map((i) => makeVocab(i));
    const day = new Date(2026, 11, 28);

    const first = selectDailyDigestItems({ highlights, vocab, now: day });
    const reversed = selectDailyDigestItems({
      highlights: [...highlights].reverse(),
      vocab: [...vocab].reverse(),
      now: day,
    });

    expect(first).toHaveLength(DIGEST_MAX_ITEMS);
    expect(first.map((i) => i.id)).toEqual(reversed.map((i) => i.id));
  });

  it("rotates selection on different days", () => {
    const highlights = Array.from({ length: 10 }, (_, i) => makeHighlight(i + 1));
    const vocab = Array.from({ length: 10 }, (_, i) => makeVocab(i + 1));

    const day1 = selectDailyDigestItems({ highlights, vocab, now: new Date(2026, 11, 28) });
    const day2 = selectDailyDigestItems({ highlights, vocab, now: new Date(2026, 11, 29) });

    expect(day1.map((i) => i.id)).not.toEqual(day2.map((i) => i.id));
  });

  it("changes picks when shuffleSeed changes", () => {
    const highlights = Array.from({ length: 10 }, (_, i) => makeHighlight(i + 1));
    const vocab = Array.from({ length: 10 }, (_, i) => makeVocab(i + 1));
    const day = new Date(2026, 11, 28);

    const initial = selectDailyDigestItems({ highlights, vocab, now: day, shuffleSeed: 0 });
    const shuffled = selectDailyDigestItems({ highlights, vocab, now: day, shuffleSeed: 1 });

    expect(initial.map((i) => i.id)).not.toEqual(shuffled.map((i) => i.id));
  });

  it("mixes highlights and vocab entries with truncated safe text", () => {
    const longText = "Reading slowly lets meaning settle across quiet pages ".repeat(8);
    const highlights = [makeHighlight(1, { selectedText: longText }), makeHighlight(2)];
    const vocab = [
      makeVocab(1, { aiDefinition: "Lasting for a very short time." }),
      makeVocab(2, { aiDefinition: undefined, note: "Gentle breeze note." }),
    ];

    const items = selectDailyDigestItems({ highlights, vocab, now: new Date(2026, 11, 28) });
    expect(items.some((i) => i.kind === "highlight")).toBe(true);
    expect(items.some((i) => i.kind === "vocab")).toBe(true);

    const truncated = truncateDigestText(longText, 80);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith("…")).toBe(true);
    expect(formatDigestDate(new Date(2026, 11, 28))).toMatch(/Dec\s+28/);
  });
});
