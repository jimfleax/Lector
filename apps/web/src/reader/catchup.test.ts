import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { CatchUpPanel } from "./CatchUpPanel.js";
import {
  GLOSSARY_STORAGE_PREFIX,
  addGlossaryEntry,
  clearBookGlossary,
  deleteGlossaryEntry,
  listGlossaryEntries,
  updateGlossaryEntry,
} from "./catchup-glossary-store.js";
import { ReaderLookupSidebar, type ReaderSidebarTab } from "./ReaderLookupSidebar.js";
import { type SearchableSegment, searchSpoilerFree } from "./spoiler-free-search.js";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

function createThrowingStorage(): Storage {
  const boom = () => {
    throw new Error("QuotaExceededError");
  };
  return {
    length: 0,
    clear: boom,
    getItem: boom,
    key: () => null,
    removeItem: boom,
    setItem: boom,
  };
}

const SAMPLE_SEGMENTS: SearchableSegment[] = [
  {
    id: "ch-1",
    label: "Chapter 1",
    progress: 0.1,
    anchor: "epubcfi(/6/2!/4/2)",
    text: "Elena arrived at the harbor before dawn. Nobody knew why Elena carried the brass compass.",
  },
  {
    id: "ch-2",
    label: "Chapter 2",
    progress: 0.4,
    anchor: "epubcfi(/6/4!/4/2)",
    text: "The guild elder spoke briefly about Elena and the northern archive.",
  },
  {
    id: "ch-3",
    label: "Chapter 3 (Boundary)",
    progress: 0.5,
    anchor: "epubcfi(/6/6!/4/2)",
    text: "At midday Elena unlocked the cellar door inside the ruined watchtower.",
  },
  {
    id: "ch-4",
    label: "Chapter 4 SECRET TWIST",
    progress: 0.75,
    anchor: "epubcfi(/6/8!/4/2/secret-anchor)",
    text: "Elena betrayed the entire council and revealed herself as the heir of Ashfall.",
  },
  {
    id: "ch-5",
    label: "Epilogue SECRET",
    progress: 0.95,
    anchor: "epubcfi(/6/10!/4/2/epilogue)",
    text: "Years later Elena burned the northern crown.",
  },
];

describe("searchSpoilerFree", () => {
  it("strictly filters out segments ahead of currentProgress and never leaks spoiler text", () => {
    const res = searchSpoilerFree(SAMPLE_SEGMENTS, "elena", 0.5);

    expect(res.totalSafeMatches).toBe(4);
    expect(res.results.map((r) => r.segmentId)).toEqual(["ch-1", "ch-2", "ch-3"]);
    expect(res.hiddenMatchCount).toBe(2);
    expect(res.hiddenSegmentCount).toBe(2);

    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain("betrayed");
    expect(serialized).not.toContain("Ashfall");
    expect(serialized).not.toContain("SECRET TWIST");
    expect(serialized).not.toContain("secret-anchor");
    expect(serialized).not.toContain("burned");
    expect(serialized).not.toContain("epilogue");
  });

  it("supports excludeEqualProgress to hide segments at exact currentProgress", () => {
    const res = searchSpoilerFree(SAMPLE_SEGMENTS, "elena", 0.5, {
      excludeEqualProgress: true,
    });

    expect(res.results.map((r) => r.segmentId)).toEqual(["ch-1", "ch-2"]);
    expect(res.totalSafeMatches).toBe(3);
    expect(res.hiddenMatchCount).toBe(3);
    expect(res.hiddenSegmentCount).toBe(3);
    expect(JSON.stringify(res)).not.toContain("cellar door");
  });

  it("extracts bounded snippets with accurate matchRanges and ellipses", () => {
    const longText = `${"a".repeat(80)} TargetWord ${"b".repeat(80)}`;
    const res = searchSpoilerFree(
      [{ id: "s1", label: "Part 1", progress: 0.2, text: longText }],
      "targetword",
      0.5,
      { contextChars: 15 },
    );

    expect(res.results).toHaveLength(1);
    const match = res.results[0];
    expect(match?.snippet.startsWith("…")).toBe(true);
    expect(match?.snippet.endsWith("…")).toBe(true);
    expect(match?.matchRanges).toHaveLength(1);
    const range = match?.matchRanges[0];
    expect(match?.snippet.slice(range?.start, range?.end)).toBe("TargetWord");
  });

  it("supports whole-word matching and escapes regex special characters", () => {
    const segments: SearchableSegment[] = [
      { id: "s1", label: "S1", progress: 0.1, text: "art artifact smart art." },
      { id: "s2", label: "S2", progress: 0.2, text: "price is $10.00 (plus tax)" },
    ];

    const whole = searchSpoilerFree(segments, "art", 0.5, { wholeWord: true });
    expect(whole.totalSafeMatches).toBe(2);

    const special = searchSpoilerFree(segments, "$10.00 (plus", 0.5);
    expect(special.totalSafeMatches).toBe(1);
  });

  it("returns empty results for blank queries or non-finite segment progress", () => {
    expect(searchSpoilerFree(SAMPLE_SEGMENTS, "   ", 0.5).results).toEqual([]);
    const nanSeg = searchSpoilerFree(
      [{ id: "bad", label: "Bad", progress: Number.NaN, text: "Elena secret" }],
      "elena",
      1,
    );
    expect(nanSeg.results).toEqual([]);
    expect(nanSeg.hiddenMatchCount).toBe(1);
  });
});

