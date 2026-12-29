import { describe, expect, it, vi } from "vitest";
import type { CatalogEntry } from "@lector/domain";
import { deduplicateCatalogEntries } from "./dedupe.js";
import {
  createDoabOapenAdapter,
  createGutenbergIndexAdapter,
  createOpenLibraryIaAdapter,
  createWikisourceAdapter,
} from "./providers/index.js";
import {
  CatalogOutboundError,
  createSafeOutboundFetcher,
  isBlockedIpAddress,
  validateCatalogOutboundUrl,
  verifyMagicBytesPrefix,
} from "./safe-outbound-fetcher.js";
import { loadGutenbergSeedCatalogEntries } from "./seed-loader.js";

const PUBLIC_DNS = async () => [{ address: "93.184.216.34", family: 4 }];
const FIXED_TIME = "2026-12-28T00:00:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function redirectResponse(location: string, status = 302): Response {
  return new Response(null, {
    status,
    headers: { location },
  });
}

describe("safe-outbound-fetcher SSRF hardening", () => {
  it.each([
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "10.255.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.127.255.255",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "[::ffff:127.0.0.1]",
    "[::1]",
    "not-an-ip",
  ])("blocks unsafe IP address %s", (ip) => {
    expect(isBlockedIpAddress(ip)).toBe(true);
  });

  it.each([
    "93.184.216.34",
    "152.19.134.47",
    "207.241.224.2",
    "2606:2800:220:1:248:1893:25c8:1946",
  ])("allows public IP address %s", (ip) => {
    expect(isBlockedIpAddress(ip)).toBe(false);
  });

  it.each([
    "http://www.gutenberg.org/ebooks/1342",
    "file:///etc/passwd",
    "ftp://www.gutenberg.org/ebooks/1342",
    "data:text/html,<script>alert(1)</script>",
    "https://user:pass@www.gutenberg.org/ebooks/1342",
    "https://gutendex.com/books",
    "https://evil.com/book.epub",
    "https://www.gutenberg.org:8443/ebooks/1342",
    "https://127.0.0.1/secret",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::ffff:127.0.0.1]/",
    "https://[::ffff:169.254.169.254]/",
  ])("rejects disallowed URL %s", (rawUrl) => {
    expect(() => validateCatalogOutboundUrl(rawUrl)).toThrow(CatalogOutboundError);
  });

  it("allows allowlisted HTTPS URLs and gates arxiv behind option", () => {
    expect(validateCatalogOutboundUrl("https://www.gutenberg.org/ebooks/1342").hostname).toBe(
      "www.gutenberg.org",
    );
    expect(validateCatalogOutboundUrl("https://en.wikisource.org/w/api.php").hostname).toBe(
      "en.wikisource.org",
    );
    expect(() => validateCatalogOutboundUrl("https://export.arxiv.org/api/query")).toThrow(
      CatalogOutboundError,
    );
    expect(
      validateCatalogOutboundUrl("https://export.arxiv.org/api/query", { allowArxiv: true })
        .hostname,
    ).toBe("export.arxiv.org");
  });

  it("blocks request when DNS resolves to any blocked IP", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const fetcher = createSafeOutboundFetcher({
      dnsLookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ],
      fetchImpl,
    });

    await expect(fetcher.fetch("https://openlibrary.org/search.json?q=test")).rejects.toThrow(
      CatalogOutboundError,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends descriptive User-Agent and uses manual redirect handling", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
    const fetcher = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl,
    });

    const res = await fetcher.fetch("https://openlibrary.org/search.json?q=test");
    expect(res.ok).toBe(true);
    const [, init] = fetchImpl.mock.calls[0] ?? [];
    expect(init?.redirect).toBe("manual");
    const headers = new Headers(init?.headers);
    expect(headers.get("user-agent")).toContain("LectorReader/0.1");
  });

  it("rejects redirect hopping to a disallowed host", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      redirectResponse("https://evil.com/payload.epub"),
    );
    const fetcher = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl,
    });

    await expect(fetcher.fetch("https://archive.org/download/item/book.epub")).rejects.toThrow(
      CatalogOutboundError,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("follows valid redirects up to 3 hops and rejects > 3 redirects", async () => {
    let calls = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      calls += 1;
      if (calls <= 3) {
        return redirectResponse(`https://ia800100.us.archive.org/hop-${calls}.epub`);
      }
      return new Response("ok", { status: 200 });
    });
    const fetcher = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl,
    });

    const okRes = await fetcher.fetch("https://archive.org/download/item/book.epub");
    expect(okRes.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(4);

    const tooMany = vi.fn<typeof fetch>(async () =>
      redirectResponse("https://archive.org/download/item/next.epub"),
    );
    const fetcher2 = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: tooMany,
    });
    await expect(fetcher2.fetch("https://archive.org/download/item/start.epub")).rejects.toThrow(
      /redirect/i,
    );
    expect(tooMany).toHaveBeenCalledTimes(4);
  });
});

