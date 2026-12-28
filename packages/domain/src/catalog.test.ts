import { describe, expect, it } from "vitest";
import {
  ALL_CATALOG_SOURCES,
  CATALOG_ALLOWED_HOSTS,
  CATALOG_LIMITS,
  CATALOG_SOURCES,
  ENABLED_CATALOG_FORMATS,
  computeCatalogDedupeKey,
  isAllowedCatalogHost,
  isFormatEnabled,
  isPublicCatalogLicense,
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
