# Lector — Consolidated Decision Log

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Product decisions frozen; technical decisions recorded

## 1. How to interpret this log

- **Confirmed** means explicitly selected or frozen during discovery.
- **Provisional** means the direction is selected for evaluation, but evidence is required before final library/implementation commitment.
- **Recommendation** means suggested engineering implementation that realizes a decision; it is not itself a product-owner choice unless expressly confirmed.
- **Historical text missing** means the ID existed in the discovery sequence but the exact statement was not preserved in the consolidated record. Do not reconstruct it by guesswork.

## 2. Product decisions D-01 to D-73

| ID | Decision | Status |
|---|---|---|
| D-01 | General audience: readers of fiction, novels, non-fiction and other books | Confirmed |
| D-02 | All-in-one reading ecosystem: reading, learning, organization, statistics and discovery are similarly important | Confirmed |
| D-03 | Shared web/desktop core with platform-specific capabilities; web uses cloud books, desktop also supports local files | Confirmed |
| D-04 | Offline reading is essential; AI and advanced features may require internet | Confirmed |
| D-05 | AI uses hosted/cloud models | Confirmed |
| D-06 | Solo-developer and practically zero-budget constraint; prefer free/open-source services and tiers | Confirmed |
| D-07 | Broad ebook format support aspiration, subject to verified compatibility; DRM-protected formats are separate/out of scope | Confirmed |
| D-08 | Desktop imports copy source files into Lector-managed local storage | Confirmed |
| D-09 | Reading interaction adapts to the format, e.g. paginated PDF and configurable EPUB | Confirmed |
| D-10 | Collections are used to organize books | Confirmed |
| D-11 | Full annotation system is part of product direction | Confirmed |
| D-12 | Exact historical decision statement was not preserved in the consolidated decision record | Historical text missing — tracked in [R-01](./14_RISKS_OPEN_ITEMS.md) (non-release-blocker; recover from discovery transcript) |
| D-13 | Exact historical decision statement was not preserved in the consolidated decision record | Historical text missing — tracked in [R-01](./14_RISKS_OPEN_ITEMS.md) (non-release-blocker; recover from discovery transcript) |
| D-14 | Balanced first-release direction | Confirmed |
| D-15 | Detailed reading metrics/statistics | Confirmed |
| D-16 | Contextual AI tasks include definitions, explanations, translation, simplification, summarization and rewriting as product-direction capabilities | Confirmed; initial implementation narrowed by D-45 |
| D-17 | Learning-oriented vocabulary builder; later direction includes flashcards, spaced repetition, quizzes and mastery | Confirmed; advanced functions deferred initially |
| D-18 | Personalized ratings/reviews/recommendations and learning user preferences | Confirmed |
| D-19 | Personalized home with Continue Reading, recent books, activity, goals and recommendations | Confirmed |
| D-20 | Hybrid navigation: dedicated major areas plus contextual access | Confirmed |
| D-21 | Built-in statuses and custom collections; books may belong to multiple collections | Confirmed |
| D-22 | Configurable reader layouts/control panels | Confirmed |
| D-23 | Selection popover for common actions and side panel for deeper AI explanations, notes and vocabulary | Confirmed |
| D-24 | One shared React application for web and Electron, with platform adapters | Confirmed |
| D-25 | Offline downloaded books, reading progress and annotations | Confirmed |
| D-26 | Desktop is local-first, with optional cloud upload | Confirmed |
| D-27 | MongoDB Atlas preferred | Confirmed |
| D-28 | User's Google Drive is the initial cloud ebook storage rather than Lector-owned central object storage | Confirmed |
| D-29 | Specialized reader engines behind a common interface | Confirmed |
| D-30 | Automatically create visible `My Drive/Lector/Books/` folder | Confirmed |
| D-31 | Manage Lector-created Drive files; import existing Drive files explicitly through Google Picker; do not scan entire Drive | Confirmed |
| D-32 | Synchronize progress, bookmarks, highlights, notes, vocabulary and other Lector data across signed-in devices | Confirmed |
| D-33 | Provider-independent AI adapter, OpenRouter as initial gateway, other adapters/fallbacks possible | Superseded by [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md) (direct multi-provider waterfall; `OPENROUTER_*` API env cleanup in [ADR 0016](./adr/0016-phase8-backups-alerts-alpha-gate.md)) |
| D-34 | Zero-cost inference objective using free models/tiers and graceful quota/provider failure | Confirmed objective; no guarantee of unlimited free capacity |
| D-35 | AI context defaults to selected text plus surrounding sentence/paragraph, not entire book/chapter | Confirmed |
| D-36 | Google sign-in only initially | Confirmed |
| D-37 | Explicit user request before AI sends selected passage/context; explain what will be sent | Confirmed |
| D-38 | Strong standard security: HTTPS, secure OAuth, encrypted credentials at rest, safe local storage | Confirmed |
| D-39 | Complete account deletion: Lector data, authorization revocation, caches and optional Lector-managed Drive file deletion | Confirmed |
| D-40 | Responsiveness-first: fast startup, smooth reading, heavy work asynchronous | Confirmed |
| D-41 | Minimal telemetry: anonymous crash reports/essential diagnostics; no behavioral tracking by default | Confirmed |
| D-42 | Web alpha first; Electron follows after shared reader stability | Confirmed |
| D-43 | Broad common unprotected ebook formats target, subject to verified engine compatibility | Confirmed |
| D-44 | Comprehensive first release, with most planned capabilities | Confirmed; advanced learning features subject to D-45 |
| D-45 | Initial AI tools: definitions, explanations, translation and vocabulary save; defer advanced flashcards/SRS/quizzes/mastery | Confirmed |
| D-46 | Initial discovery uses user-selected interests and curated suggestions; avoid external book catalogue dependency | Confirmed |
| D-47 | Benchmark realistic workloads before setting measurable performance targets | Confirmed |
| D-48 | Public alpha open to anyone subject to subsequent adult-only and India-first refinements | Confirmed; apply D-64/D-69 |
| D-49 | Format targets: EPUB, PDF, TXT, HTML, RTF, DOCX, DRM-free MOBI, AZW3/KF8 and FB2; maintain capability matrix | Confirmed |
| D-50 | Public-alpha vertical-slice quality: each major area has usable end-to-end workflow; advanced features can follow | Confirmed |
| D-51 | Private star ratings/reviews, optional written reviews, interests and curated suggestions | Confirmed |
| D-52 | Field-aware sync: latest progress wins, independent annotations merge, genuine edit conflicts are surfaced | Confirmed |
| D-53 | Full export of Lector-generated data, not original commercial book files | Confirmed |
| D-54 | Long-term audience includes all ages, including under-18 readers, subject to safeguards | Confirmed |
| D-55 | Initial public alpha free and non-commercial; possible future commercialization | Confirmed |
| D-56 | Per-user quotas/rate limits for AI, file sizes, imports and expensive operations | Confirmed |
| D-57 | Production-data treatment from first alpha: scheduled backups, tested restoration, no surprise resets | Confirmed |
| D-58 | Preserve both versions of conflicting offline note edits and let user resolve | Confirmed |
| D-59 | ZIP export containing JSON, CSV statistics, Markdown/HTML notes and metadata | Confirmed |
| D-60 | General-audience product; not primarily designed or marketed to children | Confirmed |
| D-61 | No separate child-specific product mode or feature set | Confirmed |
| D-62 | Google sign-in mandatory, subject to policy/legal compliance | Confirmed |
| D-63 | Strict zero additional monthly budget for backup infrastructure | Confirmed constraint |
| D-64 | Public alpha is adult-only; defer under-18 accounts until compliant consent mechanism exists | Confirmed |
| D-65 | Future minor support uses the same Lector interface/features, with legally required safeguards; no children's mode | Confirmed |
| D-66 | India-first launch; international expansion later | Confirmed |
| D-67 | RPO <= 24 hours and RTO <= 24 hours as operational targets under zero-additional-cost strategy | Confirmed target; must be demonstrated |
| D-68 | Initial age eligibility uses 18+ attestation | Confirmed; minimal attestation, not full age verification |
| D-69 | India-only registration/availability during alpha | Confirmed policy; no elaborate geofencing system requested |
| D-70 | Prefer India hosting regions if technically suitable and affordable; otherwise use compliant reliable region | Confirmed preference |
| D-71 | Free-tier AI endpoints follow `disclosed_free_tier` policy: mandatory per-request `disclosureWarning` + explicit consent dialog (zero silent sends, zero full-book uploads, `tools: []`, no paid fallback) | Amended by [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md) (approved) |
| D-72 | Backup/restoration tests mandatory before public alpha | Confirmed |
| D-73 | Public alpha requires end-to-end vertical slices across major areas and no unresolved critical security/data-loss defects | Confirmed |