describe("verifyMagicBytesPrefix", () => {
  it("validates EPUB and PDF magic bytes and rejects fakes", () => {
    expect(verifyMagicBytesPrefix("epub", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe(
      true,
    );
    expect(verifyMagicBytesPrefix("epub", new TextEncoder().encode("<html>nope</html>"))).toBe(
      false,
    );
    expect(verifyMagicBytesPrefix("pdf", new TextEncoder().encode("%PDF-1.7\n"))).toBe(true);
    expect(verifyMagicBytesPrefix("pdf", new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(false);
  });

  it("rejects binary null-byte payloads masquerading as txt or html", () => {
    expect(verifyMagicBytesPrefix("txt", new TextEncoder().encode("Hello world"))).toBe(true);
    expect(verifyMagicBytesPrefix("html", new TextEncoder().encode("<h1>Hello</h1>"))).toBe(true);
    expect(verifyMagicBytesPrefix("txt", new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00]))).toBe(
      false,
    );
    expect(verifyMagicBytesPrefix("html", new Uint8Array([0x4d, 0x5a, 0x00, 0x03]))).toBe(false);
  });
});

describe("seed-loader", () => {
  it("converts real config/discovery-catalog.json with zero gutendex.com URLs", () => {
    const entries = loadGutenbergSeedCatalogEntries(undefined, { verifiedAt: FIXED_TIME });
    expect(entries.length).toBeGreaterThanOrEqual(10);
    for (const entry of entries) {
      expect(entry.source).toBe("gutenberg");
      expect(entry.catalogId).toMatch(/^cat_gutenberg_\d+$/);
      expect(entry.licenseStatus).toBe("public_domain");
      expect(entry.expiresAt).toBeNull();
      expect(entry.attributionUrl).not.toContain("gutendex.com");
      expect(entry.assets.length).toBeGreaterThanOrEqual(2);
      for (const asset of entry.assets) {
        expect(asset.downloadUrl).not.toContain("gutendex.com");
        expect(asset.deliveryMode).toBe("stream");
        expect(asset.directCorsAllowed).toBe(false);
        expect(asset.requiresGeneration).toBe(false);
        expect(asset.licenseLabel).toBe("Public Domain (US)");
      }
    }
  });
});

describe("gutenberg index adapter", () => {
  it("searches seeded entries locally without network calls", async () => {
    const seeded = loadGutenbergSeedCatalogEntries(undefined, { verifiedAt: FIXED_TIME });
    const adapter = createGutenbergIndexAdapter(seeded);
    const hits = await adapter.search({ query: "austen", limit: 5 });
    expect(hits.length).toBe(1);
    expect(hits[0]?.title).toContain("Pride and Prejudice");
  });
});

describe("doab-oapen adapter", () => {
  it("keeps allowlisted library.oapen.org PDF/EPUB and drops external publisher links", async () => {
    const payload = [
      {
        uuid: "doab-123",
        handle: "20.500.12854/123",
        metadata: [
          { key: "dc.title", value: "Open Access Handbook" },
          { key: "dc.contributor.author", value: "Doe, Jane" },
          { key: "dc.language", value: "en" },
          { key: "dc.date.issued", value: "2024" },
          { key: "dc.subject", value: "Science" },
        ],
        bitstreams: [
          {
            uuid: "b1",
            name: "handbook.pdf",
            mimeType: "application/pdf",
            sizeBytes: 12345,
            retrieveLink: "https://library.oapen.org/bitstream/id/b1/handbook.pdf",
          },
          {
            uuid: "b2",
            name: "handbook.epub",
            mimeType: "application/epub+zip",
            sizeBytes: 9999,
            retrieveLink: "https://library.oapen.org/bitstream/id/b2/handbook.epub",
          },
          {
            uuid: "b3",
            name: "publisher.pdf",
            mimeType: "application/pdf",
            retrieveLink: "https://publisher.example.com/download/handbook.pdf",
          },
          {
            uuid: "b4",
            name: "book.mobi",
            mimeType: "application/x-mobipocket-ebook",
            retrieveLink: "https://library.oapen.org/bitstream/id/b4/book.mobi",
          },
        ],
      },
      {
        uuid: "doab-external-only",
        handle: "20.500.12854/456",
        metadata: [{ key: "dc.title", value: "External Only Book" }],
        bitstreams: [
          {
            uuid: "b9",
            name: "ext.pdf",
            mimeType: "application/pdf",
            retrieveLink: "https://external-publisher.org/ext.pdf",
          },
        ],
      },
    ];

    const fetcher = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: vi.fn<typeof fetch>(async () => jsonResponse(payload)),
    });
    const adapter = createDoabOapenAdapter({ fetcher });
    const results = await adapter.search({ query: "handbook", verifiedAt: FIXED_TIME });

    expect(results).toHaveLength(1);
    expect(results[0]?.catalogId).toBe("cat_doab_doab-123");
    expect(results[0]?.licenseStatus).toBe("open_access");
    expect(results[0]?.assets.map((a) => a.format).sort()).toEqual(["epub", "pdf"]);
    expect(
      results[0]?.assets.every((a) => a.downloadUrl?.startsWith("https://library.oapen.org/")),
    ).toBe(true);
  });
});

