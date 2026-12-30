import type {
  BookRecord,
  CatalogBookDto,
  CatalogDownloadManifest,
  CatalogSourceStatus,
} from "@lector/contracts";
import { ImportValidationError } from "@lector/reader-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { PUBLIC_SWR_SCOPE, invalidateSwrCache, writeSwrCache } from "../lib/swr-cache.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}
import { CatalogBookCard } from "./CatalogBookCard.js";
import { CatalogSearchPanel } from "./CatalogSearchPanel.js";
import { CatalogSuggestions } from "./CatalogSuggestions.js";
import { CatalogApiError, createCatalogApiClient } from "./catalog-api.js";
import {
  CATALOG_SUGGESTIONS_PREFIX,
  buildCatalogSuggestionsKey,
  formatCatalogSourcesStatus,
  reconcileCatalogBooksWithLibrary,
  runCatalogImportPipeline,
  selectBestCatalogAsset,
  toSafeCatalogErrorMessage,
  useCatalog,
} from "./useCatalog.js";

const REQ_ID = "00000000-0000-4000-8000-000000000001";
const OP_ID = "22222222-2222-4222-8222-222222222222";
const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-28T10:00:00.000Z";
const SHA256_SAMPLE = "a".repeat(64);

function makeCatalogBook(overrides: Partial<CatalogBookDto> = {}): CatalogBookDto {
  return {
    catalogId: "gutenberg:1342",
    source: "gutenberg",
    externalId: "1342",
    title: "Pride and Prejudice",
    authors: ["Jane Austen"],
    languages: ["en"],
    subjects: ["Fiction", "Classic Literature"],
    licenseStatus: "public_domain",
    attributionUrl: "https://www.gutenberg.org/ebooks/1342",
    assets: [
      {
        assetId: "gutenberg:1342:epub",
        format: "epub",
        mimeType: "application/epub+zip",
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "Public Domain (US)",
        verifiedAt: ISO_NOW,
      },
    ],
    ...overrides,
  };
}

