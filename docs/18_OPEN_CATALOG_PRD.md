# Lector — Open-Source Ebook Catalog Integration PRD
**Document ID:** `18_OPEN_CATALOG_PRD.md` *(Proposed Extension to Canonical Set v1.0)*  
**Version:** 0.1 — Draft for Review & Decision-Log Amendment  
**Date:** 28 December 2026  
**Status:** Approved per user request (2026-12-28) via [ADR 0018](./adr/0018-open-catalog-integration.md); implementation follows the phased rollout order in Section 9.1 (monorepo placement resolved to `apps/api/src/catalog/` per ADR 0018).  
**Target Platform:** Web Alpha first (Hono REST API + React/Vite + OPFS/Drive); Electron Desktop adapter in subsequent phase

# 1. Purpose, Context & Governance
## 1.1 Problem Statement
Lector's v1.0 specification restricts initial discovery to user-selected interests and curated suggestions without integrating external book catalogues, and requires users to supply their own files via desktop import or Google Picker. For a new user signing into the web alpha with an empty Google Drive, this creates a cold-start barrier: there is no immediate, legal, in-app path to discover and import readable books into Lector.

This PRD specifies a bounded, zero-additional-cost Open Catalog integration that connects Lector to open-source, DRM-free, public-domain and open-access repositories. It exposes three core REST endpoints under `/api/v1/catalog` (plus a supporting library-registration endpoint) to:

1. Return filtered, interest-aware suggested books.  
2. Search across enabled open catalogs programmatically.  
3. Download or hand off supported, validated ebook formats directly into Lector's user storage model.

## 1.2 Governance & Relationship to Frozen Baseline v1.0
Following Lector's documentation change-control rules (`00_README.md` Section 7 and 13_DECISION_LOG.md Section 5), this document does not silently override frozen v1.0 decisions:

* **Baseline Conflict Requiring Approval:** `01_PRODUCT_PRD.md` Section 6.7 scopes initial discovery to user-selected interests and curated suggestions without dependency on an external global book catalogue, and Section 8 lists "Full external book-catalogue aggregation" as a non-goal. Prior to merging Stage 1 code, the product owner must record an append-only amendment in `13_DECISION_LOG.md` capturing: the affected decision/requirement ID, reason and supporting evidence, impact on scope/architecture/privacy/security/budget/delivery sequence, migration and backward-compatibility consequences, changed tests/acceptance criteria, and explicit approval.  
* **Relationship to Existing Discovery Route:** Lector's baseline API already defines `GET /api/v1/discover/suggestions` (`03_SYSTEM_ARCHITECTURE.md` / `05_API_SPECIFICATION.md`). Once approved, `GET /api/v1/catalog/suggestions` serves as the filterable open-catalog backing endpoint, while `/api/v1/discover/suggestions` can either delegate to it internally or remain an alias for backward compatibility.  
* **Decision Classification Used Here:**  
  * **Proposed Product Decisions (`PD-CAT-xx`)** — require explicit product-owner sign-off.  
  * **Proposed Technical Decisions (`TD-CAT-xx`)** — proposed architecture choices extending `T-01` through `T-55`.  
  * **Open Validation Items (`OV-CAT-xx`)** — provider, quota, or legal items that must be proven by prototype or review before release.  
* **Preserved Invariants:** Existing Lector guarantees remain unchanged—user-owned book storage (no central Lector ebook bucket), narrow `drive.file` OAuth scope (`T-30`), untrusted-input hardening (`T-42`, `T-43`), offline resilience (`T-21`–`T-27`), metadata-only logging (`T-46`), no hidden paid usage (`T-38`), and non-blocking app startup (`02_TECHNICAL_PRD.md` §3.2).

## 1.3 Alignment with Lector Product Principles
* **Reading quality first & one coherent product:** Imported open-catalog books enter the same `books` library model and `ReaderEngine` shell as locally uploaded files; unsupported formats are filtered out before display (`T-17`, `T-20`).  
* **Offline resilience & durable progress:** Once downloaded, catalog books live in browser OPFS (or the desktop Lector-managed directory) and optional user Google Drive (`My Drive/Lector/Books/`), keeping reading, annotations, and progress functional offline even if an upstream catalog becomes unavailable (`T-21`–`T-23`).  
* **User ownership & privacy by design:** Searches send only the user's explicit query/filter parameters—never reading history, highlights, notes, or Google identity tokens—to external catalogs.  
* **Low-cost engineering & no hidden charges:** Relies on open, keyless public endpoints and free machine-readable catalog dumps; quota exhaustion fails closed with clear UI states rather than routing to paid APIs, proxies, or central object storage.

# 2. Scope, Non-Goals & Users
## 2.1 In Scope
* **PD-CAT-01:** Programmatic suggestions based on user-saved Discovery interests, language, format, subject/topic, source, publication/author era, and sort filters (`GET /api/v1/catalog/suggestions`).  
* **PD-CAT-02:** Programmatic multi-source search returning normalized, deduplicated book records with verified downloadable format assets (`GET /api/v1/catalog/search`).  
* **PD-CAT-03:** Safe download delivery of supported, DRM-free formats via streaming proxy or validated client download manifest (`GET /api/v1/catalog/items/:catalogId/download`), paired with an idempotent library registration endpoint (`POST /api/v1/catalog/items/:catalogId/import`).  
* **PD-CAT-04:** Strict restriction to public-domain and explicitly open-access works (no lending/CDL/borrow-only records).  
* **PD-CAT-05:** Format gating controlled by Lector's **Format Capability Matrix** (`01_PRODUCT_PRD.md` Section 7), exposing only formats enabled for the current release (Alpha-supported subset first).  
* **PD-CAT-06:** Handoff to Lector's hardened file-import validation pipeline (`T-43`), OPFS/managed-folder download lifecycle (`T-21`–`T-23`), and opt-in Google Drive upload flow (`My Drive/Lector/Books/`).

## 2.2 Explicit Non-Goals (Out of Scope for This Feature)
* Full global commercial catalogue aggregation (Google Books paid/restricted licensing, Amazon, Goodreads, or publisher catalogs).  
* DRM decryption, Controlled Digital Lending (CDL), borrow-only scans, or scraping HTML web pages.  
* Central Lector cloud object storage (S3/R2/Vercel Blob) caching or mirroring third-party ebook binaries; Cloudflare R2 remains reserved for encrypted database backups (`T-54`).  
* Public social feeds, community star ratings, or cross-user review sharing (ratings/reviews stay private via `/books/:bookId/review`).  
* Bulk live crawling of upstream APIs on user requests or server startup.  
* Introducing paid proxies, commercial book-metadata APIs, paid rate-limiting services, or paid serverless add-ons.  
* `CBZ` / comics support (`T-18`, deferred in v1.0).  
* Sending catalog queries or book metadata to the AI subsystem without explicit per-action user consent (`T-34`, `T-35`).

