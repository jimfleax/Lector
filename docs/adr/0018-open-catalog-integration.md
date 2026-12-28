# ADR 0018: Open-Source Ebook Catalog Integration

- **Status**: Accepted
- **Date**: 2026-12-28
- **Linked D/T/R IDs**: `PD-CAT-01`–`PD-CAT-06`, `TD-CAT-01`–`TD-CAT-07`, `D-06`, `D-55`, `T-04`, `T-05`, `T-07`, `T-09`, `T-11`, `T-17`, `T-20`, `T-21`–`T-27`, `T-30`, `T-38`, `T-42`, `T-43`, `T-45`, `T-46`, `T-48`, `T-49`, `T-53`, `T-54`, `R-03`, `R-04`, `R-19`, `R-24`

## Context

Lector v1.0 (`01_PRODUCT_PRD.md` §6.7 and §8) scopes initial discovery to user-selected interests and curated suggestions without integrating external book catalogues, and requires users to supply files via local upload or Google Picker. New web alpha users with an empty Google Drive face a cold-start barrier with no immediate, legal, in-app path to discover and import readable books.

`docs/18_OPEN_CATALOG_PRD.md` specifies a zero-additional-cost, public-domain and open-access catalog integration exposing `/api/v1/catalog/*`. Adopting it requires an explicit scope amendment and several repository-specific architecture decisions so it fits cleanly into the existing monorepo without introducing new workspaces, paid dependencies, or central binary storage.

## Decision

### 1. Scope Amendment (`01_PRODUCT_PRD.md` §6.7 & §8)

- Narrow the v1.0 "Full external book-catalogue aggregation" non-goal strictly to **public-domain and explicitly open-access, DRM-free** sources.
- Preserve non-goals: zero commercial catalog aggregation (Google Books paid/restricted, Amazon, Goodreads), zero Controlled Digital Lending (CDL) or borrow-only scans, zero DRM circumvention, zero central Lector ebook binary object storage (Cloudflare R2 remains reserved for encrypted DB backups per `T-54`), and zero paid proxies/APIs.

### 2. Monorepo Placement (`apps/api/src/catalog/`)

- Place provider adapters, `SafeOutboundFetcher`, catalog services, and Hono routes under **`apps/api/src/catalog/`** matching existing feature modules (`apps/api/src/ai/`, `apps/api/src/drive/`).
- **Deviation from PRD §4.2:** PRD §4.2 proposed a new `packages/infrastructure/catalog-providers/` package. This ADR intentionally keeps adapters inside `apps/api/src/catalog/` to avoid unnecessary workspace churn, build-graph expansion, and package boundary overhead in the modular monolith (`T-04`).
- Domain types, constants, allowlists, and pure helpers live in `packages/domain/src/catalog.ts`; strict Zod request/response schemas and error codes live in `packages/contracts/src/catalog.ts` and `packages/contracts/src/auth.ts`; Mongoose models/repositories live in `packages/persistence/`.

### 3. Tier 1 Providers Only (Stage 1–3)

- **Project Gutenberg (`gutenberg`):** Offline dump/seed ingestion only (`tooling/scripts/ingest-gutenberg-catalog.ts` + initial Atlas M0 seed from `config/discovery-catalog.json`). **Zero runtime dependency on public `gutendex.com`** (observed HTTP `403` during Dec 2026 probes).
- **DOAB & OAPEN (`doab`):** Live DSpace REST API search restricted strictly to allowlisted hosted bitstream hosts (`directory.doabooks.org`, `library.oapen.org`). External publisher links are excluded.
- **Open Library + Internet Archive (`openlibrary_ia`):** Search via `openlibrary.org/search.json` with identifying `User-Agent`, requiring work-level `ebook_access === "public"` **and** mandatory IA MDAPI (`/metadata/{ia_id}`) verification confirming `access-restricted-item` is absent (capped at `6` verifications per search).
- **Wikisource + WS-Export (`wikisource`):** Multilingual and Indian-language classics via `{lang}.wikisource.org` and `ws-export.wmcloud.org`, marked with `requiresGeneration: true`.
- **Deferred to Stage 4:** `arxiv` (opt-in academic source with 1 req / 3s serialized throttle) and generic BYO-credentials OPDS 1.2/2.0 client (Standard Ebooks Patrons, Calibre, Kavita, Komga).

