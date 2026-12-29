import { describe, expect, it } from "vitest";
import {
  ALL_CATALOG_SOURCES,
  CATALOG_ALLOWED_HOSTS,
  CATALOG_LIMITS,
  CATALOG_SOURCES,
  ENABLED_CATALOG_FORMATS,
  computeCatalogDedupeKey,
  createLibraryBookMatcher,
  isAllowedCatalogHost,
  isFormatEnabled,
  isPublicCatalogLicense,
  matchCatalogBookInLibrary,
  normalizeCatalogTitle,
} from "./catalog.js";

describe("catalog domain constants", () => {
  it("exposes Tier 1 sources and full source list", () => {
    expect(CATALOG_SOURCES).toEqual(["gutenberg", "doab", "openlibrary_ia", "wikisource"]);
    expect(ALL_CATALOG_SOURCES).toEqual([
      "gutenberg",
      "doab",
      "openlibrary_ia",
      "wikisource",
      "arxiv",
    ]);
  });

  it("gates enabled formats to Alpha set", () => {
    expect(ENABLED_CATALOG_FORMATS).toEqual(["epub", "pdf", "txt", "html"]);
    expect(isFormatEnabled("epub")).toBe(true);
    expect(isFormatEnabled("pdf")).toBe(true);
    expect(isFormatEnabled("txt")).toBe(true);
    expect(isFormatEnabled("html")).toBe(true);
    expect(isFormatEnabled("cbz")).toBe(false);
    expect(isFormatEnabled("mobi")).toBe(false);
    expect(isFormatEnabled("azw3")).toBe(false);
    expect(isFormatEnabled("docx")).toBe(false);
  });

  it("defines required catalog limits", () => {
    expect(CATALOG_LIMITS.streamMaxBytes).toBe(50 * 1024 * 1024);
    expect(CATALOG_LIMITS.manifestMaxBytes).toBe(100 * 1024 * 1024);
    expect(CATALOG_LIMITS.suggestionsMaxLimit).toBe(50);
    expect(CATALOG_LIMITS.searchMaxLimit).toBe(30);
    expect(CATALOG_LIMITS.maxRedirects).toBe(3);
    expect(CATALOG_LIMITS.adapterTimeoutMs).toBe(5500);
    expect(CATALOG_LIMITS.searchBudgetMs).toBe(8000);
    expect(CATALOG_LIMITS.mdapiVerifyCap).toBe(6);
  });

  it("allows only public_domain and open_access licenses", () => {
    expect(isPublicCatalogLicense("public_domain")).toBe(true);
    expect(isPublicCatalogLicense("open_access")).toBe(true);
    expect(isPublicCatalogLicense("restricted")).toBe(false);
    expect(isPublicCatalogLicense("cdl")).toBe(false);
    expect(isPublicCatalogLicense("borrow_only")).toBe(false);
  });
});

describe("isAllowedCatalogHost", () => {
  it("accepts exact allowlisted hosts (case-insensitive)", () => {
    for (const host of CATALOG_ALLOWED_HOSTS) {
      expect(isAllowedCatalogHost(host)).toBe(true);
      expect(isAllowedCatalogHost(host.toUpperCase())).toBe(true);
    }
    expect(isAllowedCatalogHost("www.gutenberg.org.")).toBe(true);
  });

  it("accepts IA download nodes and Wikisource language subdomains", () => {
    expect(isAllowedCatalogHost("ia12345.us.archive.org")).toBe(true);
    expect(isAllowedCatalogHost("ia800102.us.archive.org")).toBe(true);
    expect(isAllowedCatalogHost("bn.wikisource.org")).toBe(true);
    expect(isAllowedCatalogHost("hi.wikisource.org")).toBe(true);
    expect(isAllowedCatalogHost("en.wikisource.org")).toBe(true);
    expect(isAllowedCatalogHost("san.wikisource.org")).toBe(true);
  });

  it("rejects gutendex.com, evil domains, IPs, and malformed hosts", () => {
    expect(isAllowedCatalogHost("gutendex.com")).toBe(false);
    expect(isAllowedCatalogHost("www.gutendex.com")).toBe(false);
    expect(isAllowedCatalogHost("evil.com")).toBe(false);
    expect(isAllowedCatalogHost("gutenberg.org.evil.com")).toBe(false);
    expect(isAllowedCatalogHost("127.0.0.1")).toBe(false);
    expect(isAllowedCatalogHost("169.254.169.254")).toBe(false);
    expect(isAllowedCatalogHost("[::1]")).toBe(false);
    expect(isAllowedCatalogHost("ia.us.archive.org")).toBe(false);
    expect(isAllowedCatalogHost("ia123.evil.archive.org")).toBe(false);
    expect(isAllowedCatalogHost("sub.bn.wikisource.org")).toBe(false);
    expect(isAllowedCatalogHost("123.wikisource.org")).toBe(false);
    expect(isAllowedCatalogHost("")).toBe(false);
  });

  it("gates arxiv hosts behind opt-in flag", () => {
    expect(isAllowedCatalogHost("export.arxiv.org")).toBe(false);
    expect(isAllowedCatalogHost("arxiv.org")).toBe(false);
    expect(isAllowedCatalogHost("export.arxiv.org", { allowArxiv: true })).toBe(true);
    expect(isAllowedCatalogHost("arxiv.org", { allowArxiv: true })).toBe(true);
  });
});