## 2.3 Target User Scenarios
* **New Web Alpha Reader:** Signs in (with 18+ attestation, India-first alpha) with an empty Drive, picks interests (`Fiction`, `History`, `Science`, `English`/`Bengali`/`Hindi`), views filtered suggestions, clicks **Add to Library**, and starts reading within seconds without manually hunting for EPUBs.  
* **Learning-Oriented & Multilingual Reader:** Searches Indian-language classics via Wikisource (`hi`, `bn`, `ta`, `sa`) or peer-reviewed open-access non-fiction via DOAB/OAPEN, imports into OPFS, and uses Lector's vocabulary/annotation/contextual AI workflow.  
* **Multi-Device Reader:** Imports an open-catalog EPUB once, optionally saves it to `My Drive/Lector/Books/` (`drive.file`), and reads across web and (later) desktop with synced progress and preserved catalog provenance.  
* **Local-Only Desktop Reader (Post-Alpha):** Browses and imports open-catalog books straight into the Lector-managed local directory without connecting Google Drive (`T-22`, `T-29`).

# 3. External Provider Strategy & Verified Constraints
External capabilities, rate limits, and availability fluctuate; values below reflect public documentation and live probes checked in December 2026 and must be re-verified during Stage 0.

| Provider / Source | Access & Openness | Integration Pattern | Formats Potentially Available | Key Constraints & Dec 2026 Findings | Rollout Tier |
| :---- | :---- | :---- | :---- | :---- | :---- |
| **Project Gutenberg** | Open public-domain catalog (`gutenberg.org`); no API key | Offline ingestion of weekly CSV / daily XML-RDF catalog dumps into MongoDB; optional self-hosted `gutendex` (`garethbjohnson/gutendex`) | `epub`, `txt`, `html` | **Critical finding:** Automated probes of the public `gutendex.com` instance returned HTTP `403` during Dec 12–19, 2026 (0% recent probe uptime, no CORS headers) — do not treat public `gutendex.com` as a production dependency. Gutenberg asks developers to ingest offline dumps rather than crawling. Existing XML OPDS (`search.opds/`) is expected to sunset in 2027 in favor of JSON OPDS 2.0. | **Tier 1 (Alpha core)** |
| **DOAB & OAPEN** | CC0 metadata; DSpace REST API; no key | Live `GET https://directory.doabooks.org/rest/search?query={q}&expand=metadata,bitstreams` (plus optional OAPEN/DOAB snapshot seeding) | `pdf`, `epub` | DOAB REST API supports Lucene field queries (`dc.title`, `dc.subject.classification`, `dc.language`, `dc.date.accessioned_dt`), sorting, and `expand=bitstreams` returning file name, UUID, and retrieval links. Some DOAB entries point to external publisher pages instead of hosted OAPEN bitstreams — filter strictly to allowlisted hosts. | **Tier 1 (Alpha core)** |
| **Open Library + Internet Archive** | Open source (`internetarchive/openlibrary`); no key | Search via `openlibrary.org/search.json`; verify scan availability via `archive.org/metadata/{ia_id}` (MDAPI) before returning asset URL | `epub`, `pdf`, `txt`, `html`, `mobi` | Open Library API docs enforce \~1 req/sec unidentified and \~3 req/sec with an identifying `User-Agent` + contact email, and forbid bulk HTML scraping. Work-level `ebook_access: "public"` does not guarantee every attached scan is unrestricted — adapters MUST inspect IA metadata to exclude `access-restricted-item` items. | **Tier 1 (Alpha core)** |
| **Wikisource + WS-Export** | Open Wikimedia APIs; no key | Search via `https://{lang}.wikisource.org/w/api.php` (with `origin=*` CORS support); export via `https://ws-export.wmcloud.org` | `epub`, `pdf`, `rtf`, `txt`, `mobi` | Strong multilingual / Indian-language coverage (`hi`, `bn`, `ta`, `sa`, etc.). Repo is hosted at `gitlab.wikimedia.org/toolforge-repos/wsexport`. WS-Export compiles books on demand, resulting in higher latency and occasional timeouts on very large works; descriptive `User-Agent` required. | **Tier 1B (Web Alpha or Fast Follow)** |
| **arXiv** | Open preprint repository (`export.arxiv.org/api/query`); no key | Atom XML query + `arxiv.org/pdf/{id}` or HTML-rendered papers where available | `pdf`, `html` | Terms of Use generally cap API calls at 1 request every 3 seconds on a single connection across machines controlled by the operator. HTTP `429` throttling was reported in 2026 even under light concurrency. Opt-in academic source only; disabled by default in general suggestions. | **Tier 2 (Post-Alpha / Opt-in)** |
| **Standard Ebooks & Self-Hosted Servers (OPDS 1.2 / 2.0)** | Standard Ebooks repo is open source; live OPDS requires Patrons credentials | User-supplied OPDS 1.2/2.0 feed URL + optional BYO credentials | `epub` (+ server-dependent) | Do not bundle shared Patrons credentials or scrape Standard Ebooks. Build a generic BYO-OPDS adapter in a later phase (also unlocks Calibre Content Server, Kavita, Komga). | **Tier 3 (Later Roadmap)** |

## 3.1 Format Gating Policy
Adapters map upstream MIME types and file extensions to Lector's canonical SupportedFormat enum (epub, pdf, txt, html, rtf, docx, fb2, mobi, azw3). Formats not marked enabled in Lector's active Format Capability Matrix (cbz excluded in v1.0 per T-18; mobi/azw3/rtf/fb2/docx enabled only once validated per 06_READER_ARCHITECTURE.md and `R-03`/`R-04`) are stripped from default responses and rejected on download with HTTP `415`.

# 4. System Architecture & Monorepo Placement
This feature extends Lector's existing Hono modular monolith (T-04) and shared TypeScript monorepo (T-01, T-06) without introducing microservices or dedicated message queues (`T-12`).

