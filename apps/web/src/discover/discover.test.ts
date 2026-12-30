import type { CatalogBookDto, DiscoverySuggestion, InterestsData } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { clearAccountSwrCache, readSwrCache, subscribeSwrInvalidation } from "../lib/swr-cache.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}
import { DiscoverView } from "./DiscoverView.js";
import { InterestPicker } from "./InterestPicker.js";
import {
  DISCOVER_CACHE_PREFIX,
  DISCOVER_INTERESTS_KEY,
  DiscoverApiError,
  buildDiscoverSuggestionsKey,
  createDiscoverApiClient,
  isSafeHttpsUrl,
  readCachedDiscoverSuggestions,
  readCachedInterests,
} from "./discover-api.js";

const REQ_ID = "00000000-0000-4000-8000-000000000001";

const TAXONOMY: InterestsData["taxonomy"] = [
  { id: "classic-fiction", label: "Classic Fiction", category: "fiction" },
  { id: "philosophy", label: "Philosophy", category: "nonfiction" },
  { id: "poetry", label: "Poetry", category: "literary" },
];

const SUGGESTIONS: DiscoverySuggestion[] = [
  {
    id: "pride-and-prejudice",
    title: "Pride and Prejudice",
    authors: ["Jane Austen"],
    summary: "A witty comedy of manners in Regency England.",
    language: "en",
    format: "epub",
    interestIds: ["classic-fiction"],
    publicDomain: true,
    sourceUrl: "https://www.gutenberg.org/ebooks/1342",
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("discover-api", () => {
  it("fetches interests and parses envelope", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: {
          selectedInterestIds: ["classic-fiction"],
          taxonomy: TAXONOMY,
        },
        meta: { requestId: REQ_ID },
      }),
    );

    const client = createDiscoverApiClient({
      baseUrl: "/api/v1",
      fetchFn,
    });

    const result = await client.getInterests();
    expect(result.selectedInterestIds).toEqual(["classic-fiction"]);
    expect(result.taxonomy).toHaveLength(3);
    expect(fetchFn).toHaveBeenCalledWith(
      "/api/v1/interests",
      expect.objectContaining({
        method: "GET",
        credentials: "include",
      }),
    );
  });

  it("sends X-CSRF-Token on PUT /interests via resolveCsrfTokenFromCookies", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: {
          selectedInterestIds: ["philosophy"],
          taxonomy: TAXONOMY,
        },
        meta: { requestId: REQ_ID },
      }),
    );

    const client = createDiscoverApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-secure-123" : undefined),
    });

    const result = await client.updateInterests(["philosophy"]);
    expect(result.selectedInterestIds).toEqual(["philosophy"]);

    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("/api/v1/interests");
    expect(call[1].method).toBe("PUT");
    const headers = call[1].headers as Headers;
    expect(headers.get("X-CSRF-Token")).toBe("csrf-secure-123");
    expect(JSON.parse(String(call[1].body))).toEqual({ interests: ["philosophy"] });
  });

  it("fetches suggestions with optional limit query param", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: {
          catalogVersion: "1.0.0",
          selectedInterestIds: ["classic-fiction"],
          suggestions: SUGGESTIONS,
        },
        meta: { requestId: REQ_ID },
      }),
    );

    const client = createDiscoverApiClient({ fetchFn });
    const result = await client.getSuggestions(10);

    expect(result.catalogVersion).toBe("1.0.0");
    expect(result.suggestions).toHaveLength(1);
    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("/api/v1/discover/suggestions?limit=10");
  });

  it("throws DiscoverApiError on error envelope", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid interest id",
            requestId: REQ_ID,
          },
        },
        400,
      ),
    );

    const client = createDiscoverApiClient({ fetchFn });
    await expect(client.getSuggestions()).rejects.toBeInstanceOf(DiscoverApiError);
  });

  it("validates safe https URLs only", () => {
    expect(isSafeHttpsUrl("https://www.gutenberg.org/ebooks/1342")).toBe(true);
    expect(isSafeHttpsUrl("http://example.com")).toBe(false);
    expect(isSafeHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpsUrl(undefined)).toBe(false);
  });
});