describe("normalizeCatalogTitle and computeCatalogDedupeKey", () => {
  it("normalizes titles by stripping subtitles, punctuation, and extra spaces", () => {
    expect(normalizeCatalogTitle("Pride and Prejudice: A Novel!")).toBe("pride and prejudice");
    expect(normalizeCatalogTitle("  The   Odyssey  ")).toBe("the odyssey");
  });

  it("produces stable dedupe keys for equivalent editions", () => {
    const a = computeCatalogDedupeKey("Pride and Prejudice", "Jane Austen", "en");
    const b = computeCatalogDedupeKey(
      "pride and prejudice: annotated edition",
      "Austen, Jane",
      "EN",
    );
    expect(a).toBe(b);
  });

  it("prefers normalized ISBN when provided", () => {
    const key = computeCatalogDedupeKey("Book A", "Jane Doe", "en", "978-0-14-143951-8");
    const key2 = computeCatalogDedupeKey("Book A (2nd Ed)", "Doe, Jane", "en", "9780141439518");
    expect(key).toBe("isbn:9780141439518");
    expect(key).toBe(key2);
  });
});

describe("createLibraryBookMatcher / matchCatalogBookInLibrary", () => {
  const baseCatalog = {
    catalogId: "cat_gutenberg_1342",
    source: "gutenberg",
    externalId: "1342",
    title: "Pride and Prejudice",
    authors: ["Jane Austen"],
    languages: ["en"],
  };

  it("matches exact catalogProvenance.catalogId and ignores soft-deleted books", () => {
    const books = [
      {
        publicId: "book-deleted",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "en",
        deletedAt: new Date("2026-12-28T00:00:00.000Z"),
        catalogProvenance: {
          catalogId: "cat_gutenberg_1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
      {
        publicId: "book-active",
        title: "Different Stored Title",
        authors: ["Jane Austen"],
        language: "en",
        deletedAt: null,
        catalogProvenance: {
          catalogId: "cat_gutenberg_1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
    ];

    expect(matchCatalogBookInLibrary(baseCatalog, books)).toEqual({
      publicId: "book-active",
      reason: "catalog_id",
    });

    const deletedBook = books[0];
    if (!deletedBook) {
      throw new Error("Expected deleted book fixture");
    }
    expect(matchCatalogBookInLibrary(baseCatalog, [deletedBook])).toBeNull();
  });

  it("matches owned book via alternateSources[].catalogId", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-ol",
        title: "Pride and Prejudice",
        authors: ["Austen, Jane"],
        language: "en",
        catalogProvenance: {
          catalogId: "cat_openlibrary_ia_OL66554W",
          source: "openlibrary_ia",
          externalId: "prideprejudice00aust",
        },
      },
    ]);

    expect(
      matcher.match({
        ...baseCatalog,
        alternateSources: [{ catalogId: "cat_openlibrary_ia_OL66554W", source: "openlibrary_ia" }],
      }),
    ).toEqual({
      publicId: "book-ol",
      reason: "alternate_source",
    });
  });

  it("matches owned book via (source, externalId) when catalogId format differs", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-pg",
        title: "Some Title",
        authors: ["Jane Austen"],
        catalogProvenance: {
          catalogId: "pg-1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
    ]);

    expect(matcher.match(baseCatalog)).toEqual({
      publicId: "book-pg",
      reason: "source_external_id",
    });
  });

  it("matches uploaded/Drive/pre-fix books via normalized title, author surname, and language", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-upload",
        title: "Pride and Prejudice: Annotated Edition",
        authors: ["Austen, Jane"],
        language: "en-US",
      },
      {
        publicId: "book-no-lang",
        title: "Moby-Dick; or, The Whale",
        authors: ["Herman Melville"],
      },
    ]);

    expect(
      matcher.match({
        catalogId: "cat_openlibrary_ia_OL1",
        source: "openlibrary_ia",
        externalId: "prideprej",
        title: "Pride & Prejudice",
        authors: ["Jane Austen"],
        languages: ["eng"],
      }),
    ).toEqual({
      publicId: "book-upload",
      reason: "metadata",
    });

    expect(
      matcher.match({
        catalogId: "cat_gutenberg_2701",
        source: "gutenberg",
        externalId: "2701",
        title: "Moby-Dick; or, The Whale",
        authors: ["Melville, Herman"],
        languages: ["en"],
      }),
    ).toEqual({
      publicId: "book-no-lang",
      reason: "metadata",
    });
  });

  it("rejects false positives from different language, different author, or placeholder authors", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-fr",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "fr",
      },
      {
        publicId: "book-other-author",
        title: "Poems",
        authors: ["Emily Dickinson"],
        language: "en",
      },
      {
        publicId: "book-unknown-author",
        title: "Essays",
        authors: ["Unknown"],
        language: "en",
      },
      {
        publicId: "book-wiki-author",
        title: "The Tempest",
        authors: ["Wikisource Contributors"],
        language: "en",
      },
    ]);

    // Language mismatch
    expect(matcher.match(baseCatalog)).toBeNull();

    // Same title, different author
    expect(
      matcher.match({
        catalogId: "cat_gutenberg_2",
        source: "gutenberg",
        externalId: "2",
        title: "Poems",
        authors: ["Edgar Allan Poe"],
        languages: ["en"],
      }),
    ).toBeNull();

    // Placeholder author must never metadata-match
    expect(
      matcher.match({
        catalogId: "cat_gutenberg_3",
        source: "gutenberg",
        externalId: "3",
        title: "Essays",
        authors: ["Unknown"],
        languages: ["en"],
      }),
    ).toBeNull();

    expect(
      matcher.match({
        catalogId: "cat_wikisource_en_4",
        source: "wikisource",
        externalId: "en:4",
        title: "The Tempest",
        authors: ["Wikisource Contributors"],
        languages: ["en"],
      }),
    ).toBeNull();
  });

  it("prefers exact catalog_id match over metadata match when both exist", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-meta",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "en",
      },
      {
        publicId: "book-exact",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "en",
        catalogProvenance: {
          catalogId: "cat_gutenberg_1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
    ]);

    expect(matcher.match(baseCatalog)).toEqual({
      publicId: "book-exact",
      reason: "catalog_id",
    });
  });

  it("ignores string deletedAt values on DTO records", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-deleted-dto",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        language: "en",
        deletedAt: "2026-12-28T00:00:00.000Z",
        catalogProvenance: {
          catalogId: "cat_gutenberg_1342",
          source: "gutenberg",
          externalId: "1342",
        },
      },
    ]);

    expect(matcher.match(baseCatalog)).toBeNull();
  });

  it("normalizes ampersand spacing and handles pathological repeated whitespace in linear time", () => {
    const matcher = createLibraryBookMatcher([
      {
        publicId: "book-amp",
        title: "War   &   Peace",
        authors: ["Leo Tolstoy"],
        language: "en",
      },
    ]);

    expect(
      matcher.match({
        catalogId: "cat_gutenberg_2600",
        source: "gutenberg",
        externalId: "2600",
        title: "War and Peace",
        authors: ["Tolstoy, Leo"],
        languages: ["en"],
      }),
    ).toEqual({
      publicId: "book-amp",
      reason: "metadata",
    });

    const matcherNoSpace = createLibraryBookMatcher([
      {
        publicId: "book-amp-tight",
        title: "Sons&Lovers",
        authors: ["D. H. Lawrence"],
        language: "en",
      },
    ]);
    expect(
      matcherNoSpace.match({
        catalogId: "cat_gutenberg_217",
        source: "gutenberg",
        externalId: "217",
        title: "Sons and Lovers",
        authors: ["Lawrence, D. H."],
        languages: ["en"],
      }),
    ).toEqual({
      publicId: "book-amp-tight",
      reason: "metadata",
    });

    const spaces = " ".repeat(50_000);
    const start = performance.now();
    const res = matcher.match({
      catalogId: "cat_gutenberg_9999",
      source: "gutenberg",
      externalId: "9999",
      title: `Title${spaces}`,
      authors: ["Unknown Author"],
      languages: ["en"],
    });
    const elapsedMs = performance.now() - start;

    expect(res).toBeNull();
    expect(elapsedMs).toBeLessThan(1000);
  });
});