## 4.1 High-Level Data Flow
```text
[Web / Electron Client]  
Discovery / Catalog UI  
|-- GET /api/v1/catalog/suggestions ---------  
|-- GET /api/v1/catalog/search --------------+--> [Hono Modular Monolith: apps/api]  
|-- GET /api/v1/catalog/items/:id/download --+      Routes + Auth/CSRF + Zod (T-05, T-09)  
|-- POST /api/v1/catalog/items/:id/import ---/        |  
v  
[Catalog Application Services]  
|        |        |        |  
+--------------------------------------+        |        |        +------------------+  
v                                               v        v                           v  
[MongoDB Atlas]                                [Provider Adapters]                     [books + catalogProvenance]

* catalog_entries (seeded + cached)          (Gutenberg / DOAB / OL-IA / Wikisource)  
* catalog_query_cache                                   |  
* catalog_provider_state (rate limit + CB)              v  
  [SafeOutboundFetcher]  
  (HTTPS + Host Allowlist + DNS/IP + <=3 Redirects)  
  |  
  v  
  [Allowlisted Open Sources]  
  gutenberg.org | library.oapen.org |  
  openlibrary.org / archive.org |  
  *.wikisource.org / ws-export.wmcloud.org

Download / Import Handoff (Client Side):  
Streamed bytes or validated manifest  
--> Hardened 10-step Import Validator (T-43)  
--> Atomic promote into OPFS (web) or managed local dir (desktop)  
--> Commit IndexedDB metadata + outbox entry (T-26)  
--> Optional user-initiated resumable upload to My Drive/Lector/Books/ (drive.file)

```

### 4.2 Monorepo Module Mapping
Aligning with `03_SYSTEM_ARCHITECTURE.md` and `02_TECHNICAL_PRD.md`:

| Package / App | Additions & Responsibilities | Boundary Rule |
| :--- | :--- | :--- |
| `packages/domain/` | `CatalogEntry`, `CatalogAsset`, `CatalogFilter`, `CatalogSource`, `CatalogProvenance`, deduplication key logic, public-domain eligibility rules | Zero imports from Hono, Mongoose, Electron, or browser APIs. |
| `packages/contracts/` | Zod request/response schemas and OpenAPI specs for `/api/v1/catalog/*` and shared error codes (`T-05`, `T-09`) | Shared single source of truth for API and clients. |
| `packages/application/` | Use cases (`GetSuggestedBooks`, `SearchCatalogBooks`, `ResolveDownload`, `ImportCatalogBook`) and ports (`CatalogProviderPort`, `CatalogRepositoryPort`, `CatalogCachePort`, `RateLimitPort`, `SafeFetcherPort`) | Depends only on `domain` and ports. |
| `packages/persistence/` | Mongoose repositories for `catalog_entries`, `catalog_query_cache`, `catalog_provider_state`; additive `catalogProvenance` mapping on `books` (`T-07`, `T-08`) | Mongoose docs never leak to routes or UI. |
| `packages/infrastructure/catalog-providers/` | `GutenbergIndexAdapter`, `DoabOapenAdapter`, `OpenLibraryIaAdapter`, `WikisourceAdapter`, optional `ArxivAdapter`, and shared `SafeOutboundFetcher` (SSRF + redirect + UA + throttling) | Provider quirks isolated behind adapters. |
| `apps/api/` | Register `catalog` module routes inside Hono alongside existing `Discovery`, `Library`, and `Drive` modules | Keep handlers short and bounded for Vercel Functions. |
| `apps/web/` & `apps/desktop/` | Discovery/Catalog UI screens, download controller writing to temp OPFS / managed folder, hardened validator integration, optional Drive upload | Electron renderer uses narrow Zod-validated IPC to main process only (`T-41`). |
| `tooling/scripts/` | Offline dump ingestion scripts (`ingest-gutenberg-catalog.ts`, `ingest-doab-snapshot.ts`) updating `catalog_entries` idempotently | Executed offline / via controlled CI schedule, never in user request paths. |

## 5. REST API Specification (`/api/v1/catalog`)

All endpoints follow `05_API_SPECIFICATION.md` and `03_SYSTEM_ARCHITECTURE.md` conventions: `/api/v1` base path, strict Zod validation with generated OpenAPI docs (`@hono/zod-openapi` or equivalent), opaque public IDs (no raw MongoDB ObjectIds as public semantics), cursor-based pagination for growing lists, and uniform JSON error envelopes containing no stack traces, secrets, or internal database details.

### 5.1 Authentication & Authorization
* **Web:** Requires valid Lector `Secure`, `HttpOnly`, `SameSite` session cookie (with CSRF check on `POST /import`). Never accepts Google ID tokens as general-purpose API bearer tokens.
* **Electron:** Main process attaches session credential via narrow IPC-mediated client.
* **Authorization:** Read/browse/download endpoints require an authenticated active adult-attested Lector account (to enforce per-user rate limits and prevent anonymous proxy abuse); `POST /import` strictly scopes all writes to `session.userId` via centralized ownership checks (`T-45`).

### 5.2 Shared TypeScript / Zod DTO Contract (Illustrative)

```ts
export type CatalogSource =
  | 'gutenberg'
  | 'doab'
  | 'openlibrary_ia'
  | 'wikisource'
  | 'arxiv';

export type SupportedFormat =
  | 'epub' | 'pdf' | 'txt' | 'html' | 'rtf' | 'docx' | 'fb2' | 'mobi' | 'azw3';

export interface CatalogAssetDto {
  assetId: string;                 // Opaque ID scoped to catalogId (e.g., "ast_01J...")
  format: SupportedFormat;
  mimeType: string;
  estimatedSizeBytes?: number;
  deliveryMode: 'stream' | 'manifest'; // 'manifest' when direct client/Electron fetch is preferred
  directCorsAllowed: boolean;
  requiresGeneration: boolean;     // true for on-demand WS-Export compiles
  licenseLabel: string;            // e.g., "Public Domain (US)", "CC BY 4.0", "CC0"
  verifiedAt: string;              // ISO-8601 timestamp
}

export interface CatalogBookDto {
  catalogId: string;               // Opaque stable ID (e.g., "cat_gutenberg_1342")
  source: CatalogSource;
  externalId: string;
  title: string;
  authors: string[];
  languages: string[];             // ISO 639-1
  subjects: string[];
  description?: string;
  publicationYear?: number;
  coverUrl?: string;               // Allowlisted HTTPS URL only; UI uses safe fallback if blocked
  licenseStatus: 'public_domain' | 'open_access';
  attributionUrl: string;
  attributionNotice?: string;
  assets: CatalogAssetDto[];       // Already filtered to enabled formats & verified public assets
  alternateSources?: Array<{ catalogId: string; source: CatalogSource }>; // After dedupe
  alreadyInLibrary?: boolean;
  libraryBookPublicId?: string;
}

export interface SourceStatusDto {
  source: CatalogSource;
  status: 'ok' | 'cached' | 'timeout' | 'rate_limited' | 'unavailable' | 'skipped';
  itemCount: number;
  retryAfterSec?: number;
}
```