describe("catchup-glossary-store", () => {
  it("supports per-book CRUD sorted alphabetically with spoiler-free maxProgress filtering", () => {
    const storage = createMemoryStorage();

    const zebra = addGlossaryEntry(
      {
        bookId: "book-1",
        term: "Zebra Guild",
        category: "concept",
        note: "Merchants union.",
        firstSeenProgress: 0.2,
      },
      storage,
    );
    const alice = addGlossaryEntry(
      {
        bookId: "book-1",
        term: "Alice",
        category: "character",
        note: "Harbor captain.",
        firstSeenProgress: 0.1,
        firstSeenLabel: "Chapter 1",
      },
      storage,
    );
    const lateSpoiler = addGlossaryEntry(
      {
        bookId: "book-1",
        term: "Blood Crown",
        category: "other",
        note: "Major twist item.",
        firstSeenProgress: 0.8,
      },
      storage,
    );
    addGlossaryEntry(
      {
        bookId: "book-2",
        term: "Other Book Term",
        category: "place",
        note: "Isolated per book.",
      },
      storage,
    );

    expect(zebra).not.toBeNull();
    expect(alice).not.toBeNull();
    expect(lateSpoiler).not.toBeNull();

    // Spoiler-free list at 0.5 excludes 0.8 entry
    const safeList = listGlossaryEntries("book-1", { maxProgress: 0.5, storage });
    expect(safeList.map((e) => e.term)).toEqual(["Alice", "Zebra Guild"]);

    // Category filter
    const chars = listGlossaryEntries("book-1", {
      maxProgress: 1,
      category: "character",
      storage,
    });
    expect(chars.map((e) => e.term)).toEqual(["Alice"]);

    // Update
    const updated = updateGlossaryEntry(
      "book-1",
      alice?.id ?? "",
      { note: "Captain of the north harbor." },
      storage,
    );
    expect(updated?.note).toBe("Captain of the north harbor.");

    // Delete
    expect(deleteGlossaryEntry("book-1", zebra?.id ?? "", storage)).toBe(true);
    expect(deleteGlossaryEntry("book-1", "missing", storage)).toBe(false);
    expect(listGlossaryEntries("book-1", { storage }).map((e) => e.term)).toEqual([
      "Alice",
      "Blood Crown",
    ]);

    // Clear isolates book-2
    clearBookGlossary("book-1", storage);
    expect(listGlossaryEntries("book-1", { storage })).toEqual([]);
    expect(listGlossaryEntries("book-2", { storage }).map((e) => e.term)).toEqual([
      "Other Book Term",
    ]);
  });

  it("recovers safely from corrupted JSON, invalid items, quota errors, and SSR", () => {
    const storage = createMemoryStorage();
    storage.setItem(`${GLOSSARY_STORAGE_PREFIX}:corrupt`, "{not-valid-json");
    expect(listGlossaryEntries("corrupt", { storage })).toEqual([]);

    storage.setItem(
      `${GLOSSARY_STORAGE_PREFIX}:partial`,
      JSON.stringify([
        null,
        { id: "", term: "missing id" },
        { id: "ok-1", term: "Harbor", category: "unknown-cat", note: "Valid entry" },
      ]),
    );
    const partial = listGlossaryEntries("partial", { storage });
    expect(partial).toHaveLength(1);
    expect(partial[0]?.category).toBe("other");

    const throwing = createThrowingStorage();
    expect(listGlossaryEntries("book-1", { storage: throwing })).toEqual([]);
    expect(addGlossaryEntry({ bookId: "book-1", term: "Test" }, throwing)?.term).toBe("Test");
    expect(updateGlossaryEntry("book-1", "id", { note: "x" }, throwing)).toBeNull();
    expect(deleteGlossaryEntry("book-1", "id", throwing)).toBe(false);

    expect(listGlossaryEntries("book-1", { storage: null })).toEqual([]);
    expect(addGlossaryEntry({ bookId: "book-1", term: "   " }, storage)).toBeNull();
  });
});