function makeBookRecord(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Pride and Prejudice",
    authors: ["Jane Austen"],
    format: "epub",
    originalFileName: "pride-and-prejudice.epub",
    fileSizeBytes: 512,
    contentFingerprint: SHA256_SAMPLE,
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "want_to_read",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

describe("catalog-api", () => {
  it("fetches suggestions and parses envelope with query params", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: {
          items: [makeCatalogBook()],
          appliedFilters: { topics: ["fiction"], languages: ["en"], sort: "popular" },
          sourcesStatus: [{ source: "gutenberg", status: "ok", itemCount: 1 }],
        },
        page: { limit: 10, nextCursor: null },
      }),
    );

    const client = createCatalogApiClient({ baseUrl: "/api/v1", fetchFn });
    const res = await client.getSuggestions({
      topics: "fiction",
      languages: "en",
      sort: "popular",
      limit: 10,
    });

    expect(res.data.items).toHaveLength(1);
    expect(res.data.sourcesStatus[0]?.source).toBe("gutenberg");
    expect(res.page.limit).toBe(10);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "/api/v1/catalog/suggestions?topics=fiction&languages=en&sort=popular&limit=10",
    );
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("include");
  });

  it("searches catalog and parses search envelope", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: {
          items: [makeCatalogBook()],
          appliedFilters: { sort: "relevance", publicDomainOnly: true },
          sourcesStatus: [
            { source: "gutenberg", status: "ok", itemCount: 1 },
            { source: "openlibrary_ia", status: "timeout", itemCount: 0 },
          ],
          cacheHit: false,
        },
        page: { limit: 20, nextCursor: "abc" },
      }),
    );

    const client = createCatalogApiClient({ fetchFn });
    const res = await client.searchCatalog({
      q: "austen",
      publicDomainOnly: true,
      limit: 20,
    });

    expect(res.data.items[0]?.catalogId).toBe("gutenberg:1342");
    expect(res.page.nextCursor).toBe("abc");
    const [url] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/catalog/search?");
    expect(url).toContain("q=austen");
    expect(url).toContain("publicDomainOnly=true");
  });

  it("fetches download manifest and parses envelope", async () => {
    const manifest: CatalogDownloadManifest = {
      catalogId: "gutenberg:1342",
      assetId: "gutenberg:1342:epub",
      format: "epub",
      mimeType: "application/epub+zip",
      downloadUrl: "https://www.gutenberg.org/cache/epub/1342/pg1342.epub",
      allowedHosts: ["www.gutenberg.org"],
      suggestedFilename: "pg1342.epub",
      maxBytes: 10_000_000,
      expectedSha256: null,
      requiresGeneration: false,
      expiresAt: ISO_NOW,
      attribution: {
        source: "gutenberg",
        licenseStatus: "public_domain",
        licenseLabel: "Public Domain (US)",
        attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      },
    };

    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: manifest,
        meta: { requestId: REQ_ID },
      }),
    );

    const client = createCatalogApiClient({ fetchFn });
    const res = await client.getCatalogDownloadManifest(
      "gutenberg:1342",
      "epub",
      "gutenberg:1342:epub",
    );

    expect(res.downloadUrl).toBe(manifest.downloadUrl);
    const [url] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "/api/v1/catalog/items/gutenberg%3A1342/download?mode=manifest&format=epub&assetId=gutenberg%3A1342%3Aepub",
    );
  });

  it("sends X-CSRF-Token from __Host-lector_csrf and lector_csrf on POST import", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: { book: makeBookRecord(), alreadyImported: false },
        meta: { requestId: REQ_ID },
      }),
    );

    const secureClient = createCatalogApiClient({
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "secure-token-1" : undefined),
    });
    const res = await secureClient.importCatalogBook("gutenberg:1342", {
      operationId: OP_ID,
      assetId: "gutenberg:1342:epub",
      format: "epub",
      originalFilename: "pride-and-prejudice.epub",
      sha256: SHA256_SAMPLE,
      byteSize: 512,
    });

    expect(res.alreadyImported).toBe(false);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/catalog/items/gutenberg%3A1342/import");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    const headers = init.headers as Headers;
    expect(headers.get("X-CSRF-Token")).toBe("secure-token-1");
    expect(JSON.parse(String(init.body))).toMatchObject({
      operationId: OP_ID,
      storageTarget: "local_only",
    });

    const fallbackClient = createCatalogApiClient({
      fetchFn,
      getCookie: (name) => (name === "lector_csrf" ? "fallback-token-2" : undefined),
    });
    await fallbackClient.importCatalogBook("gutenberg:1342", {
      assetId: "gutenberg:1342:epub",
      format: "epub",
      originalFilename: "pride-and-prejudice.epub",
      sha256: SHA256_SAMPLE,
      byteSize: 512,
    });
    const [, init2] = fetchFn.mock.calls[1] as unknown as [string, RequestInit];
    expect((init2.headers as Headers).get("X-CSRF-Token")).toBe("fallback-token-2");
    expect(JSON.parse(String(init2.body)).operationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("downloads stream bytes with metadata and enforces client-side size cap", async () => {
    const payload = new TextEncoder().encode("hello book bytes");
    const fetchFn = vi.fn(
      async () =>
        new Response(payload, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": 'attachment; filename="../evil/book.txt"',
            "X-Catalog-License-Label": "Public Domain (US)",
            "Content-Length": String(payload.byteLength),
          },
        }),
    );

    const client = createCatalogApiClient({ fetchFn });
    const stream = await client.downloadCatalogItemStream("gutenberg:1", "txt");
    expect(stream.bytes).toEqual(payload);
    expect(stream.contentType).toContain("text/plain");
    expect(stream.filename).toBe("book.txt");
    expect(stream.licenseLabel).toBe("Public Domain (US)");

    const cappedClient = createCatalogApiClient({ fetchFn, maxDownloadBytes: 4 });
    await expect(
      cappedClient.downloadCatalogItemStream("gutenberg:1", "txt"),
    ).rejects.toMatchObject({ code: "CATALOG_FILE_TOO_LARGE", status: 413 });
  });

  it("parses 429 Retry-After header and never echoes unsafe URLs", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: "CATALOG_RATE_LIMITED",
            message: "Too many requests",
            requestId: REQ_ID,
          },
        },
        429,
        { "Retry-After": "42" },
      ),
    );

    const client = createCatalogApiClient({ fetchFn });
    let caught: unknown;
    try {
      await client.searchCatalog({ q: "javascript:alert(1)" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CatalogApiError);
    const apiError = caught as CatalogApiError;
    expect(apiError.status).toBe(429);
    expect(apiError.code).toBe("CATALOG_RATE_LIMITED");
    expect(apiError.retryAfterSec).toBe(42);
    expect(apiError.message).not.toContain("javascript:");
  });
});

function CatalogProbe({
  apiClient,
  onState,
}: {
  readonly apiClient: ReturnType<typeof createCatalogApiClient>;
  readonly onState: (state: ReturnType<typeof useCatalog>) => void;
}) {
  const state = useCatalog({ apiClient, autoLoadSuggestions: false });
  onState(state);
  return null;
}

