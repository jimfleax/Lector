import type { BookRecord, CatalogEntry, CatalogFilter, CatalogSource } from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import {
  CatalogServiceError,
  type CatalogBookLookupPort,
  type CatalogCircuitSnapshot,
  type CatalogEntryRepository,
  type CatalogHashPort,
  type CatalogImportReceipt,
  type CatalogImportReceiptPort,
  type CatalogLogMetadata,
  type CatalogLoggerPort,
  type CatalogProviderPort,
  type CatalogProviderStateRepository,
  type CatalogQueryCachePayload,
  type CatalogQueryCacheRepository,
} from "./catalog-ports.js";
import {
  getSuggestedCatalogBooks,
  importCatalogBook,
  resolveCatalogDownload,
  searchCatalogBooks,
} from "./catalog-use-cases.js";
import type { BookRepository } from "./library-ports.js";

const NOW = new Date("2026-12-28T15:00:00.000Z");

function makeEntry(overrides?: Partial<CatalogEntry>): CatalogEntry {
  return {
    catalogId: "cat_gutenberg_1342",
    source: "gutenberg",
    externalId: "1342",
    title: "Pride and Prejudice",
    normalizedTitle: "pride and prejudice",
    authors: ["Jane Austen"],
    languages: ["en"],
    subjects: ["fiction", "romance"],
    publicationYear: 1813,
    licenseStatus: "public_domain",
    attributionUrl: "https://www.gutenberg.org/ebooks/1342",
    assets: [
      {
        assetId: "ast_pg_1342_epub",
        format: "epub",
        mimeType: "application/epub+zip",
        downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
        estimatedSizeBytes: 512_000,
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "Public Domain (US)",
        verifiedAt: NOW.toISOString(),
      },
    ],
    dedupeKey: "meta:pride and prejudice|austen|en",
    popularityScore: 100,
    verifiedAt: NOW.toISOString(),
    ...overrides,
  };
}