### 4. Format Capability Matrix Gating

- Enabled catalog formats for Alpha: **`epub | pdf | txt | html`**.
- All other formats (including `cbz`, `mobi`, `azw3`, `rtf`, `docx`, `fb2`) are stripped from default responses and rejected on download with HTTP **`415`** (`CATALOG_FORMAT_UNSUPPORTED`).

### 5. Backward Compatibility

- `GET /api/v1/discover/suggestions` remains supported and **delegates internally** to Open Catalog suggestions for backward compatibility.
- The web UI curated books surface switches to `GET /api/v1/catalog/suggestions`.

### 6. Additive `books` Schema Fields

- Extend `books` additively (all optional, preserving v1.0 compatibility per `T-53`):
  - `sourceType?: "upload" | "drive_picker" | "open_catalog"`
  - `catalogProvenance?: CatalogProvenance`
- **`BookSourceKind` (`sources[].kind`: `"google_drive" | "desktop_local" | "web_upload"`) remains untouched.**

### 7. Seeding & Stream Proxy Guardrails

- Seed MongoDB Atlas M0 free tier from `config/discovery-catalog.json` plus offline `tooling/scripts/ingest-gutenberg-catalog.ts` (never crawling on server startup or user request paths).
- Cap `GET /api/v1/catalog/items/:catalogId/download?mode=stream` at **`50 MB` (`52_428_800` bytes)**, returning HTTP **`413`** (`CATALOG_FILE_TOO_LARGE`) with a `manifest` mode hint when exceeded. `mode=manifest` caps direct client/Electron fetches at **`100 MB` (`104_857_600` bytes)**.
- Enforce strict HTTPS-only host allowlist (exact hosts + `^ia\d+\.us\.archive\.org$` + `^[a-z]{2,3}\.wikisource\.org$`), post-DNS IP validation, and max `3` manually validated redirects.

## Alternatives Considered

- **New `packages/infrastructure/catalog-providers/` workspace:** Rejected; deviates from established `apps/api/src/{ai,drive}/` feature module convention and adds unnecessary workspace/build overhead.
- **Runtime dependency on public `gutendex.com`:** Rejected; unreliable (`403` in Dec 2026 probes, no CORS).
- **Central Lector S3/R2 ebook binary cache:** Rejected; violates user-owned storage principle and zero-additional-cost alpha posture (`T-54`).
- **Including `arxiv` / BYO-OPDS in initial release:** Deferred to Stage 4 to keep Tier 1 delivery focused and bounded.
- **Modifying `BookSourceKind` enum:** Rejected; breaks existing source invariants and clients. Additive `sourceType` + `catalogProvenance` is non-destructive.

## Consequences

- New users get an immediate, legal, in-app path to discover and import open-access/public-domain books with zero paid API or storage cost.
- Offline reading, OPFS storage, `drive.file` scope, and metadata-only logging invariants remain completely intact.
- Partial provider outages degrade gracefully via `sourcesStatus[]` and cached suggestions never hit upstream APIs.
- Vercel Hobby egress risk is bounded by the `50 MB` stream cap, per-user rate limits, and `manifest` fallback.

## Revisit Trigger

- Revisit provider tiers when Stage 4 (`arxiv` / BYO-OPDS) or Electron main-process direct downloading is scheduled.
- Revisit MongoDB Atlas seed size if full Gutenberg dump exceeds free-tier storage budget (`OV-CAT-02`).
- Revisit copyright/jurisdiction display and legal clearance prior to any commercial or global launch (`OV-CAT-05`, `R-24`).

## Linked IDs

- Product / Technical Amendments: `PD-CAT-01`–`PD-CAT-06`, `TD-CAT-01`–`TD-CAT-07`
- Baseline Anchors: `D-06`, `D-55`, `T-04`, `T-05`, `T-07`, `T-09`, `T-11`, `T-17`, `T-20`, `T-21`–`T-27`, `T-30`, `T-38`, `T-42`, `T-43`, `T-45`, `T-46`, `T-48`, `T-49`, `T-53`, `T-54`, `R-03`, `R-04`, `R-19`, `R-24`