describe("useCatalog & import pipeline", () => {
  it("does not trigger fetch on mount when autoLoadSuggestions is false", () => {
    const fetchFn = vi.fn();
    const apiClient = createCatalogApiClient({ fetchFn });
    let capturedState: ReturnType<typeof useCatalog> | undefined;

    renderToStaticMarkup(
      createElement(CatalogProbe, {
        apiClient,
        onState: (state) => {
          capturedState = state;
        },
      }),
    );
    expect(fetchFn).not.toHaveBeenCalled();
    expect(capturedState?.suggestions).toEqual([]);
    expect(capturedState?.loadingSuggestions).toBe(false);
  });

  it("selectBestCatalogAsset prefers epub > pdf > txt > html and respects preference", () => {
    const base = makeCatalogBook().assets[0];
    if (!base) {
      throw new Error("Expected fixture asset");
    }
    const assets = [
      { ...base, assetId: "a-html", format: "html" as const },
      { ...base, assetId: "a-txt", format: "txt" as const },
      { ...base, assetId: "a-pdf", format: "pdf" as const },
    ];
    expect(selectBestCatalogAsset(assets)?.assetId).toBe("a-pdf");
    expect(selectBestCatalogAsset(assets, "txt")?.assetId).toBe("a-txt");
    expect(
      selectBestCatalogAsset([...assets, { ...base, assetId: "a-epub", format: "epub" }])?.assetId,
    ).toBe("a-epub");
    expect(selectBestCatalogAsset([])).toBeNull();
  });

  it("validates bytes BEFORE storing in fileStore and calls POST /import with operationId", async () => {
    const callOrder: string[] = [];
    const bytes = new TextEncoder().encode("Valid plain text chapter content.");
    const apiClient = {
      getSuggestions: vi.fn(),
      searchCatalog: vi.fn(),
      getCatalogDownloadManifest: vi.fn(),
      downloadCatalogItemStream: vi.fn(async () => {
        callOrder.push("download");
        return {
          bytes,
          contentType: "text/plain",
          filename: "book.txt",
          licenseLabel: "Public Domain (US)",
        };
      }),
      importCatalogBook: vi.fn(async (_id, body) => {
        callOrder.push("import");
        expect(body.operationId).toBe(OP_ID);
        expect(body.sha256).toBe(SHA256_SAMPLE);
        return { book: makeBookRecord(), alreadyImported: false };
      }),
    };
    const fileStore = {
      saveFile: vi.fn(async () => {
        callOrder.push("store");
      }),
    };
    const validateFn = vi.fn(async () => {
      callOrder.push("validate");
      return {
        format: "txt" as const,
        fileName: "book.txt",
        byteLength: bytes.byteLength,
        contentFingerprint: SHA256_SAMPLE,
      };
    });

    const book = makeCatalogBook({
      assets: [
        {
          assetId: "gutenberg:1342:txt",
          format: "txt",
          mimeType: "text/plain",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain (US)",
          verifiedAt: ISO_NOW,
        },
      ],
    });

    const result = await runCatalogImportPipeline({
      book,
      apiClient,
      fileStore,
      validateFn,
      operationId: OP_ID,
    });

    expect(result.book.publicId).toBe(BOOK_ID);
    expect(callOrder).toEqual(["download", "validate", "import", "store"]);
    expect(fileStore.saveFile).toHaveBeenCalledTimes(1);
    expect(fileStore.saveFile).toHaveBeenCalledWith(BOOK_ID, expect.any(File));
    expect(apiClient.importCatalogBook).toHaveBeenCalledTimes(1);
  });

  it("rejects corrupt/malicious bytes without calling fileStore.saveFile or POST /import", async () => {
    const apiClient = {
      getSuggestions: vi.fn(),
      searchCatalog: vi.fn(),
      getCatalogDownloadManifest: vi.fn(),
      downloadCatalogItemStream: vi.fn(async () => ({
        bytes: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
        contentType: "application/epub+zip",
        filename: "bad.epub",
        licenseLabel: "Public Domain (US)",
      })),
      importCatalogBook: vi.fn(),
    };
    const fileStore = {
      saveFile: vi.fn(),
    };
    const validateFn = vi.fn(async () => {
      throw new ImportValidationError("INVALID_MAGIC_BYTES", "Bad EPUB signature");
    });

    await expect(
      runCatalogImportPipeline({
        book: makeCatalogBook(),
        apiClient,
        fileStore,
        validateFn,
        operationId: OP_ID,
      }),
    ).rejects.toBeInstanceOf(ImportValidationError);

    expect(fileStore.saveFile).not.toHaveBeenCalled();
    expect(apiClient.importCatalogBook).not.toHaveBeenCalled();
  });

  it("maps offline errors to a safe message", () => {
    expect(toSafeCatalogErrorMessage(new TypeError("Failed to fetch"))).toContain("Offline");
  });
});