function makeInMemoryDeps(initialEntries: readonly CatalogEntry[] = []) {
  const entries = new Map<string, CatalogEntry>(initialEntries.map((e) => [e.catalogId, e]));
  const cache = new Map<string, { payload: CatalogQueryCachePayload; expiresAt: Date }>();
  const books = new Map<string, BookRecord>();
  const receipts = new Map<string, CatalogImportReceipt>();
  const circuitStates = new Map<CatalogSource, CatalogCircuitSnapshot>();
  const logs: Array<{ level: string; event: string; meta?: CatalogLogMetadata | undefined }> = [];
  let idCounter = 1;

  const entryRepo: CatalogEntryRepository = {
    querySuggestions: vi.fn(async (_filter: CatalogFilter, _now: Date) => [...entries.values()]),
    findByCatalogId: vi.fn(async (catalogId: string, now: Date) => {
      const entry = entries.get(catalogId) ?? null;
      if (entry === null) return null;
      if (entry.expiresAt && new Date(entry.expiresAt).getTime() <= now.getTime()) return null;
      return entry;
    }),
    upsertMany: vi.fn(async (items: readonly CatalogEntry[]) => {
      for (const item of items) {
        entries.set(item.catalogId, item);
      }
    }),
    listByCatalogIds: vi.fn(async (ids: readonly string[]) =>
      ids.map((id) => entries.get(id)).filter((e): e is CatalogEntry => e !== undefined),
    ),
  };

  const cacheRepo: CatalogQueryCacheRepository = {
    get: vi.fn(async (key: string, now: Date) => {
      const hit = cache.get(key);
      if (!hit || hit.expiresAt.getTime() <= now.getTime()) return null;
      return hit.payload;
    }),
    set: vi.fn(async (key: string, payload: CatalogQueryCachePayload, expiresAt: Date) => {
      cache.set(key, { payload, expiresAt });
    }),
  };

  const providerState: CatalogProviderStateRepository = {
    consumeRateLimit: vi.fn(async () => ({ allowed: true, remaining: 29 })),
    getCircuitState: vi.fn(async (provider: CatalogSource, now: Date) => {
      const existing = circuitStates.get(provider);
      if (!existing) {
        return { state: "closed" as const, consecutiveFailures: 0, openUntil: null };
      }
      if (
        existing.state === "open" &&
        existing.openUntil !== null &&
        existing.openUntil.getTime() <= now.getTime()
      ) {
        const halfOpen: CatalogCircuitSnapshot = {
          state: "half_open",
          consecutiveFailures: existing.consecutiveFailures,
          openUntil: null,
        };
        circuitStates.set(provider, halfOpen);
        return halfOpen;
      }
      return existing;
    }),
    recordSuccess: vi.fn(async (provider: CatalogSource) => {
      circuitStates.set(provider, {
        state: "closed",
        consecutiveFailures: 0,
        openUntil: null,
      });
    }),
    recordFailure: vi.fn(
      async (provider: CatalogSource, threshold: number, cooldownMs: number, now: Date) => {
        const prev = circuitStates.get(provider) ?? {
          state: "closed" as const,
          consecutiveFailures: 0,
          openUntil: null,
        };
        const consecutiveFailures = prev.consecutiveFailures + 1;
        const shouldOpen = prev.state === "half_open" || consecutiveFailures >= threshold;
        const next: CatalogCircuitSnapshot = shouldOpen
          ? {
              state: "open",
              consecutiveFailures,
              openUntil: new Date(now.getTime() + cooldownMs),
            }
          : { state: "closed", consecutiveFailures, openUntil: null };
        circuitStates.set(provider, next);
        return next;
      },
    ),
  };

  const bookRepo: BookRepository = {
    listByOwner: vi.fn(),
    findByPublicId: vi.fn(async (ownerId: string, bookId: string) => {
      const book = books.get(bookId) ?? null;
      if (book && book.ownerId === ownerId) return book;
      return null;
    }),
    findByContentFingerprint: vi.fn(async (ownerId: string, contentFingerprint: string) => {
      const normalized = contentFingerprint.toLowerCase();
      for (const book of books.values()) {
        if (book.ownerId === ownerId && book.contentFingerprint?.toLowerCase() === normalized) {
          return book;
        }
      }
      return null;
    }),
    create: vi.fn(async (book: BookRecord) => {
      books.set(book.publicId, book);
      return book;
    }),
    update: vi.fn(),
    delete: vi.fn(),
  };

  const bookLookup: CatalogBookLookupPort = {
    findByOwnerAndCatalogId: vi.fn(async (ownerId: string, catalogId: string) => {
      for (const book of books.values()) {
        if (book.ownerId === ownerId && book.catalogProvenance?.catalogId === catalogId) {
          return book;
        }
      }
      return null;
    }),
    listOwnedCatalogIds: vi.fn(async (ownerId: string) => {
      const ids: string[] = [];
      for (const book of books.values()) {
        if (book.ownerId === ownerId && book.catalogProvenance?.catalogId) {
          ids.push(book.catalogProvenance.catalogId);
        }
      }
      return ids;
    }),
    listOwnedBooksForMatching: vi.fn(async (ownerId: string) => {
      const candidates = [];
      for (const book of books.values()) {
        if (book.ownerId === ownerId && book.deletedAt == null) {
          candidates.push({
            publicId: book.publicId,
            title: book.title,
            authors: book.authors,
            language: book.language,
            deletedAt: book.deletedAt,
            catalogProvenance: book.catalogProvenance,
          });
        }
      }
      return candidates;
    }),
  };

  const receiptsPort: CatalogImportReceiptPort = {
    findByOwnerOperation: vi.fn(async (ownerId: string, operationId: string) => {
      return receipts.get(`${ownerId}::${operationId}`) ?? null;
    }),
    recordReceipt: vi.fn(
      async (
        ownerId: string,
        operationId: string,
        bookId: string,
        sha256: string,
        catalogId?: string,
      ) => {
        receipts.set(`${ownerId}::${operationId}`, {
          ownerId,
          operationId,
          bookId,
          sha256,
          catalogId,
        });
      },
    ),
  };

  const hash: CatalogHashPort = {
    sha256Hex: vi.fn((input: string) => `hash_${input.length}_${input.slice(0, 24)}`),
  };

  const logger: CatalogLoggerPort = {
    info: vi.fn((event, meta) => logs.push({ level: "info", event, meta })),
    warn: vi.fn((event, meta) => logs.push({ level: "warn", event, meta })),
    error: vi.fn((event, meta) => logs.push({ level: "error", event, meta })),
  };

  let currentNow = NOW;
  const clock = { now: () => currentNow };
  const ids = { generate: () => `book-${idCounter++}` };

  return {
    entries,
    cache,
    books,
    receipts,
    circuitStates,
    logs,
    setNow: (next: Date) => {
      currentNow = next;
    },
    deps: {
      entries: entryRepo,
      cache: cacheRepo,
      providerState,
      books: bookRepo,
      bookLookup,
      receipts: receiptsPort,
      hash,
      logger,
      clock,
      ids,
    },
  };
}