describe("CatchUpPanel & ReaderLookupSidebar catchup tab", () => {
  it("renders spoiler-free shield badge, safe mentions, hidden count, and never leaks spoiler text", () => {
    const storage = createMemoryStorage();
    addGlossaryEntry(
      {
        bookId: "book-1",
        term: "Elena",
        category: "character",
        note: "Protagonist arriving at the harbor.",
        firstSeenProgress: 0.1,
      },
      storage,
    );
    addGlossaryEntry(
      {
        bookId: "book-1",
        term: "Ashfall Heir",
        category: "character",
        note: "Secret identity reveal.",
        firstSeenProgress: 0.9,
      },
      storage,
    );

    const html = renderToStaticMarkup(
      createElement(CatchUpPanel, {
        bookId: "book-1",
        currentProgress: 0.5,
        segments: SAMPLE_SEGMENTS,
        initialQuery: "Elena",
        storage,
        onJumpToMatch: () => {},
      }),
    );

    expect(html).toContain("Spoiler-free up to 50%");
    expect(html).toContain('aria-label="Search earlier mentions"');
    expect(html).toContain("Chapter 1");
    expect(html).toContain("2 later mentions hidden to stay spoiler-free.");
    expect(html).toContain("Personal Glossary (1)");
    expect(html).toContain("Protagonist arriving at the harbor.");
    expect(html).not.toContain("betrayed");
    expect(html).not.toContain("Ashfall Heir");
    expect(html).not.toContain("Secret identity reveal");
  });

  it("exposes catchup tab on ReaderLookupSidebar while keeping new props optional", () => {
    const tab: ReaderSidebarTab = "catchup";
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderLookupSidebar, {
          open: true,
          activeTab: tab,
          onChangeTab: () => {},
          onClose: () => {},
          showLookupTab: true,
          showAnnotationsTab: true,
          showReviewTab: false,
          showCatchUpTab: true,
          catchUpContent: createElement(CatchUpPanel, {
            bookId: "book-1",
            currentProgress: 0.3,
            storage: null,
          }),
        }),
      ),
    );

    expect(html).toContain('aria-label="Catch-up sidebar"');
    expect(html).toContain("Catch-up");
    expect(html).toContain("Spoiler-free up to 30%");
  });
});