## 5.3 Endpoint 1 — `GET /api/v1/catalog/suggestions`
Returns curated and filter-driven open-catalog book suggestions without executing live fan-out requests to upstream catalogs on the critical path.

**Query Parameters:**

| Parameter | Type | Default | Constraints & Behavior |
| :---- | :---- | :---- | :---- |
| `topics` | `string (CSV)` | User's saved Discovery interests | Up to 10 normalized interest/subject slugs (e.g., `history,fiction,science`). |
| `languages` | `string (CSV)` | User's preferred languages or `en` | Up to 5 ISO 639-1 codes (`en,bn,hi,ta`). |
| `formats` | `string (CSV)` | Enabled Alpha format set | Intersected with active Format Capability Matrix; unknown/disabled formats rejected with `400` or `415`. |
| `sources` | `string (CSV)` | Tier 1 enabled sources | Subset of enabled `CatalogSource` values. |
| `authorYearStart` | `integer` | — | Optional range bound (`-3000` to current year). |
| `authorYearEnd` | `integer` | — | Must be `>= authorYearStart`. |
| `excludeInLibrary` | `boolean` | `true` | Excludes `catalogId` entries already owned by `session.userId`. |
| `sort` | `enum` | `relevance` | `relevance | popular | newest | random`. |
| `limit` | `integer` | `20` | `1..50`. |
| `cursor` | `string` | — | Opaque cursor encoding sort position/seed. |

**Ranking & Caching Behavior:**

* Queries `catalog_entries` (MongoDB) populated offline from Project Gutenberg dumps and DOAB/OAPEN snapshots (plus curated verified fixtures).  
* Boosts matches overlapping the user's explicit Discovery interests (`GET /api/v1/interests`) and preferred languages, while down-ranking or suppressing authors/topics tied to low private ratings inside the user's own `reviews` collection (no external tracking or public profiles).  
* Zero live upstream HTTP calls during normal page load, keeping initial home/discovery load resilient and non-blocking.

**Example Response (`200 OK`):**

```json
{
  "data": {
    "items": [
      {
        "catalogId": "cat_gutenberg_1342",
        "source": "gutenberg",
        "externalId": "1342",
        "title": "Pride and Prejudice",
        "authors": ["Jane Austen"],
        "languages": ["en"],
        "subjects": ["Fiction", "Romance", "Classic Literature"],
        "publicationYear": 1813,
        "licenseStatus": "public_domain",
        "attributionUrl": "https://www.gutenberg.org/ebooks/1342",
        "assets": [
          {
            "assetId": "ast_pg_1342_epub",
            "format": "epub",
            "mimeType": "application/epub+zip",
            "deliveryMode": "stream",
            "directCorsAllowed": false,
            "requiresGeneration": false,
            "licenseLabel": "Public Domain (US)",
            "verifiedAt": "2026-12-27T04:00:00Z"
          }
        ],
        "alreadyInLibrary": false
      }
    ],
    "appliedFilters": {
      "topics": ["classic-literature", "fiction"],
      "languages": ["en"],
      "formats": ["epub", "pdf", "txt"],
      "sort": "relevance"
    },
    "sourcesStatus": [
      { "source": "gutenberg", "status": "cached", "itemCount": 14 },
      { "source": "doab", "status": "cached", "itemCount": 6 }
    ]
  },
  "page": {
    "limit": 20,
    "nextCursor": "eyJ2IjoxLCJzIjoyMCwic2VlZCI6IjhmMmEifQ"
  }
}
```

## 5.4 Endpoint 2 — `GET /api/v1/catalog/search`
Executes cached, bounded federated search across enabled open-catalog providers and returns normalized, deduplicated results containing only verified public/open-access downloadable assets.

**Query Parameters:**

| Parameter | Type | Default | Constraints & Behavior |
| :---- | :---- | :---- | :---- |
| `q` | `string` | — | Trimmed, 2–200 chars; at least one of `q`, `title`, `author`, `isbn`, or `topic` is required (`400` otherwise). |
| `title` | `string` | — | Optional title-targeted filter (max 150 chars). |
| `author` | `string` | — | Optional author filter (max 100 chars). |
| `isbn` | `string` | — | Normalized ISBN-10 or ISBN-13 (digits/`X` only). |
| `topic` | `string` | — | Optional subject/classification filter. |
| `languages` | `string (CSV)` | — | Optional ISO 639-1 codes (max 5); passed to provider filters (note Wikisource queries target `{lang}.wikisource.org`). |
| `formats` | `string (CSV)` | Enabled Alpha format set | Filters out results lacking at least one matching enabled format asset. |
| `sources` | `string (CSV)` | Default enabled Tier 1 sources | Opt-in sources (e.g., `arxiv`) only queried when explicitly included. |
| `publicDomainOnly` | `boolean` | `false` (`public_domain | open_access` strictly enforced) | When `true`, excludes CC/open-access scholarly books and returns `public_domain` only. Restricted/CDL/borrow-only works are excluded server-side. |
| `sort` | `enum` | `relevance` | `relevance | popular | newest`. |
| `limit` | `integer` | `20` | `1..30` (capped tightly to keep upstream fan-out bounded). |
| `cursor` | `string` | — | Opaque continuation cursor encoding per-provider offsets/pages. |

**Execution Rules:**

1. **Cache Check:** Compute deterministic canonical cache key (SHA-256 of normalized query + sorted filters + active format matrix version). Serve hit from `catalog_query_cache` (TTL typically 15–60 min for live searches).  
2. **Bounded Fan-Out:** Execute enabled provider adapters in parallel via `Promise.allSettled` with per-adapter timeout (default 4–6 seconds) and global request budget ceiling (default 8 seconds).  
3. **Open Library / IA Double-Check:** For `openlibrary_ia` hits carrying `ia` identifiers, require `ebook_access === "public"` **and** verify via IA MDAPI (`/metadata/{ia_id}`) that `access-restricted-item` is absent and at least one file matches an enabled format before exposing the asset. Cap MDAPI verification calls per search (e.g., top 5–8 candidates) to respect latency and rate limits.  
4. **Deduplication & Provenance:** Merge duplicate editions using normalized `(lowercase title without subtitles, primary author surname, language)` or shared ISBN, picking the highest-quality verified asset set while attaching `alternateSources[]` so users can fall back to another source if one mirror is slow.  
5. **Partial Degradation:** If one provider times out or hits its circuit breaker/rate limit while others succeed, return `200 OK` with the available items plus explicit `sourcesStatus[]` diagnostics. Return `503` only when all queried providers fail and no cached result exists.