### 2.1 Interpretation of launch restrictions

The owner explicitly asked not to build elaborate age restriction or region-registration functionality. Therefore:

- Implement a minimal 18+ attestation at the appropriate alpha entry point; do not build ID verification or parental-consent infrastructure for the alpha.
- State India-first/India-only availability in launch policy and onboarding/terms. Do not build IP geofencing or a country-registration subsystem unless later required by legal advice or operational evidence.
- Do not create a separate child mode.
- Revisit under-18 eligibility before expanding access.

## 3. Technical decisions T-01 to T-55

| ID | Decision | Status / note |
|---|---|---|
| T-01 | pnpm workspaces + Turborepo monorepo | Confirmed |
| T-02 | React + Vite web app | Confirmed |
| T-03 | Electron + Vite + React desktop app | Confirmed |
| T-04 | Hono modular monolith with domain-oriented modules | Confirmed |
| T-05 | REST APIs with OpenAPI contracts | Confirmed |
| T-06 | Share domain logic, data models, validation, reader interfaces and reusable UI; use platform adapters | Confirmed |
| T-07 | Use MongoDB ODM: Mongoose (confirmed implementation) | Confirmed |
| T-08 | Hybrid embedding/referencing based on access patterns and growth | Confirmed |
| T-09 | Zod runtime validation/shared schemas | Confirmed |
| T-10 | ObjectId internally and UUID/opaque public IDs; support client-generated offline UUIDs | Confirmed |
| T-11 | Explicit, versioned migration scripts and schema versions | Confirmed |
| T-12 | No dedicated background job queue initially; use bounded scheduled work and durable task state | Confirmed |
| T-13 | Minimal multi-document transactions; prefer single-document atomicity and idempotency | Confirmed |
| T-14 | EPUB engine standardized on `foliate-js@1.0.1` (supersedes Readium Web vs `epub.js` candidate) | Accepted — [ADR 0009](./adr/0009-epub-engine-readium-web.md) |
| T-15 | Mozilla PDF.js with a custom Lector interface | Confirmed |
| T-16 | Hybrid legacy format strategy: native render where practical, conversion where appropriate | Confirmed |
| T-17 | Common annotation abstraction with format-specific location anchors | Confirmed |
| T-18 | Defer CBZ reader implementation | Confirmed |
| T-19 | EPUB layout preference stored per book | Confirmed |
| T-20 | Kindle-inspired reader workflow with consistent cross-format interaction language | Confirmed |
| T-21 | Browser IndexedDB for structured data and OPFS for book binaries | Confirmed |
| T-22 | Dedicated managed desktop library directory; retain original filename metadata | Confirmed — implemented in `@lector/platform-desktop` (`library-fs`) and wired into `apps/desktop` per [ADR 0017](./adr/0017-phase9-electron-desktop.md) |
| T-23 | Fully download cloud books before reading | Confirmed |
| T-24 | Automatic background synchronization, with platform-appropriate triggers | Confirmed |
| T-25 | Debounced local-first reading progress persistence | Confirmed |
| T-26 | Durable offline operation queue/outbox with unique operation IDs and idempotent server processing | Confirmed |
| T-27 | Hybrid offline UX: reading/actions offline, server-dependent operations online | Confirmed |
| T-28 | Google Identity Services identity; backend verifies ID token and issues Lector session | Confirmed |
| T-29 | Optional Google Drive consent step during onboarding; can skip and connect later | Confirmed |
| T-30 | `drive.file` as initial Google Drive scope | Confirmed |
| T-31 | Backend-managed encrypted Drive refresh tokens | Confirmed |
| T-32 | Electron OAuth authorization code + PKCE through system browser | Confirmed direction — loopback PKCE client wired in `@lector/platform-desktop` + `apps/desktop` per [ADR 0017](./adr/0017-phase9-electron-desktop.md); live Google Desktop OAuth client + server `desktop-exchange` route remain open (`R-09`) |
| T-33 | Immediate local Drive disconnection, remote revocation and credential deletion; pending retry if offline | Confirmed |
| T-34 | All AI requests through backend | Confirmed |
| T-35 | Per-action explicit AI consent | Confirmed |
| T-36 | Free-tier AI endpoints follow `disclosed_free_tier` policy with mandatory per-request `disclosureWarning` + explicit consent dialog (zero silent sends, zero full-book uploads, `tools: []`, no paid fallback) | Amended by [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md) (approved) |
| T-37 | Manually verified, version-controlled free model allowlist | Confirmed |
| T-38 | Free-only fallback; no automatic paid inference | Confirmed |
| T-39 | Global cache only for context-independent reusable requests; contextual outputs private or uncached | Confirmed with privacy safeguard |
| T-40 | Per-task user quotas plus aggregate provider quotas | Confirmed |
| T-41 | Hybrid sessions: web secure cookies; Electron main process and OS secure storage | Confirmed — Electron `safeStorage` + Linux `basic_text` → `session_only` fallback wired per [ADR 0017](./adr/0017-phase9-electron-desktop.md) |
| T-42 | Balanced ebook isolation; scripts disabled by default, active content restricted and isolated | Confirmed |
| T-43 | Hardened file-import validation and resource limits | Confirmed |
| T-44 | Application encryption for sensitive secrets; platform/database encryption for ordinary data | Confirmed |
| T-45 | Centralized authorization definitions and owner-scoped repository access | Confirmed |
| T-46 | Structured metadata-only logs | Confirmed |
| T-47 | Automated operational alerts for critical failures | Confirmed |
| T-48 | Layered testing: unit, integration, API contract, E2E and security tests | Confirmed |
| T-49 | Version-controlled reader regression corpus, including adversarial fixtures | Confirmed |
| T-50 | Windows, macOS and Linux desktop support target | Confirmed — unsigned alpha 3-OS build matrix configured in `.github/workflows/desktop.yml` per [ADR 0017](./adr/0017-phase9-electron-desktop.md); physical 3-OS QA and signing certs remain open |
| T-51 | Benchmark realistic workloads before setting numeric performance targets | Confirmed |
| T-52 | Automated CI/CD with PR checks, preview deployments and protected production release | Confirmed |
| T-53 | Pre-deployment backward-compatible migrations; destructive contraction in a later release | Confirmed with compatibility safeguard |
| T-54 | Automated backup verification and isolated restoration tests | Confirmed — local AES-256-GCM + SHA-256 tooling per [ADR 0016](./adr/0016-phase8-backups-alerts-alpha-gate.md); scheduled R2 workflows deferred until credentials ready |
| T-55 | Email for critical operational alerts | Confirmed — vendor-agnostic `AlertTransport` (`dry-run`/`resend`/`webhook`/`smtp`) per [ADR 0016](./adr/0016-phase8-backups-alerts-alpha-gate.md); live provider selection open |