describe("CatalogBookCard", () => {
  it("escapes XSS payloads, hides unsafe URLs, and shows generation notice & In library state", () => {
    const maliciousBook = makeCatalogBook({
      title: "<script>alert(1)</script> Book",
      authors: ["<b>Evil</b>"],
      subjects: ["<img src=x onerror=alert(1)>"],
      coverUrl: "javascript:alert(1)" as unknown as string,
      attributionUrl: "http://insecure.example.com/book" as unknown as string,
      alreadyInLibrary: true,
      assets: [
        {
          assetId: "a1",
          format: "epub",
          mimeType: "application/epub+zip",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: true,
          licenseLabel: "CC BY 4.0",
          verifiedAt: ISO_NOW,
        },
        {
          assetId: "a2",
          format: "pdf",
          mimeType: "application/pdf",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "CC BY 4.0",
          verifiedAt: ISO_NOW,
        },
      ],
    });

    const html = render(
      createElement(CatalogBookCard, {
        book: maliciousBook,
        onAddToLibrary: () => undefined,
      }),
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;Evil&lt;/b&gt;");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("http://insecure.example.com");
    expect(html).not.toMatch(/<img\b/i);
    expect(html).toContain("Prepared when you add it — may take a moment");
    expect(html).toContain("CC BY 4.0");
    expect(html).toContain("In library");
    expect(html).not.toContain("Add to library");
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
  });

  it("renders same-origin proxied cover image for safe https coverUrl and monogram fallback otherwise", () => {
    const html = render(
      createElement(CatalogBookCard, {
        book: makeCatalogBook({
          catalogId: "cat_openlibrary_1342",
          coverUrl: "https://covers.openlibrary.org/b/id/1342-M.jpg",
        }),
        onAddToLibrary: () => undefined,
      }),
    );

    expect(html).toContain("<img");
    expect(html).toContain('src="/api/v1/catalog/items/cat_openlibrary_1342/cover"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain("lector-book-poster");
    expect(html).toContain('href="https://www.gutenberg.org/ebooks/1342"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Public Domain (US)");
    expect(html).toContain("Add to library");
    expect(html).not.toContain("In library");

    const noCoverHtml = render(
      createElement(CatalogBookCard, {
        book: makeCatalogBook(),
        onAddToLibrary: () => undefined,
      }),
    );
    expect(noCoverHtml).not.toMatch(/<img\b/i);
    expect(noCoverHtml).toContain("lector-book-poster");
  });
});

describe("CatalogSuggestions & CatalogSearchPanel", () => {
  it("renders filter controls, sources status, and loading/empty/error states", () => {
    const html = render(
      createElement(CatalogSuggestions, {
        items: [],
        sourcesStatus: [{ source: "gutenberg", status: "ok", itemCount: 0 }],
        loading: false,
        error: null,
        onLoadSuggestions: () => undefined,
        onAddToLibrary: () => undefined,
      }),
    );

    expect(html).toContain("Topic");
    expect(html).toContain("Language");
    expect(html).toContain("Format");
    expect(html).toContain("Sort");
    expect(html).toContain("No book suggestions match these filters");
  });

  it("renders partial-degradation sourcesStatus banner clearly in CatalogSearchPanel", () => {
    const statuses: CatalogSourceStatus[] = [
      { source: "gutenberg", status: "ok", itemCount: 1 },
      { source: "openlibrary_ia", status: "timeout", itemCount: 0 },
    ];
    expect(formatCatalogSourcesStatus(statuses)).toContain("Open Library took too long to respond");

    const html = render(
      createElement(CatalogSearchPanel, {
        items: [makeCatalogBook()],
        sourcesStatus: statuses,
        loading: false,
        error: null,
        onSearch: () => undefined,
        onAddToLibrary: () => undefined,
      }),
    );

    expect(html).toContain(
      "Open Library took too long to respond — showing books from other sources",
    );
    expect(html).toContain("Public domain only");
    expect(html).toContain('data-slot="checkbox"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain("Pride and Prejudice");
  });
});

describe("reconcileCatalogBooksWithLibrary", () => {
  const baseLibraryBook: BookRecord = {
    publicId: BOOK_ID,
    ownerId: "33333333-3333-4333-8333-333333333333",
    title: "Pride and Prejudice: Annotated",
    authors: ["Austen, Jane"],
    language: "en-US",
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "want_to_read",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    schemaVersion: 1,
  };

  it("marks matched catalog books alreadyInLibrary with libraryBookPublicId via provenance or metadata", () => {
    const items: CatalogBookDto[] = [
      makeCatalogBook({ catalogId: "cat_gutenberg_1342", alreadyInLibrary: false }),
      makeCatalogBook({
        catalogId: "cat_gutenberg_2701",
        externalId: "2701",
        title: "Moby-Dick",
        authors: ["Herman Melville"],
        alreadyInLibrary: false,
      }),
    ];

    const reconciled = reconcileCatalogBooksWithLibrary(items, [baseLibraryBook]);
    expect(reconciled[0]?.alreadyInLibrary).toBe(true);
    expect(reconciled[0]?.libraryBookPublicId).toBe(BOOK_ID);
    expect(reconciled[1]?.alreadyInLibrary).toBe(false);
    expect(reconciled[1]?.libraryBookPublicId).toBeUndefined();

    const firstReconciled = reconciled[0];
    if (!firstReconciled) {
      throw new Error("Expected reconciled catalog book");
    }
    const html = render(
      createElement(CatalogBookCard, {
        book: firstReconciled,
        onAddToLibrary: () => undefined,
      }),
    );
    expect(html).toContain("In library");
    expect(html).not.toContain("Add to library");
  });

  it("reverts stale alreadyInLibrary only when libraryComplete is true", () => {
    const items: CatalogBookDto[] = [
      makeCatalogBook({
        catalogId: "cat_gutenberg_2701",
        externalId: "2701",
        title: "Moby-Dick",
        authors: ["Herman Melville"],
        alreadyInLibrary: true,
        libraryBookPublicId: BOOK_ID,
      }),
    ];

    const incomplete = reconcileCatalogBooksWithLibrary(items, [], { libraryComplete: false });
    expect(incomplete).toBe(items);
    expect(incomplete[0]?.alreadyInLibrary).toBe(true);
    expect(incomplete[0]?.libraryBookPublicId).toBe(BOOK_ID);

    const complete = reconcileCatalogBooksWithLibrary(items, [], { libraryComplete: true });
    expect(complete[0]?.alreadyInLibrary).toBe(false);
    expect(complete[0]?.libraryBookPublicId).toBeUndefined();
  });

  it("returns the original array reference when no item state changes", () => {
    const items: CatalogBookDto[] = [
      makeCatalogBook({
        catalogId: "cat_gutenberg_1342",
        alreadyInLibrary: true,
        libraryBookPublicId: BOOK_ID,
      }),
    ];

    const reconciled = reconcileCatalogBooksWithLibrary(items, [baseLibraryBook], {
      libraryComplete: true,
    });
    expect(reconciled).toBe(items);
  });
});

describe("useCatalog SWR caching", () => {
  it("builds canonical cache keys for catalog suggestions", () => {
    expect(buildCatalogSuggestionsKey({ limit: 10, sort: "popular" })).toBe(
      buildCatalogSuggestionsKey({ sort: "popular", limit: 10 }),
    );
    expect(buildCatalogSuggestionsKey()).toBe(`${CATALOG_SUGGESTIONS_PREFIX}{}`);
  });

  it("seeds initial suggestions and sourcesStatus from PUBLIC_SWR_SCOPE cache", () => {
    invalidateSwrCache(PUBLIC_SWR_SCOPE, CATALOG_SUGGESTIONS_PREFIX, { broadcast: false });

    const cachedBook = makeCatalogBook({ title: "Cached Suggestion" });
    const cachedStatuses: CatalogSourceStatus[] = [
      { source: "gutenberg", status: "ok", itemCount: 1 },
    ];
    writeSwrCache(PUBLIC_SWR_SCOPE, buildCatalogSuggestionsKey(), {
      items: [cachedBook],
      sourcesStatus: cachedStatuses,
    });

    const fetchFn = vi.fn();
    const apiClient = createCatalogApiClient({ fetchFn });
    let capturedState: ReturnType<typeof useCatalog> | undefined;

    renderToStaticMarkup(
      createElement(CatalogProbe, {
        apiClient,
        onState: (state) => {
          capturedState = state;
        },
      }),
    );

    expect(fetchFn).not.toHaveBeenCalled();
    expect(capturedState?.suggestions).toEqual([cachedBook]);
    expect(capturedState?.sourcesStatus).toEqual(cachedStatuses);
    expect(capturedState?.loadingSuggestions).toBe(false);

    invalidateSwrCache(PUBLIC_SWR_SCOPE, CATALOG_SUGGESTIONS_PREFIX, { broadcast: false });
  });
});