## 5.5 Endpoint 3 — `GET /api/v1/catalog/items/:catalogId/download`
Resolves and safely delivers a single supported format file for a `catalogId`. Designed explicitly around **Vercel Hobby limits (recheck before deployment)**: 2 GB / 1 vCPU, 300s max duration, and a \~4.5 MB limit on non-streamed response bodies (FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE)—whereas **streamed responses** bypass the non-streamed body cap.

**Query Parameters:**

* `format` (required): Canonical `SupportedFormat` (must be enabled in active Format Capability Matrix).  
* `assetId` (optional): Specific asset variant; defaults to highest-priority verified asset for `format`.  
* `mode` (optional): `stream | manifest` (default `manifest` for Electron clients / CORS-direct assets; `stream` for web clients fetching non-CORS origins such as `gutenberg.org` or `archive.org` within the size cap).

**Mode A — `mode=stream` (Proxied Binary Streaming):**

1. Look up authoritative remote URL strictly from server-side `catalog_entries` / `catalog_query_cache` (`404` if missing or expired — never accepts a client-supplied remote URL).  
2. Re-verify `licenseStatus` is `public_domain` or `open_access` (`403` otherwise) and `format` is enabled (`415` otherwise).  
3. Run `SafeOutboundFetcher` (SSRF IP/DNS/HTTPS/allowlist/redirect checks — Section 7.1).  
4. Issue upstream `HEAD` or ranged `GET` check when size is unknown; enforce **byte cap** (default `50 MB` for streamed proxy to protect Vercel bandwidth/CPU; configurable lower per format, returning `413` with `mode=manifest` hint when exceeded).  
5. Inspect initial bytes for magic signature / container prefix (e.g., ZIP `PK\x03\x04` for EPUB/DOCX, `%PDF-` for PDF) before sending `200 OK` headers where feasible; stream response body incrementally (`ReadableStream`) without buffering the full file in RAM.  
6. Emit strict response headers:  
   * `Content-Type: <validated MIME type>`  
   * `Content-Disposition: attachment; filename="<sanitized-ascii-slug>.<ext>"`  
   * `X-Content-Type-Options: nosniff`  
   * `Cache-Control: private, no-store`  
   * `X-Lector-Catalog-Id`, `X-Lector-Format`, `X-Lector-Source`, `X-Lector-License`  
7. Propagate `request.signal` abort directly to upstream fetch to terminate wasted transfer if the client disconnects.

**Mode B — `mode=manifest` (Validated Download Descriptor):**  
Returns `200 OK` JSON with a short-lived descriptor so Electron's main process (or the browser when upstream CORS allows) fetches directly without transiting Vercel egress:

```json
{
  "data": {
    "catalogId": "cat_doab_20_500_12854_12345",
    "assetId": "ast_oapen_8f91",
    "format": "pdf",
    "mimeType": "application/pdf",
    "downloadUrl": "https://library.oapen.org/bitstream/id/...",
    "allowedHosts": ["library.oapen.org"],
    "suggestedFilename": "open-access-history-2026.pdf",
    "maxBytes": 104857600,
    "expectedSha256": null,
    "requiresGeneration": false,
    "expiresAt": "2026-12-28T14:45:00Z",
    "attribution": {
      "source": "doab",
      "licenseStatus": "open_access",
      "licenseLabel": "CC BY 4.0",
      "attributionUrl": "https://directory.doabooks.org/handle/20.500.12854/12345"
    }
  }
}
```

*Note:* Even when fetched directly by Electron/browser, the client MUST validate redirect hosts against `allowedHosts`, enforce `maxBytes`, and execute the full hardened import validator before promoting the file to `downloaded`.

## 5.6 Endpoint 4 (Supporting) — `POST /api/v1/catalog/items/:catalogId/import`
Registers a validated catalog book in the authenticated user's canonical MongoDB `books` collection—idempotent via `operationId` (`sync_receipts` pattern from `T-26` and `07_OFFLINE_SYNC_SPEC.md`).

* **Request Body (Zod):** `{ operationId, assetId, format, originalFilename, sha256, byteSize, storageTarget: "local_only" | "google_drive", driveFileId? }`  
* **Behavior:**  
  * Deduplicates by `(ownerId, operationId)`.  
  * If `(ownerId, catalogProvenance.catalogId)` already exists, returns `200 OK` with existing book record (`alreadyImported: true`) rather than duplicating library entries.  
  * When `storageTarget: "google_drive"`, the **client** uploads the validated binary directly to `My Drive/Lector/Books/` using Google Drive's resumable upload API (avoiding Vercel's \~4.5 MB request body limit on Functions) under the existing `drive.file` scope, then supplies the resulting opaque Drive reference for Lector metadata association. Backend verifies the file exists under the user's connected Drive account before committing cloud availability.  
  * Writes `sourceType: "open_catalog"` and `catalogProvenance` into `books`. Returns `201 Created` (or `200` on replay) with the canonical Lector `BookDto` (using opaque `publicId` UUID).

## 5.7 Standard Error Contract
| HTTP Status | error.code | Condition |
| :---- | :---- | :---- |
| `400` | `CATALOG_INVALID_FILTER` | Malformed query, invalid year range, missing search criteria, or bad cursor. |
| `401` | `UNAUTHENTICATED` | Missing, expired, or revoked Lector session. |
| `403` | `CATALOG_RIGHTS_RESTRICTED` | Asset is borrow-only/CDL, non-public, or blocked by license check. |
| `403` | `CATALOG_HOST_BLOCKED` | Upstream target or redirect hop failed SSRF / allowlist policy. |
| `404` | `CATALOG_ITEM_NOT_FOUND` | Unknown/expired `catalogId` or `assetId`. |
| `409` | `CATALOG_IMPORT_CONFLICT` | Incompatible `operationId` payload reuse or Drive mismatch. |
| `413` | `CATALOG_FILE_TOO_LARGE` | Asset exceeds streamed proxy or format import size limit (returns `manifest` hint if eligible). |
| `415` | `CATALOG_FORMAT_UNSUPPORTED` | Requested format not enabled in active Format Capability Matrix or failed signature check. |
| `429` | `CATALOG_RATE_LIMITED` | Per-user or global per-provider rate budget exhausted (includes `Retry-After`). |
| `502` / `503` | `CATALOG_UPSTREAM_UNAVAILABLE` | All queried upstream providers failed or circuit breaker is open. |
| `504` | `CATALOG_UPSTREAM_TIMEOUT` | Upstream provider or WS-Export compile exceeded bounded timeout. |