describe("openlibrary-ia adapter", () => {
  it("excludes non-public items, rejects access-restricted-item, and caps MDAPI calls at 6", async () => {
    const mdapiCalls: string[] = [];
    const docs = [
      {
        key: "/works/OL1W",
        title: "Borrow Only Book",
        author_name: ["A"],
        ebook_access: "borrowable",
        ia: ["borrow-1"],
      },
      ...Array.from({ length: 8 }, (_, idx) => ({
        key: `/works/OL${idx + 2}W`,
        title: `Public Book ${idx + 1}`,
        author_name: ["Author Name"],
        language: ["eng"],
        ebook_access: "public",
        ia: [`ia-item-${idx + 1}`],
      })),
    ];

    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("openlibrary.org/search.json")) {
        return jsonResponse({ docs });
      }
      mdapiCalls.push(url);
      if (url.endsWith("/ia-item-1")) {
        return jsonResponse({
          metadata: { collection: ["inlibrary", "access-restricted-item"] },
          files: [{ name: "book.epub", format: "EPUB" }],
        });
      }
      return jsonResponse({
        metadata: { collection: ["americana"] },
        files: [{ name: "book.epub", format: "EPUB", size: "5000" }],
      });
    });

    const fetcher = createSafeOutboundFetcher({ dnsLookup: PUBLIC_DNS, fetchImpl });
    const adapter = createOpenLibraryIaAdapter({ fetcher });
    const results = await adapter.search({ query: "classic", limit: 10, verifiedAt: FIXED_TIME });

    expect(mdapiCalls).toHaveLength(6);
    expect(results.some((r) => r.title === "Borrow Only Book")).toBe(false);
    expect(results.some((r) => r.title === "Public Book 1")).toBe(false);
    expect(results).toHaveLength(5);
    expect(results[0]?.licenseStatus).toBe("public_domain");
    expect(results[0]?.assets[0]?.downloadUrl).toContain("https://archive.org/download/");
  });
});

describe("wikisource adapter", () => {
  it("builds ws-export URLs with requiresGeneration=true and rejects invalid lang codes", async () => {
    const fetcher = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse({
          query: {
            search: [{ pageid: 42, title: "Gitanjali", snippet: "<b>Poetry</b> collection" }],
          },
        }),
      ),
    });

    const adapter = createWikisourceAdapter({ fetcher });
    await expect(adapter.search({ query: "gitanjali", language: "../../" })).rejects.toThrow(
      /language/i,
    );

    const results = await adapter.search({
      query: "gitanjali",
      language: "en",
      verifiedAt: FIXED_TIME,
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.catalogId).toBe("cat_wikisource_en_42");
    expect(results[0]?.licenseStatus).toBe("public_domain");
    const epubAsset = results[0]?.assets.find((a) => a.format === "epub");
    expect(epubAsset?.requiresGeneration).toBe(true);
    expect(epubAsset?.downloadUrl).toContain("https://ws-export.wmcloud.org/");
    expect(epubAsset?.downloadUrl).toContain("lang=en");
    expect(results[0]?.description).toBe("Poetry collection");
  });

  it("strips nested script tags, whitespace/case variants, and unclosed tags from snippets", async () => {
    const fetcher = createSafeOutboundFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse({
          query: {
            search: [
              {
                pageid: 1,
                title: "Nested Script",
                snippet: "Before <scr<script>ipt>alert(1)</script > After",
              },
              {
                pageid: 2,
                title: "Cased Script",
                snippet:
                  'Safe <SCRIPT type="text/javascript">if (a < b) { evil(); }</ScRiPt\t\n> Text',
              },
              {
                pageid: 3,
                title: "Unclosed Script",
                snippet: "Prefix <scr<script>ipt>alert(1)",
              },
              {
                pageid: 4,
                title: "Scripture Tag",
                snippet: "<scripture>Sacred <b>verse</b></scripture>",
              },
              {
                pageid: 5,
                title: "Normal Snippet",
                snippet: '<span class="searchmatch">Tagore</span>   wrote  <b>Gitanjali</b>',
              },
              {
                pageid: 6,
                title: "Whitespace Script",
                snippet: "Lead <   script/src=x>alert(1)</   script   > Tail",
              },
            ],
          },
        }),
      ),
    });

    const adapter = createWikisourceAdapter({ fetcher });
    const results = await adapter.search({
      query: "test",
      language: "en",
      verifiedAt: FIXED_TIME,
    });

    expect(results.map((r) => r.description)).toEqual([
      "Before After",
      "Safe Text",
      "Prefix",
      "Sacred verse",
      "Tagore wrote Gitanjali",
      "Lead Tail",
    ]);
    for (const entry of results) {
      expect(entry.description ?? "").not.toMatch(/<\/?script/i);
      expect(entry.description ?? "").not.toContain("<");
    }
  });
});