describe("InterestPicker & DiscoverView", () => {
  it("renders taxonomy checkboxes and Save interests button", () => {
    const html = render(
      createElement(InterestPicker, {
        taxonomy: TAXONOMY,
        selectedInterestIds: ["classic-fiction"],
        onSave: () => undefined,
      }),
    );

    expect(html).toContain("Classic Fiction");
    expect(html).toContain("Philosophy");
    expect(html).toContain("Poetry");
    expect(html).toContain('checked=""');
    expect(html).toContain("Save interests");
  });

  it("renders curated public-domain suggestions with safe links and zero <img> tags", () => {
    const html = render(
      createElement(DiscoverView, {
        taxonomy: TAXONOMY,
        selectedInterestIds: ["classic-fiction"],
        suggestions: [
          ...SUGGESTIONS,
          {
            id: "unsafe-test",
            title: "<script>alert(1)</script> Book",
            authors: ["<b>Author</b>"],
            summary: "Summary <img src=x onerror=alert(1)>",
            language: "en",
            format: "txt",
            interestIds: ["poetry"],
            publicDomain: true,
          },
        ],
        onSaveInterests: () => undefined,
      }),
    );

    expect(html).toContain("Pride and Prejudice");
    expect(html).toContain("Jane Austen");
    expect(html).toContain("epub");
    expect(html).toContain("en");
    expect(html).toContain('href="https://www.gutenberg.org/ebooks/1342"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");

    const withCoverHtml = render(
      createElement(DiscoverView, {
        taxonomy: TAXONOMY,
        selectedInterestIds: ["classic-fiction"],
        suggestions: [
          {
            id: "pg-1342",
            title: "Pride and Prejudice",
            authors: ["Jane Austen"],
            summary: "A classic novel.",
            language: "en",
            format: "epub",
            interestIds: ["classic-fiction"],
            publicDomain: true,
            sourceUrl: "https://www.gutenberg.org/ebooks/1342",
            coverUrl: "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg",
          },
        ],
        onSaveInterests: () => undefined,
      }),
    );
    expect(withCoverHtml).toContain('src="/api/v1/catalog/items/pg-1342/cover"');
    expect(withCoverHtml).toContain('loading="lazy"');
  });

  it("renders trusted CatalogSuggestions and CatalogSearchPanel when catalog props are provided", () => {
    const catalogBook: CatalogBookDto = {
      catalogId: "gutenberg:1342",
      source: "gutenberg",
      externalId: "1342",
      title: "Pride and Prejudice",
      authors: ["Jane Austen"],
      languages: ["en"],
      subjects: ["Classic Fiction"],
      licenseStatus: "public_domain",
      attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      assets: [
        {
          assetId: "epub-1342",
          format: "epub",
          mimeType: "application/epub+zip",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain (US)",
          verifiedAt: "2026-12-28T10:00:00.000Z",
        },
      ],
      alreadyInLibrary: false,
    };

    const html = render(
      createElement(DiscoverView, {
        taxonomy: TAXONOMY,
        selectedInterestIds: ["classic-fiction"],
        catalogSuggestions: [catalogBook],
        catalogSearchResults: [],
        sourcesStatus: [
          { source: "openlibrary_ia", status: "timeout", itemCount: 0 },
          { source: "gutenberg", status: "ok", itemCount: 1 },
        ],
        onSaveInterests: () => undefined,
        onLoadCatalogSuggestions: () => undefined,
        onSearchCatalog: () => undefined,
        onAddCatalogBook: () => undefined,
      }),
    );

    expect(html).toContain('aria-label="Catalog suggestions"');
    expect(html).toContain('aria-label="Catalog search"');
    expect(html).toContain("Pride and Prejudice");
    expect(html).toContain("Public Domain (US)");
    expect(html).toContain("Add to library");
    expect(html).toContain("Open Library took too long to respond");
    expect(html).toContain('href="https://www.gutenberg.org/ebooks/1342"');
    expect(html).not.toContain('id="suggestions-heading"');
  });
});

describe("discover-api SWR caching", () => {
  it("caches interests and suggestions per accountId and skips cache when absent", async () => {
    const scopeA = "acct-discover-a";
    const scopeB = "acct-discover-b";
    clearAccountSwrCache(scopeA);
    clearAccountSwrCache(scopeB);

    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/discover/suggestions")) {
        return jsonResponse({
          data: {
            catalogVersion: "1.0.0",
            selectedInterestIds: ["classic-fiction"],
            suggestions: SUGGESTIONS,
          },
          meta: { requestId: REQ_ID },
        });
      }
      return jsonResponse({
        data: {
          selectedInterestIds: ["classic-fiction"],
          taxonomy: TAXONOMY,
        },
        meta: { requestId: REQ_ID },
      });
    });

    const unscoped = createDiscoverApiClient({ baseUrl: "/api/v1", fetchFn });
    await unscoped.getInterests();
    await unscoped.getSuggestions(10);
    expect(readCachedInterests(undefined)).toBeNull();
    expect(readCachedInterests(null)).toBeNull();
    expect(readCachedInterests(scopeA)).toBeNull();
    expect(readCachedDiscoverSuggestions(scopeA, 10)).toBeNull();

    const scopedA = createDiscoverApiClient({ baseUrl: "/api/v1", fetchFn, accountId: scopeA });
    await scopedA.getInterests();
    await scopedA.getSuggestions(10);

    expect(readCachedInterests(scopeA)?.selectedInterestIds).toEqual(["classic-fiction"]);
    expect(readCachedDiscoverSuggestions(scopeA, 10)?.suggestions).toHaveLength(1);
    expect(readCachedInterests(scopeB)).toBeNull();
    expect(readCachedDiscoverSuggestions(scopeB, 10)).toBeNull();

    clearAccountSwrCache(scopeA);
    clearAccountSwrCache(scopeB);
  });

  it("invalidates discover: cache prefix on PUT /interests and updates cached interests", async () => {
    const scope = "acct-discover-invalidate";
    clearAccountSwrCache(scope);

    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return jsonResponse({
          data: {
            selectedInterestIds: ["philosophy"],
            taxonomy: TAXONOMY,
          },
          meta: { requestId: REQ_ID },
        });
      }
      return jsonResponse({
        data: {
          catalogVersion: "1.0.0",
          selectedInterestIds: ["classic-fiction"],
          suggestions: SUGGESTIONS,
        },
        meta: { requestId: REQ_ID },
      });
    });

    const invalidated = vi.fn();
    const unsub = subscribeSwrInvalidation(scope, DISCOVER_CACHE_PREFIX, invalidated);

    const client = createDiscoverApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      accountId: scope,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-123" : undefined),
    });

    await client.getSuggestions(5);
    expect(readSwrCache(scope, buildDiscoverSuggestionsKey(5))).not.toBeNull();

    await client.updateInterests(["philosophy"]);

    expect(invalidated).toHaveBeenCalledTimes(1);
    expect(readSwrCache(scope, buildDiscoverSuggestionsKey(5))).toBeNull();
    expect(
      readSwrCache<InterestsData>(scope, DISCOVER_INTERESTS_KEY)?.data.selectedInterestIds,
    ).toEqual(["philosophy"]);

    unsub();
    clearAccountSwrCache(scope);
  });
});