# 6. Data Architecture & Storage Extensions
Extends `04_DATA_ARCHITECTURE.md` while keeping the three-way ownership split intact: **MongoDB holds metadata/indexes/cache only; book binaries live strictly on user devices and user Google Drive.**

## 6.1 New MongoDB Collections
| Collection | Purpose | Key Fields | Candidate Indexes & Lifecycle |
| :---- | :---- | :---- | :---- |
| `catalog_entries` | Seeded offline dump records (Gutenberg, DOAB snapshots) + recently resolved search records referenced by downloads | `catalogId`, `source`, `externalId`, `title`, `normalizedTitle`, `authors[]`, `languages[]`, `subjects[]`, `publicationYear`, `licenseStatus`, `attributionUrl`, `assets[]`, `dedupeKey`, `popularityScore`, `seedVersion`, `verifiedAt`, `expiresAt` (nullable for seeded; TTL for ephemeral search entries) | Unique `(source, externalId)`; unique `catalogId`; `(languages, subjects, popularityScore desc)` for suggestions; `(dedupeKey)`; TTL on `expiresAt` (only applies when set). *Verify exact storage size on MongoDB Atlas free tier before full-dump seeding (OV-CAT-02).* |
| `catalog_query_cache` | Short-lived normalized cache for `GET /search` | `cacheKey` (SHA-256), `payload` (normalized IDs + `sourcesStatus`), `createdAt`, `expiresAt` | Unique `cacheKey`; TTL on `expiresAt` (e.g., 15–60 min). |
| `catalog_provider_state` | Serverless-safe rate limiting & circuit-breaker state (no in-memory Vercel assumptions) | `provider`, `windowStart`, `requestCount`, `consecutiveFailures`, `circuitState` (`closed | open | half_open`), `openUntil`, `lastDumpChecksum`, `lastSyncedAt` | Unique `provider`. |

## 6.2 Backward-Compatible Additions to `books`
All fields are optional so pre-deployment migrations remain non-destructive and backward-compatible with running v1.0 clients (`T-53`):

```ts
// Additive fields on existing `books` collection
sourceType?: 'upload' | 'drive_picker' | 'open_catalog';
catalogProvenance?: {
  catalogId: string;
  source: CatalogSource;
  externalId: string;
  assetId: string;
  licenseStatus: 'public_domain' | 'open_access';
  attributionUrl: string;
  originalFilename: string;
  sha256: string;
  importedAt: string; // ISO-8601
};
```

## 6.3 Offline, OPFS & Sync Lifecycle (`07_OFFLINE_SYNC_SPEC.md`)
Reuses Lector's existing local-first download and outbox lifecycle (T-21–T-26):

1. Pre-flight check `navigator.storage.estimate()` on web (warn and refuse starting download if quota is clearly insufficient).  
2. Write incoming bytes (stream or direct fetch) to a **temporary** OPFS file (web) or temporary file inside the Lector-managed library directory (desktop), tracking byte progress and cancellation.  
3. Validate expected length where available, compute SHA-256 hash, and execute the **10-step untrusted file import validator** (Section 7.2).  
4. Atomically promote temp file to an opaque internal ID filename (never overwriting an existing valid copy with partial content; keep remote/original filename solely as metadata).  
5. Commit IndexedDB metadata (`downloaded` state) and its `operationId` outbox entry atomically in a single IndexedDB transaction, calling `POST /api/v1/catalog/items/:catalogId/import` when online.  
6. **Eviction & Re-fetch Resilience:** If a browser evicts the OPFS binary (`R-05`), keep `books`, annotations, reading progress, and `catalogProvenance` intact, mark binary state as `evicted`, and allow one-click re-download from Google Drive (if backed up) or re-fetch from the saved catalog record.  
7. **Account Switching:** Pending import outbox entries are scoped to `userId` and must not replay under another logged-in account.

# 7. Security, Privacy, Legal & Cost Controls
## 7.1 SSRF & Outbound Request Hardening (`SafeOutboundFetcher`)
Because this feature fetches remote content server-side, it introduces SSRF risk explicitly listed in Lector's threat model (`09_SECURITY_PRIVACY.md` Section 2). Every server-side HTTP call MUST satisfy:

* **HTTPS only (`443`):** Reject `http://`, `file://`, `ftp://`, `data:`, and URLs embedding `user:pass@` credentials.  
* **Exact Host Allowlist:** Default allowlist restricted to:  
  * `www.gutenberg.org`, `gutenberg.org`  
  * `openlibrary.org`, `covers.openlibrary.org`  
  * `archive.org`, and validated `ia*.us.archive.org` download nodes matched by strict regex (`^ia\d+.us.archive.org$`)  
  * `directory.doabooks.org`, `library.oapen.org`  
  * `*.wikisource.org` (strict ISO language-prefix regex), `ws-export.wmcloud.org`  
  * `export.arxiv.org`, `arxiv.org` *(only when arXiv adapter is enabled)*  
  * External publisher links returned inside DOAB records are not auto-proxied unless explicitly added to the allowlist.  
* **Post-DNS IP Validation:** Resolve hostnames and reject loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), multicast, and IPv4-mapped IPv6 equivalents.  
* **Redirect Re-validation:** Disable automatic redirects (`redirect: 'manual'`), inspect `Location` headers on `301/302/303/307/308`, cap at **3 hops**, and re-run scheme + allowlist + DNS/IP checks on every hop.  
* **Timeouts & Descriptive `User-Agent`:** Send `User-Agent: LectorReader/0.1 (contact: <configured-email>)` as expected by Open Library and Wikimedia tools; enforce connect and total transfer timeouts.

## 7.2 Untrusted File Import Validation (Proposed 10-Step Pipeline Implementing `T-43`)
Even reputable open catalogs can contain malformed EPUBs, unsafe inline HTML, or oversized ZIP archives. Every downloaded file must pass this hardened pipeline (T-42, T-43, 09_SECURITY_PRIVACY.md) before being marked readable:

