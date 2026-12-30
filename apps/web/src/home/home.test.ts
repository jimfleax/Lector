import type {
  ActivityStatsSummary,
  AnnotationRecord,
  BookRecord,
  CatalogBookDto,
  DiscoverySuggestion,
  VocabularyEntry,
} from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { HomeView } from "./HomeView.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}

const BOOK_ID_1 = "44444444-4444-4444-8444-444444444444";
const BOOK_ID_2 = "55555555-5555-4555-8555-555555555555";
const ISO_NOW = "2026-12-28T10:00:00.000Z";
const SHA256_SAMPLE = "a".repeat(64);

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID_1,
    title: "Gitanjali",
    authors: ["Rabindranath Tagore"],
    format: "txt",
    originalFileName: "gitanjali.txt",
    fileSizeBytes: 120_000,
    contentFingerprint: SHA256_SAMPLE,
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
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

function makeHighlight(id: string, selectedText: string, bookId = BOOK_ID_1): AnnotationRecord {
  return {
    publicId: id,
    bookId,
    type: "highlight",
    selectedText,
    location: { kind: "txt", offset: 0, startOffset: 0, endOffset: selectedText.length },
    color: "yellow",
    anchorState: "resolved",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    revision: 1,
    schemaVersion: 1,
  };
}