describe("dedupe", () => {
  it("merges duplicate editions and preserves deduplicated alternateSources", () => {
    const base: CatalogEntry = {
      catalogId: "cat_openlibrary_ia_ol1",
      source: "openlibrary_ia",
      externalId: "ol1",
      title: "Pride and Prejudice",
      normalizedTitle: "pride and prejudice",
      authors: ["Jane Austen"],
      languages: ["en"],
      subjects: ["classic"],
      licenseStatus: "public_domain",
      attributionUrl: "https://openlibrary.org/works/OL1W",
      assets: [
        {
          assetId: "ol1-txt",
          format: "txt",
          mimeType: "text/plain",
          downloadUrl: "https://archive.org/download/pp/pp.txt",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain",
          verifiedAt: FIXED_TIME,
        },
      ],
      dedupeKey: "meta:pride and prejudice|austen|en",
      verifiedAt: FIXED_TIME,
    };

    const better: CatalogEntry = {
      ...base,
      catalogId: "cat_gutenberg_1342",
      source: "gutenberg",
      externalId: "1342",
      attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      assets: [
        {
          assetId: "pg-1342-epub",
          format: "epub",
          mimeType: "application/epub+zip",
          downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub3.images",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain (US)",
          verifiedAt: FIXED_TIME,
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
          verifiedAt: FIXED_TIME,
        },
      ],
    };

    const merged = deduplicateCatalogEntries([base, better, base]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.catalogId).toBe("cat_gutenberg_1342");
    expect(merged[0]?.alternateSources).toEqual([
      {
        source: "openlibrary_ia",
        catalogId: "cat_openlibrary_ia_ol1",
        externalId: "ol1",
        attributionUrl: "https://openlibrary.org/works/OL1W",
      },
    ]);
  });
});

describe("ingest-gutenberg-catalog", () => {
  it("parses quoted CSV commas, excludes non-Text & ambiguous entries, and enforces limit", async () => {
    const scriptUrl = new URL(
      "../../../../tooling/scripts/ingest-gutenberg-catalog.ts",
      import.meta.url,
    ).href;
    const mod = (await import(scriptUrl)) as {
      parseGutenbergCsvLine: (line: string) => string[];
      parseGutenbergCatalogCsv: (
        csv: string,
        opts?: { limit?: number; verifiedAt?: string },
      ) => CatalogEntry[];
    };

    expect(mod.parseGutenbergCsvLine('1342,Text,1998-06-01,"Pride, ""and"" Prejudice",en')).toEqual(
      ["1342", "Text", "1998-06-01", 'Pride, "and" Prejudice', "en"],
    );

    const csv = [
      "Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves",
      '1342,Text,1998-06-01,"Pride and Prejudice",en,"Austen, Jane","England -- Fiction",PR,"Best Books"',
      '999,Sound,2005-01-01,"Audio Book",en,"Speaker, A","Audio",PR,"Audio"',
      '555,Text,2010-01-01,"Australian Only Work",en,"Smith, Bob","GUTINDEX.AUS; Australia",PR,"Australia"',
      '84,Text,1993-10-01,"Frankenstein; or, The Modern Prometheus",en,"Shelley, Mary Wollstonecraft","Gothic",PR,"Horror"',
      '2701,Text,2001-07-01,"Moby Dick; Or, The Whale",en,"Melville, Herman","Whaling",PS,"Classics"',
    ].join("\n");

    const parsed = mod.parseGutenbergCatalogCsv(csv, { limit: 2, verifiedAt: FIXED_TIME });
    expect(parsed).toHaveLength(2);
    expect(parsed.map((e) => e.externalId)).toEqual(["1342", "84"]);
    expect(parsed[0]?.catalogId).toBe("cat_gutenberg_1342");
    expect(parsed[0]?.attributionUrl).not.toContain("gutendex.com");
  });
});