1. Allowlist supported extensions/formats against the active Format Capability Matrix.  
2. Verify magic bytes / container structure (do not trust remote `Content-Type` or filename extension alone).  
3. Enforce compressed and expanded byte limits.  
4. Enforce archive entry count, nesting depth, path constraints, and compression-ratio limits (zip-bomb protection).  
5. Reject absolute paths, `..` traversal, symlinks, and duplicate entry collisions.  
6. Assign internal opaque filenames; keep original/suggested name solely as display metadata.  
7. Validate XML/HTML safely; disable dangerous entities/external DTDs and sanitize scripts, event handlers, dangerous URL schemes, and unsafe embedded content before rendering inside the isolated reader surface.  
8. Run parsing inside isolated workers/sandboxes where supported (never granting book content access to the Lector origin or Electron preload bridge).  
9. Apply bounded parsing timeouts and memory caps.  
10. Mark book `downloaded`/`available` only after validation and atomic promotion succeed.

## 7.3 Rate Limiting, Circuit Breaker & Zero-Cost Guardrails
* **Deterministic Self-Hosted Rate Limiting (`03_SYSTEM_ARCHITECTURE.md` §6):** Avoid paid rate-limiting services. Store sliding-window counters in `catalog_provider_state` / MongoDB-backed token buckets. Initial suggested defaults (tunable post-alpha):  
  * `GET /suggestions`: 60 req / min / user  
  * `GET /search`: 20 req / min / user  
  * `GET /download`: 10 downloads / hour / user + daily streamed egress budget  
* **Global Per-Provider Budgets (stored in `catalog_provider_state`):**  
  * Open Library: `<= 3 req/sec` (identified `User-Agent`)  
  * arXiv (when enabled): `1 req / 3 sec` serialized single connection across executions  
  * WS-Export: conservative concurrency cap (e.g., max 2 in-flight compiles) + caching of generated metadata  
* **Circuit Breaker:** Trip to `open` after repeated `429`/`5xx`/timeouts (e.g., 5 consecutive failures), return `status: "unavailable"` in `sourcesStatus[]` during cool-down (e.g., 2–10 min), then probe once in `half_open`.  
* **Vercel Hobby Plan Considerations (`R-19`):** Non-commercial eligibility applies while Lector remains a free, non-commercial alpha. Keep handlers short and stateless; stream downloads without full-file buffering; monitor Hobby monthly Fast Data Transfer / egress quotas and **fail closed** (switching `stream` temporarily to `manifest` or pausing proxy downloads with a clear message) rather than incurring unexpected charges.

## 7.4 Privacy, Logging & Copyright Compliance
* **Metadata-Only Logs (`T-46`):** Log request ID, route, provider names, latency, HTTP status, byte count, cache hit/miss, and error code. Do not log raw search strings combined with user identity, session tokens, credentials, or downloaded book contents.  
* **Copyright & Jurisdiction Notice (India-First Alpha):** Public-domain status varies by jurisdiction (e.g., Project Gutenberg labels many works `Public Domain (US)`, which may differ under Indian copyright law for certain 20th-century authors). Display source-provided license/jurisdiction labels accurately, omit `GUTINDEX.AUS` and ambiguous-rights items by default, and retain `attributionUrl` inside `catalogProvenance`. Complete legal review before any commercial launch (`OV-CAT-05`, `R-24`).  
* **Electron Security Boundary:** No raw `fetch`/filesystem access exposed to renderer; direct manifest downloads run inside the main process via narrow Zod-validated IPC, preserving `contextIsolation: true`, `nodeIntegration: false`, sandbox, and restrictive CSP (`T-41`).

# 8. Testing Strategy, Acceptance Criteria & Release Gates
Aligned with `11_TESTING_ACCEPTANCE.md` (`T-48`, `T-49`): test at the lowest layer that proves each invariant, using recorded/synthetic public-domain fixtures with verified provenance only—no flaky live upstream calls in CI.

