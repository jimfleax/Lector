import type {
  ActivityStatsSummary,
  BookRecord,
  CatalogBookDto,
  DiscoverySuggestion,
  ReadingGoal,
} from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeView } from "./HomeView.js";

const BOOK_ID_1 = "44444444-4444-4444-8444-444444444444";
const BOOK_ID_2 = "55555555-5555-4555-8555-555555555555";
const ISO_NOW = "2026-12-27T10:00:00.000Z";
const SHA256_SAMPLE = "a".repeat(64);

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID_1,
    title: "Gitanjali",
    authors: ["Rabindranath Tagore"],
    format: "txt",
    originalFileName: "gitanjali.txt",
    fileSizeBytes: 1200,
    contentFingerprint: SHA256_SAMPLE,
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

describe("HomeView", () => {
  it("renders honest zero-state without fabricated activity metrics", () => {
    const html = renderToStaticMarkup(
      createElement(HomeView, {
        books: [],
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).toContain("Library");
    expect(html).toContain("Annotations");
    expect(html).toContain("Vocabulary");
    expect(html).toContain("Activity");
    expect(html).toContain("No book in progress");
    expect(html).toContain("No books in your library yet");
    expect(html).toContain("No active reading recorded yet");
    expect(html).toContain("active_events_capped_idle_v1");
  });

  it("renders continue reading, recent books, and today/week goal progress from real data", () => {
    const book1 = makeBook();
    const book2 = makeBook({ publicId: BOOK_ID_2, title: "Chokher Bali", status: "want_to_read" });
    const summary: ActivityStatsSummary = {
      totalDurationMs: 900_000,
      totalSessions: 2,
      totalPagesRead: 15,
      totalProgressDelta: 0.2,
      activeDays: 2,
      currentStreakDays: 2,
      dailyBuckets: [
        {
          date: "2026-12-27",
          durationMs: 600_000,
          sessionCount: 1,
          pagesRead: 10,
          progressDelta: 0.1,
        },
        {
          date: "2026-12-26",
          durationMs: 300_000,
          sessionCount: 1,
          pagesRead: 5,
          progressDelta: 0.1,
        },
      ],
      goalProgress: {
        dailyMinutes: { target: 30, actual: 10, ratio: 1 / 3, met: false },
        weeklyMinutes: { target: 120, actual: 15, ratio: 15 / 120, met: false },
        dailyPages: { target: 20, actual: 10, ratio: 0.5, met: false },
      },
    };
    const goals: ReadingGoal = {
      dailyTargetMinutes: 30,
      weeklyTargetMinutes: 120,
      dailyTargetPages: 20,
      timezone: "UTC",
      updatedAt: ISO_NOW,
      revision: 1,
    };

    const html = renderToStaticMarkup(
      createElement(HomeView, {
        books: [book1, book2],
        lastReadBook: book1,
        lastReadProgress: 0.42,
        summary,
        goals,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).toContain("Continue Reading");
    expect(html).toContain("Gitanjali");
    expect(html).toContain("42%");
    expect(html).toContain("Chokher Bali");
    expect(html).toContain("10 / 30 min");
    expect(html).toContain("15 / 120 min");
    expect(html).toContain("10 / 20 pages");
  });

  it("renders curated suggestions strip only when personalizedHome is not false and suggestions exist", () => {
    const suggestions: readonly DiscoverySuggestion[] = [
      {
        id: "pg-gitanjali",
        title: "Gitanjali (Public Domain)",
        authors: ["Rabindranath Tagore"],
        summary: "Collection of devotional poems.",
        language: "en",
        format: "epub",
        interestIds: ["poetry"],
        publicDomain: true,
        sourceUrl: "https://www.gutenberg.org/ebooks/7164",
      },
      {
        id: "bad-url-item",
        title: "Unsafe Link Book",
        authors: ["Author"],
        summary: "Should not render insecure link.",
        language: "en",
        format: "txt",
        interestIds: ["poetry"],
        publicDomain: true,
      },
    ];

    const shown = renderToStaticMarkup(
      createElement(HomeView, {
        books: [],
        suggestions,
        personalizedHome: true,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );
    expect(shown).toContain('aria-label="Curated suggestions"');
    expect(shown).toContain("Gitanjali (Public Domain)");
    expect(shown).toContain('href="https://www.gutenberg.org/ebooks/7164"');
    expect(shown).toContain('rel="noopener noreferrer"');
    expect(shown).not.toContain("<img");

    const hidden = renderToStaticMarkup(
      createElement(HomeView, {
        books: [],
        suggestions,
        personalizedHome: false,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );
    expect(hidden).not.toContain('aria-label="Curated suggestions"');
    expect(hidden).not.toContain("Gitanjali (Public Domain)");
  });

  it("renders open-catalog cards via CatalogBookCard when catalogSuggestions exist and hides when personalizedHome is false", () => {
    const catalogSuggestions: readonly CatalogBookDto[] = [
      {
        catalogId: "gutenberg:7164",
        source: "gutenberg",
        externalId: "7164",
        title: "Gitanjali",
        authors: ["Rabindranath Tagore"],
        languages: ["en"],
        subjects: ["Poetry"],
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/7164",
        assets: [
          {
            assetId: "txt-7164",
            format: "txt",
            mimeType: "text/plain",
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: false,
            licenseLabel: "Public Domain (US)",
            verifiedAt: ISO_NOW,
          },
        ],
        alreadyInLibrary: false,
      },
      {
        catalogId: "doab:99",
        source: "doab",
        externalId: "99",
        title: "Open Monograph",
        authors: ["Author B"],
        languages: ["en"],
        subjects: ["History"],
        licenseStatus: "open_access",
        attributionUrl: "https://directory.doabooks.org/handle/99",
        assets: [
          {
            assetId: "pdf-99",
            format: "pdf",
            mimeType: "application/pdf",
            deliveryMode: "manifest",
            directCorsAllowed: true,
            requiresGeneration: false,
            licenseLabel: "CC BY 4.0",
            verifiedAt: ISO_NOW,
          },
        ],
        alreadyInLibrary: true,
      },
    ];

    const shown = renderToStaticMarkup(
      createElement(HomeView, {
        books: [],
        catalogSuggestions,
        personalizedHome: true,
        onOpenBook: () => {},
        onNavigate: () => {},
        onAddCatalogBook: () => {},
      }),
    );

    expect(shown).toContain('aria-label="Curated suggestions"');
    expect(shown).toContain("Gitanjali");
    expect(shown).toContain("Public Domain (US)");
    expect(shown).toContain("Add to library");
    expect(shown).toContain("In library");
    expect(shown).toContain('href="https://www.gutenberg.org/ebooks/7164"');
    expect(shown).not.toMatch(/<img\b/i);

    const hidden = renderToStaticMarkup(
      createElement(HomeView, {
        books: [],
        catalogSuggestions,
        personalizedHome: false,
        onOpenBook: () => {},
        onNavigate: () => {},
        onAddCatalogBook: () => {},
      }),
    );
    expect(hidden).not.toContain('aria-label="Curated suggestions"');
    expect(hidden).not.toContain("Gitanjali");
  });
});