describe("getSuggestedCatalogBooks", () => {
  it("executes 0 provider calls, excludes library books, boosts interests, drops disabled formats", async () => {
    const owned = makeEntry({ catalogId: "cat_owned", title: "Owned Book" });
    const historyBook = makeEntry({
      catalogId: "cat_history",
      title: "History of Rome",
      subjects: ["history"],
      popularityScore: 10,
      dedupeKey: "meta:history of rome|gibbon|en",
    });
    const romanceBook = makeEntry({
      catalogId: "cat_romance",
      title: "Romance Novel",
      subjects: ["romance"],
      popularityScore: 200,
      dedupeKey: "meta:romance novel|smith|en",
    });
    const disabledOnly = makeEntry({
      catalogId: "cat_mobi_only",
      title: "MOBI Only",
      dedupeKey: "meta:mobi only|doe|en",
      assets: [
        {
          assetId: "ast_mobi",
          format: "mobi" as unknown as "epub",
          mimeType: "application/x-mobipocket-ebook",
          downloadUrl: "https://www.gutenberg.org/ebooks/1.mobi",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain",
          verifiedAt: NOW.toISOString(),
        },
      ],
    });
    const restricted = makeEntry({
      catalogId: "cat_restricted",
      title: "Restricted Book",
      licenseStatus: "borrow_only" as unknown as "public_domain",
      dedupeKey: "meta:restricted|x|en",
    });

    const env = makeInMemoryDeps([owned, historyBook, romanceBook, disabledOnly, restricted]);
    env.books.set("book-owned", {
      publicId: "book-owned",
      ownerId: "user-1",
      title: "Owned Book",
      authors: ["Jane Austen"],
      format: "epub",
      sources: [],
      sourceType: "open_catalog",
      catalogProvenance: {
        catalogId: "cat_owned",
        source: "gutenberg",
        externalId: "owned",
        assetId: "ast_1",
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/owned",
        originalFilename: "owned.epub",
        sha256: "abc",
        importedAt: NOW.toISOString(),
      },
      status: "want_to_read",
      createdAt: NOW,
      updatedAt: NOW,
      schemaVersion: 1,
    });

    const result = await getSuggestedCatalogBooks(
      env.deps,
      "user-1",
      { excludeInLibrary: true, sort: "relevance" },
      { userInterests: ["history"] },
    );

    expect(result.items.map((i) => i.catalogId)).toEqual(["cat_history", "cat_romance"]);
    expect(result.sourcesStatus.every((s) => s.status === "cached")).toBe(true);
    expect(result.nextCursor).toBeNull();
  });

  it("rejects inverted authorYearStart/authorYearEnd range with CATALOG_INVALID_FILTER", async () => {
    const env = makeInMemoryDeps([]);
    await expect(
      getSuggestedCatalogBooks(env.deps, "user-1", {
        authorYearStart: 2000,
        authorYearEnd: 1900,
      }),
    ).rejects.toMatchObject({
      code: "CATALOG_INVALID_FILTER",
      statusCode: 400,
    });
  });

  it("matches library books by metadata and exposes libraryBookPublicId when excludeInLibrary is false", async () => {
    const entry = makeEntry({
      catalogId: "cat_gutenberg_1342",
      title: "Pride and Prejudice",
      authors: ["Jane Austen"],
      languages: ["en"],
    });
    const env = makeInMemoryDeps([entry]);
    env.books.set("uploaded-book-id", {
      publicId: "uploaded-book-id",
      ownerId: "user-1",
      title: "Pride and Prejudice: Annotated",
      authors: ["Austen, Jane"],
      language: "en-US",
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: NOW }],
      status: "want_to_read",
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      schemaVersion: 1,
    });

    const excluded = await getSuggestedCatalogBooks(env.deps, "user-1", {
      excludeInLibrary: true,
    });
    expect(excluded.items).toHaveLength(0);

    const included = await getSuggestedCatalogBooks(env.deps, "user-1", {
      excludeInLibrary: false,
    });
    expect(included.items).toHaveLength(1);
    expect(included.items[0]?.alreadyInLibrary).toBe(true);
    expect(included.items[0]?.libraryBookPublicId).toBe("uploaded-book-id");
  });
});