describe("HomeView", () => {
  it("renders calm zero-state with time-aware prompt and no fabricated metrics", () => {
    const evening = new Date(2026, 11, 28, 20, 0);
    const html = render(
      createElement(HomeView, {
        books: [],
        userName: "Asha Reader",
        now: evening,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).toContain("Good evening, ");
    expect(html).toContain('<span class="italic" style="color:var(--ns-accent)">Asha</span>!');
    expect(html).toContain("Let’s call it a day with a book?");
    expect(html).not.toContain("Your shelf is ready.");
    expect(html).not.toContain('aria-label="Reading metrics"');
    expect(html).toContain("No books on your shelf yet.");
    expect(html).not.toContain("Open Library");
    expect(html).not.toContain("words read today");
  });

  it("renders continuation prompt, real metrics with vocab threshold, posters, and dotted progress", () => {
    const evening = new Date("2026-12-28T14:00:00.000Z"); // 19:30 IST
    const todayKey = "2026-12-28";
    const todayIso = "2026-12-28T11:00:00.000Z";

    const book1 = makeBook({ fileSizeBytes: 2_000_000 });
    const book2 = makeBook({
      publicId: BOOK_ID_2,
      title: "Chokher Bali",
      status: "want_to_read",
      fileSizeBytes: 200_000,
    });
    const summary: ActivityStatsSummary = {
      totalDurationMs: 900_000,
      totalSessions: 2,
      totalPagesRead: 15,
      totalProgressDelta: 0.2,
      activeDays: 2,
      currentStreakDays: 4,
      dailyBuckets: [
        {
          date: todayKey,
          durationMs: 600_000,
          sessionCount: 1,
          pagesRead: 10,
          progressDelta: 0.1,
        },
      ],
      goalProgress: {},
    };
    const vocabEntries = Array.from({ length: 11 }, (_, idx) =>
      makeVocab(`00000000-0000-4000-8000-0000000000${String(idx).padStart(2, "0")}`, todayIso),
    );

    const html = render(
      createElement(HomeView, {
        books: [book1, book2],
        lastReadBook: book1,
        lastReadProgress: 0.42,
        bookProgressById: { [BOOK_ID_1]: 0.62, [BOOK_ID_2]: 0.18 },
        summary,
        vocabEntries,
        userName: "Asha",
        now: evening,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).toContain("Continue reading");
    expect(html).toContain("Gitanjali");
    expect(html).toContain("Chokher Bali");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("62%");
    expect(html).toContain("18%");
    expect(html).toContain("10");
    expect(html).toContain("pages read today");
    expect(html).toContain("11");
    expect(html).toContain("words saved today");
    expect(html).toContain("books on the shelf");
    expect(html).toContain("day streak");
    expect(html).toContain("lector-library-arrow");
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

    const shown = render(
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
    expect(shown).toContain("h-[40px] w-[28px]");
    expect(shown).toContain('href="https://www.gutenberg.org/ebooks/7164"');
    expect(shown).toContain('rel="noopener noreferrer"');
    expect(shown).not.toContain("<img");

    const hidden = render(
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

    const shown = render(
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

    const hidden = render(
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

  it("renders proxied cover images on suggestion cards when safe https coverUrl is provided", () => {
    const html = render(
      createElement(HomeView, {
        books: [],
        catalogSuggestions: [
          {
            catalogId: "cat_gutenberg_1342",
            source: "gutenberg",
            externalId: "1342",
            title: "Pride and Prejudice",
            authors: ["Jane Austen"],
            languages: ["en"],
            subjects: ["classic-literature"],
            coverUrl: "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg",
            licenseStatus: "public_domain",
            attributionUrl: "https://www.gutenberg.org/ebooks/1342",
            assets: [
              {
                assetId: "pg-1342-epub",
                format: "epub",
                mimeType: "application/epub+zip",
                deliveryMode: "stream",
                directCorsAllowed: false,
                requiresGeneration: false,
                licenseLabel: "Public Domain (US)",
                verifiedAt: ISO_NOW,
              },
            ],
            alreadyInLibrary: false,
          },
        ],
        personalizedHome: true,
        onOpenBook: () => {},
        onNavigate: () => {},
        onAddCatalogBook: () => {},
      }),
    );

    expect(html).toContain('src="/api/v1/catalog/items/cat_gutenberg_1342/cover"');
    expect(html).toContain('loading="lazy"');
  });

  it("forwards goals.timezone so HomeView displays min read today for the goal timezone", () => {
    const html = render(
      createElement(HomeView, {
        books: [],
        goals: { timezone: "Asia/Kolkata", updatedAt: ISO_NOW, revision: 1 },
        now: new Date("2026-12-28T23:24:00.000Z"), // 2026-12-29 04:54 IST
        summary: {
          totalDurationMs: 600_000,
          totalSessions: 1,
          totalPagesRead: 5,
          totalProgressDelta: 0.1,
          activeDays: 1,
          currentStreakDays: 1,
          dailyBuckets: [
            {
              date: "2026-12-29",
              durationMs: 600_000,
              sessionCount: 1,
              pagesRead: 5,
              progressDelta: 0.1,
            },
          ],
          goalProgress: {},
        },
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).toContain("10");
    expect(html).toContain("min read today");
  });

  it("renders skeleton loaders for library and curated suggestions while loading", () => {
    const html = render(
      createElement(HomeView, {
        books: [],
        loadingBooks: true,
        loadingSuggestions: true,
        personalizedHome: true,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).not.toContain("No books on your shelf yet.");
    expect(html).toContain('aria-label="Curated suggestions"');
    expect(html).toContain("Curated for you");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-slot="skeleton"');
  });

  it("does not render curated skeleton when personalizedHome is false", () => {
    const html = render(
      createElement(HomeView, {
        books: [],
        loadingSuggestions: true,
        personalizedHome: false,
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).not.toContain('aria-label="Curated suggestions"');
    expect(html).not.toContain("Curated for you");
  });

  it("keeps single-column layout when combined highlights + vocab < 3", () => {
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
    ];
    const html = render(
      createElement(HomeView, {
        books: [makeBook()],
        suggestions,
        highlights: [makeHighlight("11111111-1111-4111-8111-000000000001", "A short line.")],
        vocabEntries: [makeVocab("22222222-2222-4222-8222-000000000001", ISO_NOW)],
        now: new Date(2026, 11, 28, 12, 0),
        onOpenBook: () => {},
        onNavigate: () => {},
      }),
    );

    expect(html).toContain('aria-label="Curated suggestions"');
    expect(html).not.toContain('aria-label="Daily digest"');
    expect(html).not.toContain("lg:grid-cols-2 lg:items-start");
  });

  it("renders split layout with DailyDigestCard on the right when combined highlights + vocab >= 3", () => {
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
    ];
    const html = render(
      createElement(HomeView, {
        books: [makeBook()],
        suggestions,
        highlights: [
          makeHighlight("11111111-1111-4111-8111-000000000001", "Where the mind is without fear."),
          makeHighlight("11111111-1111-4111-8111-000000000002", "And the head is held high."),
        ],
        vocabEntries: [makeVocab("22222222-2222-4222-8222-000000000001", ISO_NOW)],
        now: new Date(2026, 11, 28, 12, 0),
        onOpenBook: () => {},
        onNavigate: () => {},
        onOpenHighlight: () => {},
        onShareQuote: () => {},
      }),
    );

    expect(html).toContain("lg:grid-cols-2 lg:items-start");
    expect(html).toContain('aria-label="Curated suggestions"');
    expect(html).toContain('aria-label="Daily digest"');
    expect(html).toContain("Daily digest");
    expect(html).toContain("Shuffle");
    expect(html).toContain("Share quote");
    expect(html).toContain("Jump to passage");
    expect(html.indexOf('aria-label="Curated suggestions"')).toBeLessThan(
      html.indexOf('aria-label="Daily digest"'),
    );
  });
});