## 4. Technical recommendations that are not separate owner decisions

- `@hono/zod-openapi` or a maintained compatible integration for T-09/T-05.
- `navigator.storage.persist()` and browser storage quota checks for T-21.
- A versioned annotation `location` discriminated union.
- A server idempotency receipt collection for T-26.
- A scheduled encrypted export to Cloudflare R2 for T-54, subject to quota/cost/runtime proof.
- Vitest and Playwright as likely test tools for T-48; version selection remains implementation work.
- Email provider selected after deliverability and free-tier review for T-55.

## 5. Decision change procedure

A change requires an ADR or decision-log amendment with: affected ID, evidence, alternatives, consequences for users/data/security/cost, migration path, tests and approval. External library replacement is not automatically a product change, but any effect on format support, privacy, data compatibility or launch promises must be reviewed.

## 6. Append-only amendments

### 6.1 Open-Source Ebook Catalog Integration (`2026-12-28`, `ADR 0018`, `18_OPEN_CATALOG_PRD.md`)

Approved by product owner on 2026-12-28. Narrows `01_PRODUCT_PRD.md` §6.7 and §8 non-goal "Full external book-catalogue aggregation" strictly to **public-domain and explicitly open-access, DRM-free** sources (zero commercial aggregation, zero CDL/borrow-only, zero central Lector ebook storage).