describe("searchCatalogBooks", () => {
  it("validates at least one search criterion", async () => {
    const env = makeInMemoryDeps([]);
    await expect(
      searchCatalogBooks({ ...env.deps, providers: [] }, "user-1", {}),
    ).rejects.toMatchObject({
      code: "CATALOG_INVALID_FILTER",
      statusCode: 400,
    });
  });

  it("serves cache hits without calling providers", async () => {
    const env = makeInMemoryDeps([]);
    const provider: CatalogProviderPort = {
      source: "gutenberg",
      search: vi.fn(async () => ({ entries: [makeEntry()] })),
    };

    const first = await searchCatalogBooks({ ...env.deps, providers: [provider] }, "user-1", {
      q: "pride and prejudice",
    });
    expect(first.cacheHit).toBe(false);
    expect(first.items).toHaveLength(1);
    expect(provider.search).toHaveBeenCalledTimes(1);

    const second = await searchCatalogBooks({ ...env.deps, providers: [provider] }, "user-1", {
      q: "pride and prejudice",
    });
    expect(second.cacheHit).toBe(true);
    expect(second.items).toHaveLength(1);
    expect(second.sourcesStatus[0]?.status).toBe("cached");
    expect(provider.search).toHaveBeenCalledTimes(1);
  });

  it("degrades partially on single-provider timeout/429 and deduplicates with alternateSources", async () => {
    const env = makeInMemoryDeps([]);
    const pgEntry = makeEntry({
      catalogId: "cat_gutenberg_1342",
      source: "gutenberg",
      dedupeKey: "meta:pride and prejudice|austen|en",
    });
    const wsEntry = makeEntry({
      catalogId: "cat_wikisource_1342",
      source: "wikisource",
      externalId: "Pride_and_Prejudice",
      attributionUrl: "https://en.wikisource.org/wiki/Pride_and_Prejudice",
      dedupeKey: "meta:pride and prejudice|austen|en",
    });

    const gutenberg: CatalogProviderPort = {
      source: "gutenberg",
      search: vi.fn(async () => ({ entries: [pgEntry] })),
    };
    const wikisource: CatalogProviderPort = {
      source: "wikisource",
      search: vi.fn(async () => ({ entries: [wsEntry] })),
    };
    const doab: CatalogProviderPort = {
      source: "doab",
      search: vi.fn(async () => {
        throw new CatalogServiceError("CATALOG_RATE_LIMITED", 429, "rate limited", {
          retryAfterSec: 30,
        });
      }),
    };

    const result = await searchCatalogBooks(
      { ...env.deps, providers: [gutenberg, wikisource, doab] },
      "user-1",
      { q: "pride" },
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.catalogId).toBe("cat_gutenberg_1342");
    expect(result.items[0]?.alternateSources).toEqual([
      { catalogId: "cat_wikisource_1342", source: "wikisource" },
    ]);
    const doabStatus = result.sourcesStatus.find((s) => s.source === "doab");
    expect(doabStatus).toMatchObject({ status: "rate_limited", itemCount: 0, retryAfterSec: 30 });
  });

  it("marks search results (fresh and cached) alreadyInLibrary with libraryBookPublicId via alternateSources", async () => {
    const env = makeInMemoryDeps([]);
    const pgEntry = makeEntry({
      catalogId: "cat_gutenberg_1342",
      source: "gutenberg",
      dedupeKey: "meta:pride and prejudice|austen|en",
    });
    const wsEntry = makeEntry({
      catalogId: "cat_wikisource_1342",
      source: "wikisource",
      externalId: "Pride_and_Prejudice",
      attributionUrl: "https://en.wikisource.org/wiki/Pride_and_Prejudice",
      dedupeKey: "meta:pride and prejudice|austen|en",
    });
    env.books.set("ws-owned-book", {
      publicId: "ws-owned-book",
      ownerId: "user-1",
      title: "Different Title",
      authors: ["Someone Else"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: NOW }],
      sourceType: "open_catalog",
      catalogProvenance: {
        catalogId: "cat_wikisource_1342",
        source: "wikisource",
        externalId: "Pride_and_Prejudice",
        assetId: "ws-epub",
        licenseStatus: "public_domain",
        attributionUrl: "https://en.wikisource.org/wiki/Pride_and_Prejudice",
        originalFilename: "pride.epub",
        sha256: "a".repeat(64),
        importedAt: NOW.toISOString(),
      },
      status: "want_to_read",
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      schemaVersion: 1,
    });

    const gutenberg: CatalogProviderPort = {
      source: "gutenberg",
      search: vi.fn(async () => ({ entries: [pgEntry] })),
    };
    const wikisource: CatalogProviderPort = {
      source: "wikisource",
      search: vi.fn(async () => ({ entries: [wsEntry] })),
    };

    const fresh = await searchCatalogBooks(
      { ...env.deps, providers: [gutenberg, wikisource] },
      "user-1",
      { q: "pride" },
    );
    expect(fresh.items[0]?.alreadyInLibrary).toBe(true);
    expect(fresh.items[0]?.libraryBookPublicId).toBe("ws-owned-book");

    const cached = await searchCatalogBooks(
      { ...env.deps, providers: [gutenberg, wikisource] },
      "user-1",
      { q: "pride" },
    );
    expect(cached.cacheHit).toBe(true);
    expect(cached.items[0]?.alreadyInLibrary).toBe(true);
    expect(cached.items[0]?.libraryBookPublicId).toBe("ws-owned-book");
  });

  it("throws 503 CATALOG_UPSTREAM_UNAVAILABLE when all providers fail with no cache", async () => {
    const env = makeInMemoryDeps([]);
    const failing: CatalogProviderPort = {
      source: "gutenberg",
      search: vi.fn(async () => {
        throw new Error("boom");
      }),
    };

    await expect(
      searchCatalogBooks({ ...env.deps, providers: [failing] }, "user-1", { q: "austen" }),
    ).rejects.toMatchObject({
      code: "CATALOG_UPSTREAM_UNAVAILABLE",
      statusCode: 503,
    });
  });

  it("opens circuit breaker after threshold and recovers in half_open", async () => {
    const env = makeInMemoryDeps([]);
    let shouldFail = true;
    const provider: CatalogProviderPort = {
      source: "gutenberg",
      search: vi.fn(async () => {
        if (shouldFail) throw new Error("upstream down");
        return { entries: [makeEntry()] };
      }),
    };

    const config = { circuitFailureThreshold: 2, circuitCooldownMs: 10_000 };
    await expect(
      searchCatalogBooks({ ...env.deps, providers: [provider], config }, "user-1", { q: "alpha" }),
    ).rejects.toMatchObject({ code: "CATALOG_UPSTREAM_UNAVAILABLE", statusCode: 503 });
    await expect(
      searchCatalogBooks({ ...env.deps, providers: [provider], config }, "user-1", { q: "beta" }),
    ).rejects.toMatchObject({ code: "CATALOG_UPSTREAM_UNAVAILABLE", statusCode: 503 });

    // Circuit is now OPEN — provider should NOT be called
    await expect(
      searchCatalogBooks({ ...env.deps, providers: [provider], config }, "user-1", { q: "gamma" }),
    ).rejects.toMatchObject({ code: "CATALOG_UPSTREAM_UNAVAILABLE", statusCode: 503 });
    expect(provider.search).toHaveBeenCalledTimes(2);

    // Advance clock past cooldown -> HALF_OPEN -> succeeds -> CLOSED
    shouldFail = false;
    env.setNow(new Date(NOW.getTime() + 15_000));
    const recovered = await searchCatalogBooks(
      { ...env.deps, providers: [provider], config },
      "user-1",
      { q: "delta" },
    );
    expect(recovered.items).toHaveLength(1);
    expect(provider.search).toHaveBeenCalledTimes(3);
    expect(env.circuitStates.get("gutenberg")?.state).toBe("closed");
  });

  it("logs metadata only and never leaks raw query combined with userId", async () => {
    const env = makeInMemoryDeps([]);
    const provider: CatalogProviderPort = {
      source: "gutenberg",
      search: vi.fn(async () => ({ entries: [makeEntry()] })),
    };

    const secretQuery = "very-private-search-phrase";
    const secretUser = "user-secret-999";
    await searchCatalogBooks({ ...env.deps, providers: [provider] }, secretUser, {
      q: secretQuery,
    });

    const serialized = JSON.stringify(env.logs);
    expect(serialized).not.toContain(secretQuery);
    expect(serialized).not.toContain(secretUser);
  });
});