## 8.1 Test Coverage Priorities
* **Unit Tests:** Zod filter/query validation, format capability filtering, deduplication key collisions, `ebook_access === "public"` + `access-restricted-item` rejection, filename sanitization, SSRF URL/IP/IPv6-mapped/redirect validator, circuit-breaker transitions, `operationId` idempotency.  
* **Integration Tests (Mocked HTTP Providers + Test MongoDB):**  
  * Offline dump ingestor produces idempotent `catalog_entries` upserts.  
  * `GET /suggestions` executes zero outbound HTTP calls.  
  * `GET /search` returns partial `200 OK` with `sourcesStatus[]` when one provider returns `429` or times out.  
  * `GET /download?mode=stream` successfully streams a fixture > 5 MB without triggering non-streamed buffering errors (validating Vercel \~4.5 MB limit mitigation).  
  * Download rejects disallowed formats (`cbz`, unknown MIME) with `415`, restricted IA scans with `403`, and oversized streams with `413`.  
  * `POST /import` enforces ownership isolation (User B cannot mutate or inspect User A's imported record) and deduplicates retried `operationId`s.  
* **Security Tests:** SSRF bypass suite (`http://`, `file://`, `user@host`, `127.0.0.1`, `169.254.169.254`, `[::ffff:127.0.0.1]`, redirect chains hopping to disallowed hosts, > 3 redirects) + malicious import fixtures (zip bomb, path traversal `../`, fake `.epub` header, XSS inside HTML/EPUB).  
* **E2E Tests (Playwright):** Sign in → filter suggestions by language/topic → search mocked catalog → download EPUB → verify OPFS storage → go offline → reopen and read → simulate OPFS eviction and confirm annotations/progress/`catalogProvenance` survive.

## 8.2 Release Acceptance Gates
1. Decision-log amendment approved for narrowing the v1.0 Section 8 non-goal (following `00_README.md` §7 change control).  
2. `GET /suggestions` serves filtered recommendations from seeded/cached records without blocking app startup.  
3. `GET /search` returns only enabled, public-domain/open-access downloadable assets and degrades gracefully under single-provider outage.  
4. `GET /download` passes the full SSRF bypass test suite and streams files > 4.5 MB safely while capping total proxied bytes.  
5. Every imported file passes the hardened import validator before appearing as available in the reader.  
6. `POST /import` is idempotent, ownership-scoped, and preserves attribution metadata without central server binary storage.  
7. Zero unresolved critical/high-severity authorization, SSRF, or data-loss defects.  
8. Metadata-only log audit confirms no credentials, book text, or private user content leaks.  
9. Quota/rate-limit exhaustion fails closed with user-friendly messages and no automatic paid fallback.  
10. Open-catalog outages do not impair reading, annotations, or offline library access for already-downloaded books.

# 9. Implementation Sequencing, Risks & Open Validation Items
Following `12_IMPLEMENTATION_ROADMAP.md`, deliver via dependency-ordered vertical slices after core Identity, Library, Reader, and Import Validator foundations exist—without speculative calendar estimates.

## 9.1 Phased Rollout Order
* **Stage 0 — Governance & Validation Spike:** Approve Decision Log amendment; probe live responses, redirects, CORS headers, and rate behavior for Project Gutenberg dumps, DOAB/OAPEN REST API, Open Library + IA MDAPI, and Wikisource/WS-Export; measure Atlas storage footprint for a Gutenberg + DOAB seed subset.  
* **Stage 1 — Contracts, Seed Index & Suggestions Slice:** Implement `packages/domain`, `packages/contracts`, `catalog_entries` migration (`T-11`, `T-53`), offline ingest script in `tooling/scripts/`, and `GET /api/v1/catalog/suggestions` + minimal Discovery UI.  
* **Stage 2 — Federated Search Slice:** Build `SafeOutboundFetcher`, `catalog_query_cache`, `catalog_provider_state`, Tier 1 provider adapters (`DoabOapenAdapter`, `OpenLibraryIaAdapter`, `GutenbergIndexAdapter`, `WikisourceAdapter`), deduplication, and `GET /api/v1/catalog/search`.  
* **Stage 3 — Hardened Download & Import Slice:** Ship `GET /api/v1/catalog/items/:catalogId/download` (`stream` + `manifest`), `POST /api/v1/catalog/items/:catalogId/import`, OPFS hardened validator wiring, and optional resumable Google Drive upload handoff.  
* **Stage 4 — Post-Alpha Extensions:** Electron main-process direct downloader (via narrow IPC, alongside Phase 9 Electron desktop release), opt-in `arXiv` academic preset (serialized 3s throttle), and generic BYO-credentials **OPDS 1.2/2.0** client (Standard Ebooks Patrons, Calibre, Kavita, Komga).

## 9.2 Risks & Open Validation Register
| ID | Risk / Open Validation Item | Mitigation / Required Proof |
| :---- | :---- | :---- |
| **OV-CAT-01** | Public `gutendex.com` unreliability (HTTP `403` observed Dec 12–19, 2026) and Project Gutenberg XML OPDS 2027 sunset | Use offline CSV/XML-RDF catalog dumps by default; evaluate JSON OPDS 2.0 or self-hosted Gutendex only if live search beyond seeded index is required. |
| **OV-CAT-02** | MongoDB Atlas free-tier storage cap vs. full Gutenberg + DOAB catalog dump size | Measure exact compressed/indexed document size in Stage 0; if full dump exceeds free-tier budget, seed a curated high-popularity + multilingual subset (e.g., top 10k–20k titles) and fall back to search/self-hosted index. |
| **OV-CAT-03** | Vercel Hobby monthly bandwidth/egress exhaustion from proxied `mode=stream` downloads | Enforce byte caps and per-user download quotas; prefer `mode=manifest` direct fetches where CORS/Electron allows; monitor Hobby usage alerts and fail closed to `manifest` or pause streaming. |
| **OV-CAT-04** | Work-level `ebook_access: "public"` vs. restricted IA scans & broken external DOAB publisher links | Mandatory IA MDAPI `access-restricted-item` check; restrict DOAB downloads to directly hosted allowlisted hosts. |
| **OV-CAT-05** | Jurisdictional copyright mismatch (US public domain vs. India) | Surface explicit license/jurisdiction attribution; exclude `GUTINDEX.AUS` and ambiguous works; complete legal check before any commercial or global launch (`R-24`). |
| **OV-CAT-06** | WS-Export compilation latency/timeouts for large Indian-language books | Set bounded timeout, surface `requiresGeneration: true` indicator in UI, cache metadata aggressively, and verify typical compile duration for Bengali/Hindi/Tamil test fixtures in Stage 0. |
| **OV-CAT-07** | Serverless concurrency vs. Open Library (3 req/sec) and arXiv (1 req/3s) limits | Store sliding-window throttles and circuit-breaker state in `catalog_provider_state` (MongoDB); verify under concurrent load tests before enabling arXiv. |

# 10. Traceability Matrix
| Requirement ID | Feature / Endpoint | Lector Baseline Anchor | Verification Layer |
| :---- | :---- | :---- | :---- |
| `CAT-REQ-01` | `GET /api/v1/catalog/suggestions` | `01_PRODUCT_PRD.md` §6.1, §6.7; `03_SYSTEM_ARCHITECTURE.md` §3.6; non-blocking startup | Integration (zero live calls) + E2E filter flow |
| `CAT-REQ-02` | `GET /api/v1/catalog/search` | `05_API_SPECIFICATION.md` `/api/v1`, Zod/OpenAPI (`T-05`, `T-09`), cursor paging | Unit (dedupe/filter) + Integration (partial degradation) |
| `CAT-REQ-03` | `GET /api/v1/catalog/items/:catalogId/download` | `09_SECURITY_PRIVACY.md` SSRF + `10_INFRASTRUCTURE_OPERATIONS.md` Vercel streaming limits | Security (SSRF suite) + Integration (> 5 MB stream) |
| `CAT-REQ-04` | `POST /api/v1/catalog/items/:catalogId/import` | `04_DATA_ARCHITECTURE.md` ownership (`T-45`) + `07_OFFLINE_SYNC_SPEC.md` idempotency (`T-26`) | Integration (IDOR, replay) + E2E |
| `CAT-REQ-05` | 10-step import & reader handoff | `09_SECURITY_PRIVACY.md` file hardening (`T-42`, `T-43`) + `06_READER_ARCHITECTURE.md` | Corpus tests (malformed/hostile fixtures, `T-49`) |
| `CAT-REQ-06` | Storage split & `drive.file` preservation | `01_PRODUCT_PRD.md` §6.2 (`T-30`) + `07_OFFLINE_SYNC_SPEC.md` OPFS/eviction (`T-21`) | E2E (offline reopen + eviction recovery) |
| `CAT-REQ-07` | Zero-cost & fail-closed rate limits | `03_SYSTEM_ARCHITECTURE.md` §6 + `10_INFRASTRUCTURE_OPERATIONS.md` (`R-19`) | Integration (circuit breaker, `429` fail-closed) |
| `CAT-REQ-08` | Metadata-only logging & public-domain attribution | `01_PRODUCT_PRD.md` §11 (`T-46`) + `11_TESTING_ACCEPTANCE.md` | Log audit + unit license checks |