| ID | Decision | Status |
|---|---|---|
| `PD-CAT-01` | Programmatic interest/filter-driven suggestions via `GET /api/v1/catalog/suggestions` (zero live upstream calls) | Approved |
| `PD-CAT-02` | Bounded federated search across enabled open catalogs via `GET /api/v1/catalog/search` with dedupe & `sourcesStatus[]` | Approved |
| `PD-CAT-03` | Safe asset delivery via `GET /api/v1/catalog/items/:catalogId/download` (`stream` 50 MB cap / `manifest` 100 MB cap) + idempotent `POST /api/v1/catalog/items/:catalogId/import` | Approved |
| `PD-CAT-04` | Strict public-domain and open-access eligibility only (mandatory IA MDAPI `access-restricted-item` exclusion) | Approved |
| `PD-CAT-05` | Format Capability Matrix gating: `epub | pdf | txt | html` enabled; all others rejected with `415` | Approved |
| `PD-CAT-06` | Handoff to 10-step hardened import validator (`T-43`), OPFS/local storage (`T-21`–`T-23`), and opt-in `drive.file` resumable upload | Approved |
| `TD-CAT-01` | Monorepo placement in `apps/api/src/catalog/` (matching `ai`/`drive`; deviates from PRD §4.2's proposed `packages/infrastructure/` to avoid workspace churn) | Approved |
| `TD-CAT-02` | Tier 1 providers only (`gutenberg` offline dump/seed — zero `gutendex.com` runtime dep, `doab`, `openlibrary_ia`, `wikisource` with `requiresGeneration: true`); `arxiv`/BYO-OPDS deferred to Stage 4 | Approved |
| `TD-CAT-03` | Backward compat: `GET /api/v1/discover/suggestions` delegates to Open Catalog suggestions; web UI switches to `GET /api/v1/catalog/suggestions` | Approved |
| `TD-CAT-04` | Additive `books` fields: `sourceType?: "upload" | "drive_picker" | "open_catalog"` + `catalogProvenance?` (`BookSourceKind` untouched) | Approved |
| `TD-CAT-05` | Atlas M0 seed from `config/discovery-catalog.json` + offline `tooling/scripts/ingest-gutenberg-catalog.ts` | Approved |
| `TD-CAT-06` | `SafeOutboundFetcher`: HTTPS-only, strict allowlist (+ `^ia\d+\.us\.archive\.org$` & `^[a-z]{2,3}\.wikisource\.org$`), post-DNS IP check, max 3 manual redirects | Approved |
| `TD-CAT-07` | New MongoDB collections: `catalog_entries`, `catalog_query_cache`, `catalog_provider_state` (no binaries in MongoDB or R2) | Approved |