describe("resolveCatalogDownload", () => {
  it("rejects missing item with 404 CATALOG_ITEM_NOT_FOUND", async () => {
    const env = makeInMemoryDeps([]);
    await expect(
      resolveCatalogDownload(env.deps, "cat_missing", { format: "epub" }),
    ).rejects.toMatchObject({ code: "CATALOG_ITEM_NOT_FOUND", statusCode: 404 });
  });

  it("rejects disabled format with 415 CATALOG_FORMAT_UNSUPPORTED", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    await expect(
      resolveCatalogDownload(env.deps, "cat_gutenberg_1342", {
        format: "mobi" as unknown as "epub",
      }),
    ).rejects.toMatchObject({ code: "CATALOG_FORMAT_UNSUPPORTED", statusCode: 415 });
  });

  it("rejects restricted license with 403 CATALOG_RIGHTS_RESTRICTED", async () => {
    const env = makeInMemoryDeps([
      makeEntry({ licenseStatus: "borrow_only" as unknown as "public_domain" }),
    ]);
    await expect(
      resolveCatalogDownload(env.deps, "cat_gutenberg_1342", { format: "epub" }),
    ).rejects.toMatchObject({ code: "CATALOG_RIGHTS_RESTRICTED", statusCode: 403 });
  });

  it("rejects disallowed host with 403 CATALOG_HOST_BLOCKED", async () => {
    const env = makeInMemoryDeps([
      makeEntry({
        assets: [
          {
            assetId: "ast_evil",
            format: "epub",
            mimeType: "application/epub+zip",
            downloadUrl: "https://evil.example.com/book.epub",
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: false,
            licenseLabel: "Public Domain",
            verifiedAt: NOW.toISOString(),
          },
        ],
      }),
    ]);
    await expect(
      resolveCatalogDownload(env.deps, "cat_gutenberg_1342", { format: "epub" }),
    ).rejects.toMatchObject({ code: "CATALOG_HOST_BLOCKED", statusCode: 403 });
  });

  it("rejects oversized stream with 413 CATALOG_FILE_TOO_LARGE and manifest hint", async () => {
    const env = makeInMemoryDeps([
      makeEntry({
        assets: [
          {
            assetId: "ast_big",
            format: "pdf",
            mimeType: "application/pdf",
            downloadUrl: "https://library.oapen.org/bitstream/id/123.pdf",
            estimatedSizeBytes: 60 * 1024 * 1024,
            deliveryMode: "manifest",
            directCorsAllowed: true,
            requiresGeneration: false,
            licenseLabel: "CC BY 4.0",
            verifiedAt: NOW.toISOString(),
          },
        ],
      }),
    ]);

    await expect(
      resolveCatalogDownload(env.deps, "cat_gutenberg_1342", { format: "pdf", mode: "stream" }),
    ).rejects.toMatchObject({
      code: "CATALOG_FILE_TOO_LARGE",
      statusCode: 413,
      hint: "manifest",
    });
  });

  it("returns validated descriptor for allowed asset", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    const resolved = await resolveCatalogDownload(env.deps, "cat_gutenberg_1342", {
      format: "epub",
      mode: "stream",
    });

    expect(resolved.targetUrl).toBe("https://www.gutenberg.org/ebooks/1342.epub.images");
    expect(resolved.mode).toBe("stream");
    expect(resolved.allowedHosts).toEqual(["www.gutenberg.org"]);
    expect(resolved.suggestedFilename).toMatch(/\.epub$/);
  });
});

