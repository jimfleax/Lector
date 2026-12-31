import type {
  BookRepository,
  BookUpdatePatch,
  CatalogBookLookupPort,
  CatalogEntryRepository,
  CatalogImportReceipt,
  CatalogImportReceiptPort,
  CatalogProviderPort,
  CatalogProviderStateRepository,
  CatalogQueryCachePayload,
  CatalogQueryCacheRepository,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "@lector/application";
import {
  CatalogDownloadManifestEnvelopeSchema,
  CatalogImportResponseEnvelopeSchema,
  CatalogSearchEnvelopeSchema,
  CatalogSuggestionsEnvelopeSchema,
  DiscoverySuggestionsEnvelopeSchema,
} from "@lector/contracts";
import {
  CATALOG_LIMITS,
  type BookRecord,
  type CatalogEntry,
  type CatalogSource,
  type PublicId,
  type SessionRecord,
  type UserRecord,
} from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { CatalogOutboundError, type SafeOutboundFetcher } from "./catalog/safe-outbound-fetcher.js";
import { createFileDiscoveryCatalogPort } from "./discovery/catalog-loader.js";
import { getCsrfCookieName, getSessionCookieName } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const NOW = new Date("2026-12-28T12:00:00.000Z");
const SHA256_A = "a".repeat(64);
const SHA256_B = "b".repeat(64);
const OP_ID_1 = "11111111-1111-4111-8111-111111111111";

const fakeTokenService: SessionTokenService = {
  generateRawToken: () => "tok-default",
  hashToken: (raw: string) => `hash:${raw}`,
};

function makeUser(publicId: string, interests: string[] = ["classic-literature"]): UserRecord {
  return {
    publicId,
    status: "active",
    interests,
    preferences: {},
    schemaVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeSession(publicId: string, userId: string, rawToken: string): SessionRecord {
  return {
    publicId,
    userId,
    tokenHash: `hash:${rawToken}`,
    platform: "web",
    sessionVersion: 1,
    issuedAt: NOW,
    lastUsedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
  };
}

function makeCatalogEntry(overrides?: Partial<CatalogEntry>): CatalogEntry {
  return {
    catalogId: "cat_gutenberg_1342",
    source: "gutenberg",
    externalId: "1342",
    title: "Pride and Prejudice",
    normalizedTitle: "pride and prejudice",
    authors: ["Jane Austen"],
    languages: ["en"],
    subjects: ["classic-literature", "romance"],
    description: "A classic novel of manners.",
    publicationYear: 1813,
    licenseStatus: "public_domain",
    attributionUrl: "https://www.gutenberg.org/ebooks/1342",
    attributionNotice: "Public Domain (US) via Project Gutenberg.",
    assets: [
      {
        assetId: "pg-1342-epub",
        format: "epub",
        mimeType: "application/epub+zip",
        downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub3.images",
        estimatedSizeBytes: 1_000_000,
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "Public Domain (US)",
        verifiedAt: NOW.toISOString(),
      },
      {
        assetId: "pg-1342-txt",
        format: "txt",
        mimeType: "text/plain; charset=utf-8",
        downloadUrl: "https://www.gutenberg.org/files/1342/1342-0.txt",
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "Public Domain (US)",
        verifiedAt: NOW.toISOString(),
      },
    ],
    dedupeKey: "pride and prejudice|jane austen|en",
    popularityScore: 95,
    verifiedAt: NOW.toISOString(),
    expiresAt: null,
    ...overrides,
  };
}

function authHeaders(
  rawSessionToken: string,
  csrfToken = "csrf-123",
  withCsrfHeader = true,
): Record<string, string> {
  const sessionCookie = getSessionCookieName(false);
  const csrfCookie = getCsrfCookieName(false);
  const headers: Record<string, string> = {
    Cookie: `${sessionCookie}=${rawSessionToken}; ${csrfCookie}=${csrfToken}`,
    Origin: WEB_ORIGIN,
    "Content-Type": "application/json",
  };
  if (withCsrfHeader) {
    headers["X-CSRF-Token"] = csrfToken;
  }
  return headers;
}

function createCatalogHarness(options?: {
  entries?: CatalogEntry[];
  providers?: CatalogProviderPort[];
  outboundFetcher?: SafeOutboundFetcher;
  includeCatalogDeps?: boolean;
}) {
  const userStore = new Map<string, UserRecord>([
    ["user-1", makeUser("user-1", ["classic-literature"])],
    ["user-2", makeUser("user-2", ["history"])],
  ]);
  const sessionStore = new Map<string, SessionRecord>([
    ["hash:sess-1", makeSession("s-1", "user-1", "sess-1")],
    ["hash:sess-2", makeSession("s-2", "user-2", "sess-2")],
  ]);
  const bookStore = new Map<string, BookRecord>();
  const entryStore = new Map<string, CatalogEntry>();
  const cacheStore = new Map<string, { payload: CatalogQueryCachePayload; expiresAt: Date }>();
  const receiptStore = new Map<string, CatalogImportReceipt>();

  for (const e of options?.entries ?? [makeCatalogEntry()]) {
    entryStore.set(e.catalogId, e);
  }

  let idSeq = 1;
  const userRepo: UserRepository = {
    async findByPublicId(id) {
      return userStore.get(id) ?? null;
    },
    async create(user) {
      userStore.set(user.publicId, user);
      return user;
    },
    async update(publicId, patch: UserUpdatePatch) {
      const existing = userStore.get(publicId);
      if (!existing) return null;
      const updated = {
        ...existing,
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.interests !== undefined ? { interests: [...patch.interests] } : {}),
        ...(patch.preferences !== undefined ? { preferences: { ...patch.preferences } } : {}),
        updatedAt: patch.updatedAt,
      };
      userStore.set(publicId, updated);
      return updated;
    },
  };

  const sessionRepo: SessionRepository = {
    async create(session) {
      sessionStore.set(session.tokenHash, session);
      return session;
    },
    async findByTokenHash(tokenHash) {
      return sessionStore.get(tokenHash) ?? null;
    },
    async findByPublicId(ownerId, sessionId) {
      for (const s of sessionStore.values()) {
        if (s.userId === ownerId && s.publicId === sessionId) return s;
      }
      return null;
    },
    async touchLastUsed() {},
    async revoke() {
      return true;
    },
    async revokeAllForUser() {
      return 0;
    },
  };

  const bookRepo: BookRepository = {
    async create(book) {
      bookStore.set(`${book.ownerId}:${book.publicId}`, book);
      return book;
    },
    async findByPublicId(ownerId, publicId) {
      return bookStore.get(`${ownerId}:${publicId}`) ?? null;
    },
    async listByOwner(ownerId) {
      return {
        items: [...bookStore.values()].filter((b) => b.ownerId === ownerId && b.deletedAt === null),
        nextCursor: null,
      };
    },
    async update(ownerId, publicId, patch: BookUpdatePatch) {
      const existing = bookStore.get(`${ownerId}:${publicId}`);
      if (!existing) return null;
      const updated: BookRecord = {
        ...existing,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        updatedAt: patch.updatedAt,
      };
      bookStore.set(`${ownerId}:${publicId}`, updated);
      return updated;
    },
    async delete(ownerId, publicId) {
      return bookStore.delete(`${ownerId}:${publicId}`);
    },
  };

  const entryRepo: CatalogEntryRepository = {
    async querySuggestions(_filter, _now) {
      return [...entryStore.values()];
    },
    async findByCatalogId(catalogId, _now) {
      return entryStore.get(catalogId) ?? null;
    },
    async upsertMany(entries) {
      for (const e of entries) {
        entryStore.set(e.catalogId, e);
      }
    },
    async listByCatalogIds(ids) {
      return ids.map((id) => entryStore.get(id)).filter((e): e is CatalogEntry => e !== undefined);
    },
  };

  const cacheRepo: CatalogQueryCacheRepository = {
    async get(cacheKey, now) {
      const hit = cacheStore.get(cacheKey);
      if (!hit || hit.expiresAt <= now) return null;
      return hit.payload;
    },
    async set(cacheKey, payload, expiresAt) {
      cacheStore.set(cacheKey, { payload, expiresAt });
    },
  };

  const providerStateRepo: CatalogProviderStateRepository = {
    async consumeRateLimit() {
      return { allowed: true, remaining: 29 };
    },
    async getCircuitState() {
      return { state: "closed", consecutiveFailures: 0, openUntil: null };
    },
    async recordSuccess() {},
    async recordFailure() {
      return { state: "closed", consecutiveFailures: 1, openUntil: null };
    },
  };

  const importReceiptPort: CatalogImportReceiptPort = {
    async findByOwnerOperation(ownerId, operationId) {
      return receiptStore.get(`${ownerId}:${operationId}`) ?? null;
    },
    async recordReceipt(ownerId, operationId, bookId, sha256, catalogId) {
      receiptStore.set(`${ownerId}:${operationId}`, {
        ownerId,
        operationId,
        bookId,
        sha256,
        ...(catalogId !== undefined ? { catalogId } : {}),
      });
    },
  };

  const bookLookupPort: CatalogBookLookupPort = {
    async findByOwnerAndCatalogId(ownerId: PublicId, catalogId: string) {
      for (const book of bookStore.values()) {
        if (
          book.ownerId === ownerId &&
          book.deletedAt === null &&
          book.catalogProvenance?.catalogId === catalogId
        ) {
          return book;
        }
      }
      return null;
    },
    async listOwnedCatalogIds(ownerId: PublicId) {
      const ids: string[] = [];
      for (const book of bookStore.values()) {
        if (book.ownerId === ownerId && book.deletedAt === null && book.catalogProvenance) {
          ids.push(book.catalogProvenance.catalogId);
        }
      }
      return ids;
    },
    async listOwnedBooksForMatching(ownerId: PublicId) {
      const candidates = [];
      for (const book of bookStore.values()) {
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
    },
  };

  const outboundFetcher: SafeOutboundFetcher = options?.outboundFetcher ?? {
    fetch: vi.fn(async () => new Response("Not mocked", { status: 502 })),
  };

  const defaultProviders: CatalogProviderPort[] = options?.providers ?? [
    {
      source: "gutenberg",
      search: vi.fn(async () => ({ entries: [makeCatalogEntry()], nextCursor: null })),
    },
  ];

  const includeCatalog = options?.includeCatalogDeps !== false;

  const app = createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      isSecureCookies: false,
    },
    userRepo,
    sessionRepo,
    bookRepo,
    bookPreferencesRepo: {
      async findByBook() {
        return null;
      },
      async upsert() {
        throw new Error("unused");
      },
      async deleteByBook() {
        return false;
      },
    },
    collectionRepo: {
      async create() {
        throw new Error("unused");
      },
      async findByPublicId() {
        return null;
      },
      async listByOwner() {
        return { items: [], nextCursor: null };
      },
      async update() {
        return null;
      },
      async delete() {
        return false;
      },
    },
    collectionMembershipRepo: {
      async add() {
        throw new Error("unused");
      },
      async remove() {
        return false;
      },
      async deleteByCollection() {
        return 0;
      },
      async deleteByBook() {
        return 0;
      },
      async listBookIdsByCollection() {
        return [];
      },
    },
    readingProgressRepo: {
      async findByBook() {
        return null;
      },
      async upsert() {
        throw new Error("unused");
      },
      async deleteByBook() {
        return false;
      },
    },
    reviewRepo: {
      async findByOwnerAndBook() {
        return null;
      },
      async upsert() {
        throw new Error("unused");
      },
      async listByOwner() {
        return [];
      },
    },
    exportJobRepo: {
      async create() {
        throw new Error("unused");
      },
      async update() {
        throw new Error("unused");
      },
      async findByOwnerAndPublicId() {
        return null;
      },
      async listByOwner() {
        return [];
      },
    },
    exportDataSource: {
      async loadUserExportData() {
        throw new Error("unused");
      },
    },
    deletionJobRepo: {
      async create() {
        throw new Error("unused");
      },
      async findLatestByAccount() {
        return null;
      },
      async findByPublicId() {
        return null;
      },
      async findByResumeTokenHash() {
        return null;
      },
      async update() {
        throw new Error("unused");
      },
    },
    deletionExecutor: {
      async setUserDeleting() {},
      async runStep() {},
    },
    tokenService: fakeTokenService,
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => `22222222-2222-4222-8222-${String(idSeq++).padStart(12, "0")}`,
    },
    discoveryCatalogPort: createFileDiscoveryCatalogPort(),
    rateLimiter: null,
    ...(includeCatalog
      ? {
          catalogEntryRepo: entryRepo,
          catalogCacheRepo: cacheRepo,
          catalogProviderStateRepo: providerStateRepo,
          catalogProviders: defaultProviders,
          catalogOutboundFetcher: outboundFetcher,
          catalogImportReceiptPort: importReceiptPort,
          catalogBookLookupPort: bookLookupPort,
        }
      : {}),
  });

  return { app, bookStore, entryStore, outboundFetcher, defaultProviders };
}

describe("Open Catalog API routes", () => {
  it("returns 401 unauthenticated across all 4 catalog routes", async () => {
    const { app } = createCatalogHarness();

    const r1 = await app.request("/api/v1/catalog/suggestions");
    const r2 = await app.request("/api/v1/catalog/search?q=pride");
    const r3 = await app.request(
      "/api/v1/catalog/items/cat_gutenberg_1342/download?format=epub&mode=manifest",
    );
    const r4 = await app.request("/api/v1/catalog/items/cat_gutenberg_1342/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_ORIGIN },
      body: JSON.stringify({
        operationId: OP_ID_1,
        assetId: "pg-1342-epub",
        format: "epub",
        originalFilename: "pride.epub",
        sha256: SHA256_A,
        byteSize: 1024,
        storageTarget: "local_only",
      }),
    });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
    expect(r4.status).toBe(401);
  });

  it("returns 403 CSRF failure on POST /import without CSRF header", async () => {
    const { app } = createCatalogHarness();

    const res = await app.request("/api/v1/catalog/items/cat_gutenberg_1342/import", {
      method: "POST",
      headers: authHeaders("sess-1", "csrf-123", false),
      body: JSON.stringify({
        operationId: OP_ID_1,
        assetId: "pg-1342-epub",
        format: "epub",
        originalFilename: "pride.epub",
        sha256: SHA256_A,
        byteSize: 1024,
        storageTarget: "local_only",
      }),
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CSRF_REJECTED");
  });

  it("GET /suggestions executes 0 outbound HTTP calls and strips raw downloadUrl", async () => {
    const fetchSpy = vi.fn(async () => new Response("should not be called", { status: 500 }));
    const providerSpy = vi.fn(async () => ({ entries: [], nextCursor: null }));
    const { app } = createCatalogHarness({
      outboundFetcher: { fetch: fetchSpy },
      providers: [{ source: "gutenberg", search: providerSpy }],
    });

    const res = await app.request("/api/v1/catalog/suggestions?limit=10", {
      headers: authHeaders("sess-1"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "private, max-age=60, stale-while-revalidate=300",
    );
    expect(res.headers.get("Vary")).toContain("Cookie");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(providerSpy).not.toHaveBeenCalled();

    const etag = res.headers.get("ETag") ?? "";
    const notModified = await app.request("/api/v1/catalog/suggestions?limit=10", {
      headers: { ...authHeaders("sess-1"), "If-None-Match": etag },
    });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("Cache-Control")).toBe(
      "private, max-age=60, stale-while-revalidate=300",
    );
    expect(notModified.headers.get("Vary")).toContain("Cookie");

    const rawJson = await res.json();
    const parsed = CatalogSuggestionsEnvelopeSchema.parse(rawJson);
    expect(parsed.data.items).toHaveLength(1);
    const asset = parsed.data.items[0]?.assets[0] as Record<string, unknown>;
    expect("downloadUrl" in asset).toBe(false);
    expect(parsed.data.appliedFilters.topics).toEqual(["classic-literature"]);
  });

  it("GET /search returns partial 200 with sourcesStatus[] when one provider fails", async () => {
    const { app } = createCatalogHarness({
      providers: [
        {
          source: "gutenberg",
          search: vi.fn(async () => ({ entries: [makeCatalogEntry()], nextCursor: null })),
        },
        {
          source: "doab",
          search: vi.fn(async () => {
            throw new Error("Upstream 429");
          }),
        },
      ],
    });

    const res = await app.request("/api/v1/catalog/search?q=pride", {
      headers: authHeaders("sess-1"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "private, max-age=60, stale-while-revalidate=300",
    );
    expect(res.headers.get("Vary")).toContain("Cookie");
    const parsed = CatalogSearchEnvelopeSchema.parse(await res.json());
    expect(parsed.data.items).toHaveLength(1);
    const bySource = new Map<CatalogSource, string>(
      parsed.data.sourcesStatus.map((s) => [s.source, s.status]),
    );
    expect(bySource.get("gutenberg")).toBe("ok");
    expect(bySource.get("doab")).toBe("unavailable");
    const firstAsset = (parsed.data.items[0]?.assets[0] ?? {}) as Record<string, unknown>;
    expect("downloadUrl" in firstAsset).toBe(false);
  });

  it("emits alreadyInLibrary and libraryBookPublicId on GET /search and GET /suggestions?excludeInLibrary=false", async () => {
    const ownedBookId = "22222222-2222-4222-8222-222222222222";
    const { app, bookStore } = createCatalogHarness();
    bookStore.set(ownedBookId, {
      publicId: ownedBookId,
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

    const searchRes = await app.request("/api/v1/catalog/search?q=pride", {
      headers: authHeaders("sess-1"),
    });
    expect(searchRes.status).toBe(200);
    const searchParsed = CatalogSearchEnvelopeSchema.parse(await searchRes.json());
    expect(searchParsed.data.items[0]?.alreadyInLibrary).toBe(true);
    expect(searchParsed.data.items[0]?.libraryBookPublicId).toBe(ownedBookId);

    const suggRes = await app.request("/api/v1/catalog/suggestions?excludeInLibrary=false", {
      headers: authHeaders("sess-1"),
    });
    expect(suggRes.status).toBe(200);
    const suggParsed = CatalogSuggestionsEnvelopeSchema.parse(await suggRes.json());
    expect(suggParsed.data.items[0]?.alreadyInLibrary).toBe(true);
    expect(suggParsed.data.items[0]?.libraryBookPublicId).toBe(ownedBookId);
  });

  it("GET /search returns 503 when all providers fail", async () => {
    const { app } = createCatalogHarness({
      providers: [
        {
          source: "gutenberg",
          search: vi.fn(async () => {
            throw new Error("down");
          }),
        },
        {
          source: "doab",
          search: vi.fn(async () => {
            throw new Error("down");
          }),
        },
      ],
    });

    const res = await app.request("/api/v1/catalog/search?q=pride", {
      headers: authHeaders("sess-1"),
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CATALOG_UPSTREAM_UNAVAILABLE");
  });

  it("GET /download?mode=stream streams a >5 MB EPUB cleanly with strict headers", async () => {
    const chunkSize = 1024 * 1024; // 1 MB chunks
    const totalChunks = 6; // 6 MB total (>5 MB)
    const totalBytes = chunkSize * totalChunks;
    let produced = 0;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (produced >= totalChunks) {
          controller.close();
          return;
        }
        const chunk = new Uint8Array(chunkSize);
        if (produced === 0) {
          // Valid EPUB (ZIP PK\x03\x04) magic bytes
          chunk[0] = 0x50;
          chunk[1] = 0x4b;
          chunk[2] = 0x03;
          chunk[3] = 0x04;
        }
        chunk.fill(0x41, produced === 0 ? 4 : 0);
        produced += 1;
        controller.enqueue(chunk);
      },
    });

    const { app } = createCatalogHarness({
      outboundFetcher: {
        fetch: vi.fn(
          async () =>
            new Response(stream, {
              status: 200,
              headers: {
                "Content-Type": "application/epub+zip",
                "Content-Length": String(totalBytes),
              },
            }),
        ),
      },
    });

    const res = await app.request(
      "/api/v1/catalog/items/cat_gutenberg_1342/download?format=epub&mode=stream",
      { headers: authHeaders("sess-1") },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Content-Type")).toBe("application/epub+zip");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="pride-and-prejudice.epub"',
    );
    expect(res.headers.get("X-Lector-Catalog-Id")).toBe("cat_gutenberg_1342");
    expect(res.headers.get("X-Lector-Format")).toBe("epub");
    expect(res.headers.get("X-Lector-Source")).toBe("gutenberg");
    expect(res.headers.get("X-Lector-License")).toBe("public_domain");

    const received = new Uint8Array(await res.arrayBuffer());
    expect(received.byteLength).toBe(totalBytes);
    expect(received[0]).toBe(0x50);
    expect(received[1]).toBe(0x4b);
    expect(received[2]).toBe(0x03);
    expect(received[3]).toBe(0x04);
  });

  it("GET /download?mode=stream rejects fake .epub magic bytes with 415", async () => {
    const fakeBody = new TextEncoder().encode("<html>not an epub file at all</html>");
    const { app } = createCatalogHarness({
      outboundFetcher: {
        fetch: vi.fn(
          async () =>
            new Response(fakeBody, {
              status: 200,
              headers: { "Content-Type": "application/epub+zip" },
            }),
        ),
      },
    });

    const res = await app.request(
      "/api/v1/catalog/items/cat_gutenberg_1342/download?format=epub&mode=stream",
      { headers: authHeaders("sess-1") },
    );

    expect(res.status).toBe(415);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CATALOG_FORMAT_UNSUPPORTED");
  });

  it("GET /download?mode=stream rejects oversized upstream response with 413 and manifest hint", async () => {
    const { app } = createCatalogHarness({
      outboundFetcher: {
        fetch: vi.fn(
          async () =>
            new Response("oversized", {
              status: 200,
              headers: {
                "Content-Type": "application/epub+zip",
                "Content-Length": String(CATALOG_LIMITS.streamMaxBytes + 1024),
              },
            }),
        ),
      },
    });

    const res = await app.request(
      "/api/v1/catalog/items/cat_gutenberg_1342/download?format=epub&mode=stream",
      { headers: authHeaders("sess-1") },
    );

    expect(res.status).toBe(413);
    const body = (await res.json()) as {
      error: { code: string; details?: Array<{ hint?: string }> };
    };
    expect(body.error.code).toBe("CATALOG_FILE_TOO_LARGE");
    expect(body.error.details?.[0]?.hint).toBe("manifest");
  });

  it("GET /download?mode=stream rejects disallowed host with 403", async () => {
    const { app } = createCatalogHarness({
      outboundFetcher: {
        fetch: vi.fn(async () => {
          throw new CatalogOutboundError("CATALOG_HOST_BLOCKED", "Host blocked", 403);
        }),
      },
    });

    const res = await app.request(
      "/api/v1/catalog/items/cat_gutenberg_1342/download?format=epub&mode=stream",
      { headers: authHeaders("sess-1") },
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CATALOG_HOST_BLOCKED");
  });

  it("GET /download?mode=manifest returns valid CatalogDownloadManifestEnvelope", async () => {
    const { app } = createCatalogHarness();

    const res = await app.request(
      "/api/v1/catalog/items/cat_gutenberg_1342/download?format=epub&mode=manifest",
      { headers: authHeaders("sess-1") },
    );

    expect(res.status).toBe(200);
    const parsed = CatalogDownloadManifestEnvelopeSchema.parse(await res.json());
    expect(parsed.data.catalogId).toBe("cat_gutenberg_1342");
    expect(parsed.data.allowedHosts).toEqual(["www.gutenberg.org"]);
    expect(parsed.data.maxBytes).toBe(CATALOG_LIMITS.manifestMaxBytes);
    expect(parsed.data.attribution.source).toBe("gutenberg");
  });

  it("POST /import returns 201, replays 200 on same operationId, 409 on mismatch, and isolates owners", async () => {
    const { app } = createCatalogHarness();

    const importBody = {
      operationId: OP_ID_1,
      assetId: "pg-1342-epub",
      format: "epub",
      originalFilename: "pride-and-prejudice.epub",
      sha256: SHA256_A,
      byteSize: 512_000,
      storageTarget: "local_only",
    };

    const first = await app.request("/api/v1/catalog/items/cat_gutenberg_1342/import", {
      method: "POST",
      headers: authHeaders("sess-1"),
      body: JSON.stringify(importBody),
    });
    expect(first.status).toBe(201);
    const firstParsed = CatalogImportResponseEnvelopeSchema.parse(await first.json());
    expect(firstParsed.data.alreadyImported).toBe(false);
    expect(firstParsed.data.book.sourceType).toBe("open_catalog");
    expect(firstParsed.data.book.catalogProvenance?.catalogId).toBe("cat_gutenberg_1342");

    // Same operationId replay -> 200
    const replay = await app.request("/api/v1/catalog/items/cat_gutenberg_1342/import", {
      method: "POST",
      headers: authHeaders("sess-1"),
      body: JSON.stringify(importBody),
    });
    expect(replay.status).toBe(200);
    const replayParsed = CatalogImportResponseEnvelopeSchema.parse(await replay.json());
    expect(replayParsed.data.alreadyImported).toBe(true);
    expect(replayParsed.data.book.publicId).toBe(firstParsed.data.book.publicId);

    // Same operationId with different sha256 -> 409
    const mismatch = await app.request("/api/v1/catalog/items/cat_gutenberg_1342/import", {
      method: "POST",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ ...importBody, sha256: SHA256_B }),
    });
    expect(mismatch.status).toBe(409);
    const mismatchBody = (await mismatch.json()) as { error: { code: string } };
    expect(mismatchBody.error.code).toBe("CATALOG_IMPORT_CONFLICT");

    // User B cannot inspect User A's imported book
    const crossRead = await app.request(`/api/v1/books/${firstParsed.data.book.publicId}`, {
      headers: authHeaders("sess-2"),
    });
    expect(crossRead.status).toBe(404);
  });

  it("GET /discover/suggestions delegates to catalogDeps when configured and stays contract-valid", async () => {
    const { app } = createCatalogHarness({ includeCatalogDeps: true });

    const res = await app.request("/api/v1/discover/suggestions?limit=5", {
      headers: authHeaders("sess-1"),
    });

    expect(res.status).toBe(200);
    const parsed = DiscoverySuggestionsEnvelopeSchema.parse(await res.json());
    expect(parsed.data.catalogVersion).toBe("open-catalog-v1");
    expect(parsed.data.suggestions[0]?.id).toBe("pg-1342");
  });

  it("GET /discover/suggestions falls back gracefully when catalogDeps is unconfigured", async () => {
    const { app } = createCatalogHarness({ includeCatalogDeps: false });

    const res = await app.request("/api/v1/discover/suggestions?limit=5", {
      headers: authHeaders("sess-1"),
    });

    expect(res.status).toBe(200);
    const parsed = DiscoverySuggestionsEnvelopeSchema.parse(await res.json());
    expect(parsed.data.suggestions.length).toBeGreaterThan(0);
  });

  it("GET /catalog/items/:catalogId/cover proxies validated cover image and returns 404 when absent", async () => {
    const sampleJpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
    ]);
    const entryWithCover = makeCatalogEntry({
      catalogId: "cat_gutenberg_cover_1",
      coverUrl: "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg",
    });
    const entryNoCover = makeCatalogEntry({
      catalogId: "cat_gutenberg_no_cover",
    });
    const { app } = createCatalogHarness({
      includeCatalogDeps: true,
      entries: [entryWithCover, entryNoCover],
      outboundFetcher: {
        fetch: async () =>
          new Response(sampleJpeg, { status: 200, headers: { "Content-Type": "image/jpeg" } }),
      },
    });

    const okRes = await app.request("/api/v1/catalog/items/cat_gutenberg_cover_1/cover", {
      headers: authHeaders("sess-1"),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Type")).toBe("image/jpeg");
    expect(okRes.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const missingRes = await app.request("/api/v1/catalog/items/cat_gutenberg_no_cover/cover", {
      headers: authHeaders("sess-1"),
    });
    expect(missingRes.status).toBe(404);
  });

  it("GET /catalog/cover-lookup returns validated Open Library image or 204 when unmatched", async () => {
    const sampleJpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
    ]);
    const { app } = createCatalogHarness({
      includeCatalogDeps: true,
      outboundFetcher: {
        fetch: async (url) => {
          if (url.includes("openlibrary.org/search.json")) {
            if (url.includes("Missing")) {
              return new Response(JSON.stringify({ docs: [{}] }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              });
            }
            return new Response(JSON.stringify({ docs: [{ cover_i: 4242 }] }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(sampleJpeg, {
            status: 200,
            headers: { "Content-Type": "image/jpeg" },
          });
        },
      },
    });

    const hitRes = await app.request("/api/v1/catalog/cover-lookup?title=Gitanjali&author=Tagore", {
      headers: authHeaders("sess-1"),
    });
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get("Content-Type")).toBe("image/jpeg");

    const missRes = await app.request("/api/v1/catalog/cover-lookup?title=Missing", {
      headers: authHeaders("sess-1"),
    });
    expect(missRes.status).toBe(204);
  });
});