describe("importCatalogBook", () => {
  const baseInput = {
    catalogId: "cat_gutenberg_1342",
    operationId: "op-1",
    assetId: "ast_pg_1342_epub",
    format: "epub" as const,
    originalFilename: "pride-and-prejudice.epub",
    sha256: "a".repeat(64),
    byteSize: 512_000,
    storageTarget: "local_only" as const,
  };

  it("creates book with open_catalog provenance and replays idempotently", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    const first = await importCatalogBook(env.deps, "user-a", baseInput);
    expect(first.alreadyImported).toBe(false);
    expect(first.replayed).toBe(false);
    expect(first.book.ownerId).toBe("user-a");
    expect(first.book.sourceType).toBe("open_catalog");
    expect(first.book.catalogProvenance?.catalogId).toBe("cat_gutenberg_1342");

    const replay = await importCatalogBook(env.deps, "user-a", baseInput);
    expect(replay.alreadyImported).toBe(true);
    expect(replay.replayed).toBe(true);
    expect(replay.book.publicId).toBe(first.book.publicId);
  });

  it("throws 409 CATALOG_IMPORT_CONFLICT on reused operationId with different payload", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    await importCatalogBook(env.deps, "user-a", baseInput);

    await expect(
      importCatalogBook(env.deps, "user-a", {
        ...baseInput,
        sha256: "b".repeat(64),
      }),
    ).rejects.toMatchObject({
      code: "CATALOG_IMPORT_CONFLICT",
      statusCode: 409,
    });
  });

  it("returns existing book with alreadyImported: true when catalogId already in library", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    const first = await importCatalogBook(env.deps, "user-a", baseInput);
    const second = await importCatalogBook(env.deps, "user-a", {
      ...baseInput,
      operationId: "op-2",
    });

    expect(second.alreadyImported).toBe(true);
    expect(second.replayed).toBe(false);
    expect(second.book.publicId).toBe(first.book.publicId);
  });

  it("isolates users so user-b cannot collide with user-a operationId or catalogId", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    const userABook = await importCatalogBook(env.deps, "user-a", baseInput);
    const userBBook = await importCatalogBook(env.deps, "user-b", {
      ...baseInput,
      sha256: "c".repeat(64),
    });

    expect(userBBook.alreadyImported).toBe(false);
    expect(userBBook.book.ownerId).toBe("user-b");
    expect(userBBook.book.publicId).not.toBe(userABook.book.publicId);
  });

  it("deduplicates catalog import against an existing library book with identical SHA-256 hash", async () => {
    const env = makeInMemoryDeps([makeEntry()]);
    const existingBook: BookRecord = {
      publicId: "existing-upload-id",
      ownerId: "user-a",
      title: "Pride and Prejudice (uploaded)",
      authors: ["Jane Austen"],
      format: "epub",
      contentFingerprint: baseInput.sha256.toLowerCase(),
      sources: [{ kind: "web_upload", importedAt: new Date("2026-01-01T00:00:00.000Z") }],
      status: "want_to_read",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      schemaVersion: 1,
    };
    await env.deps.books.create(existingBook);

    const res = await importCatalogBook(env.deps, "user-a", {
      ...baseInput,
      operationId: "op-dup-hash",
      sha256: baseInput.sha256.toUpperCase(),
    });
    expect(res.alreadyImported).toBe(true);
    expect(res.replayed).toBe(false);
    expect(res.book.publicId).toBe("existing-upload-id");
    expect(env.deps.books.create).toHaveBeenCalledTimes(1);
  });
});
