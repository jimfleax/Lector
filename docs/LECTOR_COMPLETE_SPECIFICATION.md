# Lector — Complete Product and Engineering Specification

**Version:** 1.0  
**Date:** 27 December 2026

This file consolidates the individual documents in this package for convenient full-text review. The source files remain the canonical modular documents.


---

<!-- Source document: 00_README.md -->

# Lector — Product PRD and Engineering Documentation

**Document set version:** 1.0  
**Prepared:** 27 December 2026  
**Status:** Discovery complete; ready for implementation planning and technical validation  
**Product:** Lector — cross-platform ebook reader and reading ecosystem

## 1. Purpose of this package

This documentation set converts the completed Lector product and technical discovery process into an implementation-oriented specification. It is intended to be read by the product owner, a human engineering team, or an AI coding agent that needs to understand what to build, why the decisions were made, which constraints are mandatory, and what must be validated before release.

The package deliberately distinguishes:

- **Confirmed product decisions (`D-xx`)** — product direction and requirements frozen during product discovery.
- **Confirmed technical decisions (`T-xx`)** — architecture and engineering choices made during technical discovery.
- **Technical recommendations** — implementation detail recommended to realize those decisions; these are not automatically immutable product choices.
- **Open validation items** — facts or library/platform behaviors that must be proven through a prototype, current provider verification, operational test, or legal review.

Do not silently promote a recommendation or assumption into a confirmed decision. If implementation evidence makes a frozen decision impractical or unsafe, document the evidence, propose the smallest necessary change, and obtain approval before changing it.

## 2. Document index

A consolidated single-file version is available as `LECTOR_COMPLETE_SPECIFICATION.md`. The individual files below are the canonical modular specifications.

| File | Purpose |
|---|---|
| `01_PRODUCT_PRD.md` | Product vision, users, scope, features, lifecycle, non-functional needs and product decisions |
| `02_TECHNICAL_PRD.md` | Technical requirements, stack, constraints, quality attributes and implementation principles |
| `03_SYSTEM_ARCHITECTURE.md` | Application topology, monorepo boundaries, components and data flows |
| `04_DATA_ARCHITECTURE.md` | MongoDB entities, document modeling, identifiers, indexes, migrations and deletion |
| `05_API_SPECIFICATION.md` | REST conventions, API module map, contracts, authorization and error handling |
| `06_READER_ARCHITECTURE.md` | Format support, engine evaluation, common reader interface and annotation anchors |
| `07_OFFLINE_SYNC_SPEC.md` | Browser/desktop storage, outbox, synchronization, conflict handling and recovery |
| `08_AI_ARCHITECTURE.md` | AI consent, routing, provider privacy, caching, quotas and failure behavior |
| `09_SECURITY_PRIVACY.md` | Threat model, authentication, content isolation, imports, authorization and privacy |
| `10_INFRASTRUCTURE_OPERATIONS.md` | Hosting, backups, restore drills, monitoring, secrets and deployment operations |
| `11_TESTING_ACCEPTANCE.md` | Test strategy, regression corpus, acceptance criteria and release gates |
| `12_IMPLEMENTATION_ROADMAP.md` | Dependency-aware implementation milestones and sequencing |
| `13_DECISION_LOG.md` | Consolidated D-01–D-73 and T-01–T-55 register, with missing historical details explicitly marked |
| `14_RISKS_OPEN_ITEMS.md` | Risk register, validation backlog and release blockers |
| `15_AI_AGENT_EXECUTION_GUIDE.md` | Instructions for using this package as the source of truth during agent-assisted development |
| `16_TRACEABILITY_MATRIX.md` | Requirement-to-design-to-test traceability |
| `17_SOURCES_AND_REFERENCE_LINKS.md` | Official technical and policy references used in the specification |

## 3. Recommended reading order

1. Read `01_PRODUCT_PRD.md` to understand the product and frozen scope.
2. Read `02_TECHNICAL_PRD.md` and `03_SYSTEM_ARCHITECTURE.md` to understand the architecture.
3. Read the specialist specifications in `04` through `10` before implementing their respective domains.
4. Use `11_TESTING_ACCEPTANCE.md` and `16_TRACEABILITY_MATRIX.md` to determine how each feature is verified.
5. Use `12_IMPLEMENTATION_ROADMAP.md` to sequence work.
6. Use `13_DECISION_LOG.md`, `14_RISKS_OPEN_ITEMS.md` and `15_AI_AGENT_EXECUTION_GUIDE.md` as governance documents throughout implementation.

## 4. Normative language

The words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** and **MAY** have their conventional requirements meaning:

- **MUST / MUST NOT:** release-critical requirement unless explicitly marked as a later phase.
- **SHOULD / SHOULD NOT:** expected default; deviations require a written reason and review.
- **MAY:** optional capability or implementation choice.

A requirement marked **Alpha** is expected before public alpha. A requirement marked **Later** is part of the longer product direction but is not necessarily required in the first public alpha. Where the frozen decisions specify a full vertical slice, the first alpha must provide usable end-to-end workflows for the major product areas rather than disconnected mock interfaces.

## 5. Source and freshness policy

Technical documentation for frameworks, identity providers, storage systems, model providers, hosting plans and platform policies changes over time. The links in this package are authoritative references reviewed on 27 December 2026 where practicable, not permanent guarantees. Recheck them immediately before implementation and release, especially:

- Google OAuth client types, consent verification and Drive API scope policy.
- OpenRouter model endpoint pricing, provider training/retention policies and free quotas.
- Vercel Hobby plan eligibility, function/schedule limits and commercial-use terms.
- Cloudflare R2 free-tier limits and billing behavior.
- MongoDB Atlas tier behavior and backup/export compatibility.
- Electron safe-storage behavior on each supported operating system.
- EPUB engine maturity and licensing.

Links are included in the specialist documents. If a source conflicts with this specification, record the conflict in `14_RISKS_OPEN_ITEMS.md` and determine whether the source reveals an implementation detail, a changed external constraint, or a required product decision change.

## 6. Important scope and evidence caveats

1. The product decision register contains two historical IDs, D-12 and D-13, whose exact statements were not preserved in the consolidated discovery record available during document generation. They are intentionally marked as missing historical text. No requirement has been fabricated for them. Recover their exact wording from the original discovery transcript before relying on those IDs.
2. The EPUB engine is not yet finally selected. Readium Web is the preferred prototype candidate, but the project currently describes itself as work in progress and the comparison with epub.js must be completed before a production commitment.
3. This package specifies broad support targets for several formats. A file extension is not a compatibility guarantee. Each parser/renderer, DRM limitation, conversion path and supported feature must be tested and documented.
4. The zero-additional-monthly-cost objective is a design constraint, not a guarantee that all third-party free tiers will remain free or sufficient. Quota exhaustion must fail safely rather than silently incur charges.
5. The public alpha is India-first, adult-only and non-commercial. The specification preserves the agreed minimal eligibility and availability posture; it does not introduce an elaborate age-verification system or geofencing product feature.
6. This is an engineering/product specification, not legal advice. Privacy notices, India DPDP compliance, Google OAuth verification, copyright/DRM policy and any later commercialization require appropriate review before launch.

## 7. Change control

Every material change must record:

- The affected decision or requirement ID.
- The reason and supporting evidence.
- Whether the change affects product scope, architecture, privacy, security, budget or delivery sequence.
- Migration and backward-compatibility consequences.
- Tests and acceptance criteria that change.
- Approval from the product owner.

Keep the decision log append-only where practical. Do not rewrite history to make a changed decision appear to have been the original choice.


---

<!-- Source document: 01_PRODUCT_PRD.md -->

# Lector — Product Requirements Document

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Product discovery frozen; specification baseline

## 1. Product summary

Lector is a general-purpose ebook reading application and reading ecosystem for people who read fiction, novels, non-fiction, educational material and other digital publications. It combines a high-quality reading experience with library organization, annotations, vocabulary learning, reading statistics, discovery and contextual AI assistance.

Lector is intended to feel like one coherent reading product across web and desktop. It supports multiple file formats through specialized rendering engines, but presents a consistent interaction model: a recognizable library, a comfortable reader, stable reading position, selection actions, annotations, notes, vocabulary and synchronized reading activity. Format-specific controls remain where the underlying file format requires them; a PDF cannot be made to behave exactly like a reflowable EPUB.

The web application is the first launch platform. Desktop follows once the shared reader and domain architecture are stable. The desktop application supports local file imports into Lector-managed storage. The web application supports cloud-backed books and offline downloads in browser storage. Google Drive is the initial user-owned cloud storage provider for ebook binaries. Lector stores account data and reading metadata in its own backend database.

## 2. Product vision

Make reading digital books feel effortless, organized, personal and useful beyond the act of turning pages. Lector should help people build a durable reading library, understand what they read, preserve useful passages, learn vocabulary, reflect on progress and continue reading across devices.

Lector should not be positioned as a school-only application or a children-first product. It is a general-audience reader. The initial public alpha is adult-only and India-first, with a future path to supporting under-18 readers after legally required safeguards are in place.

## 3. Product principles

1. **Reading quality first:** opening and reading a book must be reliable, responsive and comfortable. Supporting many formats must not degrade the core reader.
2. **One coherent product:** different rendering engines must share the same navigation conventions, typography philosophy where applicable, selection actions, annotation model, progress model and visual language.
3. **Offline resilience:** ordinary reading and local user actions must remain available without an active network connection when the required book is available locally.
4. **User ownership:** users control their imported files and Lector-generated data. Lector must not silently scan or take over an entire Google Drive.
5. **Privacy by design:** book content is not sent to AI unless the user explicitly triggers a request and understands what context will be shared.
6. **No hidden inference charges:** AI must not silently switch to paid inference. When free capacity is unavailable, the feature must fail gracefully.
7. **Progress is durable:** reading progress, notes, highlights and vocabulary must not disappear because a tab closes or a network request fails.
8. **Progressive complexity:** build the full product direction through usable vertical slices, not a large collection of unfinished controls.
9. **Low-cost engineering:** prefer open-source libraries and free tiers, but never trade away security, data integrity or user trust merely to preserve a nominally free architecture.

## 4. Target users and use contexts

### 4.1 General readers

People reading novels, essays, non-fiction, reference books and other publications. Their needs include import, library organization, comfortable reading, bookmarks, highlights, notes, search/navigation and progress tracking.

### 4.2 Learning-oriented readers

Readers who collect unfamiliar words, save explanations, translate or simplify difficult passages and revisit useful concepts. The first release focuses on vocabulary capture and essential contextual AI. Advanced flashcards, spaced repetition, quizzes and mastery tracking are later capabilities.

### 4.3 Multi-device readers

Readers who use a browser and one or more desktop devices. They need stable cloud metadata synchronization, local offline access, predictable conflict resolution and an understandable distinction between a book binary and its Lector-generated metadata.

### 4.4 Reader with a local-only library

A desktop user may import files into Lector-managed local storage without uploading them to Google Drive. The local library must work independently of Drive authorization.

## 5. Platforms and launch posture

### 5.1 Web

- First release platform.
- React application built with Vite.
- Cloud account and metadata services through the Hono API.
- Google Drive used for cloud book storage.
- Offline book downloads stored in browser-managed storage.
- Browser compatibility targets will be confirmed through testing.

### 5.2 Desktop

- Electron application using React and Vite.
- Released after the shared reader implementation is stable on web.
- Windows, macOS and Linux are the target operating systems.
- Desktop imports copy files into a dedicated Lector-managed directory.
- Local files remain available without Google Drive.
- Native filesystem operations and secure credential storage are behind desktop adapters.

### 5.3 Public alpha restrictions

- India-first availability.
- Adult-only public alpha, using a simple 18+ attestation rather than a comprehensive age-verification system.
- No elaborate country-detection or geofencing subsystem is part of the product scope.
- The product is general audience, not primarily directed at children.
- Initial alpha is free and non-commercial.
- Reassess hosting and commercial-use terms before any monetization or commercial launch.

These are launch policies and minimal account-entry requirements, not a mandate to build a jurisdiction engine, identity-document verification, parental control system or child-specific interface.

## 6. Core product areas

### 6.1 Library and home

The home experience is personalized and surfaces:

- Continue Reading.
- Recently opened books.
- Reading activity and progress.
- Reading goals.
- Personal library and collections.
- Curated suggestions based initially on user-selected interests.

Navigation uses a hybrid structure: major areas receive dedicated navigation, while context-sensitive actions remain accessible from the current book or selection.

### 6.2 Book import and management

Supported import/storage concepts:

- Desktop: import copies files to a Lector-managed directory.
- Web: use Google Drive and browser downloads for offline use.
- Existing Drive files: users explicitly choose files through Google Picker; Lector must not scan the entire Drive.
- Lector creates a visible `My Drive/Lector/Books/` folder for its own managed cloud files.
- Lector retains original filename and source metadata even when managed internal filenames use opaque IDs.
- The same book may appear in more than one user collection.
- Built-in reading statuses coexist with user-created collections.

A book's binary, the user's metadata about the book, and the file's availability on a particular device are separate concepts. Removing a downloaded copy must not remove annotations or progress.

### 6.3 Reading experience

The reader should follow a familiar Kindle-like workflow without copying proprietary implementation details:

1. Open a book from the library or Continue Reading.
2. Restore the last known reading location.
3. Present a clean reading surface with consistent controls.
4. Allow navigation, typography/layout adjustment where the format supports it, and progress visibility.
5. Selecting text opens a contextual action surface.
6. Common actions include highlight, note, vocabulary save and AI assistance.
7. Deeper explanations and notes appear in an appropriate side panel or detail surface.
8. Save progress and local actions immediately; synchronize when online.
9. Provide a central place to revisit annotations, notes, bookmarks and vocabulary.

Format-specific controls are expected. EPUB supports reflowable typography and reading layout controls. PDF supports page navigation, zoom and page-fit controls. Fixed-layout documents remain fixed-layout where required by the publication.

### 6.4 Annotations and notes

The annotation system includes highlights, notes and bookmarks. It must:

- Preserve selected text where available.
- Store a stable format-specific location anchor.
- Support local offline creation and later synchronization.
- Preserve independent annotations from different devices.
- Detect concurrent edits to the same note and preserve both versions for user resolution.
- Expose annotations in a centralized review surface.

### 6.5 Vocabulary and contextual AI

Initial AI capabilities:

- Define a selected word or phrase.
- Explain selected text.
- Translate selected text into a chosen language.
- Help simplify or clarify text where appropriate.
- Save a word or phrase into the user's vocabulary collection.

Every AI request requires an explicit action. Before the request is sent, the UI must identify the selected text and limited surrounding context that will leave the device. Entire books or chapters are not submitted by default.

The vocabulary builder is a first-release capability. Flashcards, spaced repetition, quizzes, mastery tracking and advanced learning paths remain later-phase capabilities.

### 6.6 Reading activity and statistics

Provide detailed reading metrics and activity history. The initial scope should be based on trustworthy events Lector actually records, not inferred or fabricated reading time. Metrics may include books opened/completed, sessions, reading duration, pages/locations progressed where meaningful, goals and activity trends.

Metrics must distinguish format-dependent measures. A PDF page and an EPUB percentage are not inherently equivalent units.

### 6.7 Discovery, rating and review

Initial discovery relies on user-selected interests and curated suggestions rather than a dependency on an external global book catalogue. Users may assign private star ratings and optional written reviews. The initial recommendation system learns preferences from explicit interests and Lector's own available feedback without requiring external catalogue integration.

### 6.8 Collections and statuses

Books have built-in statuses and may belong to multiple custom collections. Collection membership must not be modeled as exclusive. The UI should make it easy to filter the library by status, collection, recency and other available metadata.

### 6.9 Export and account deletion

Users can export Lector-generated information in a ZIP package containing:

- JSON data.
- CSV reading statistics.
- Markdown or HTML notes.
- Relevant metadata.

Original commercial book binaries are not included in the Lector data export by default.

Account deletion must remove Lector-held account data, revoke external authorization, clear relevant caches and offer explicit deletion of Lector-managed Google Drive files. Deleting Drive files requires clear confirmation because this is a destructive action on the user's external storage. The process must distinguish Lector data, Lector-managed Drive objects, imported original desktop files and cached copies.

## 7. Supported format targets

The product direction targets broad support for common unprotected formats. A format being listed here does not mean every feature or every malformed/variant file is guaranteed to work.

| Format | Target handling | Important qualification |
|---|---|---|
| EPUB | Dedicated reflowable/fixed-layout reader engine | Final engine selected after prototype bake-off |
| PDF | PDF.js-backed renderer | Scanned PDFs do not automatically contain selectable text; OCR is separate/deferred |
| TXT | Lightweight text renderer | Encoding detection and large-file handling required |
| HTML | Sanitized HTML renderer | Active content restricted and isolated |
| RTF | Conversion or supported parser | Layout fidelity must be measured |
| DOCX | Conversion into a common reading representation | Conversion may not preserve all Word layout features |
| FB2 | Native parser or conversion | Library maturity and test coverage to be validated |
| MOBI | DRM-free support target | DRM-protected books are out of scope |
| AZW3/KF8 | DRM-free support target | DRM-protected books are out of scope |
| CBZ | Deferred | Do not implement in the initial reader release |

Create and maintain a format capability matrix covering open/render, navigation, selectable text, search, images, metadata, progress, annotations, offline and conversion limitations.

## 8. Product non-goals for initial release

- Circumventing DRM or decrypting protected Kindle books.
- Full external book-catalogue aggregation.
- A children-specific product mode.
- A dedicated parental dashboard or parental controls.
- Complex age verification or geofencing systems.
- A built-in OCR pipeline as a prerequisite for PDF reading.
- CBZ/comics reader in the initial release.
- Advanced SRS/flashcards/quizzes/mastery workflows in the first AI release.
- Social sharing, public review feeds or public profiles unless separately approved.
- Central Lector object storage for users' entire ebook libraries.

## 9. Product quality requirements

- Reading must remain usable when the network is unavailable, provided the book is available locally.
- Local user actions must be durable before they are represented as saved.
- A book cache must never be confused with the user's canonical book record or annotations.
- Cross-device progress and annotations must synchronize without silently discarding concurrent edits.
- AI content must not be transmitted without explicit action.
- AI must not use paid fallback automatically.
- The reader should maintain consistent design conventions across supported formats.
- Public alpha must provide end-to-end vertical slices across the major product areas.
- No unresolved critical security or data-loss defects may remain at public alpha.
- Backup creation and restoration must be tested before public alpha.

## 10. Product decisions

The authoritative consolidated decision register is `13_DECISION_LOG.md`. Product IDs D-01 through D-73 are frozen. D-12 and D-13 are explicitly marked as missing historical text because their exact statements were not preserved in the source record available for this compilation. Do not infer their content.

## 11. Product success criteria

Public alpha readiness is measured primarily by reliable complete workflows, not by the number of screens:

- A new user can create a Lector account using Google.
- The user can use the library without granting Drive permissions, and can optionally connect Drive during onboarding.
- The user can import/open supported formats through their appropriate paths.
- The reader restores progress and offers format-appropriate controls.
- Highlights, notes, bookmarks and vocabulary can be created, persisted offline and synchronized.
- The user can explicitly request contextual AI and see a clear failure state when free capacity is unavailable.
- User data can be exported and the account can be deleted through the defined lifecycle.
- Reading activity and basic discovery/review flows work end-to-end.
- Backups can be verified and restored within the declared recovery objectives.
- No critical authorization, import, data-loss or privacy defects remain open.


---

<!-- Source document: 02_TECHNICAL_PRD.md -->

# Lector — Technical Product Requirements Document

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Technical discovery complete; architecture baseline

## 1. Purpose

This document describes the engineering requirements and technical architecture for Lector. It translates the product PRD into implementation boundaries, platform responsibilities, data-flow requirements, quality attributes and release constraints.

The system is designed as a TypeScript monorepo with a shared React application model, a Hono modular-monolith API, MongoDB persistence, platform-specific storage adapters and format-specific reader engines. The web application launches first. Electron follows after the shared reading experience is stable.

## 2. Confirmed technology direction

| Area | Direction | Status |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | Confirmed |
| Web application | React + Vite | Confirmed |
| Desktop | Electron + Vite + React | Confirmed |
| Backend | Hono modular monolith, domain-oriented modules | Confirmed |
| API | REST + OpenAPI | Confirmed |
| Shared code | Domain logic, contracts, validation, reader interfaces, reusable UI | Confirmed |
| Database | MongoDB Atlas | Product decision |
| MongoDB access | ODM; Mongoose recommended implementation | Confirmed direction; library version to validate |
| Validation | Zod shared schemas | Confirmed |
| API documentation | Hono Zod OpenAPI integration | Recommended implementation |
| IDs | MongoDB ObjectId internally; UUID/opaque IDs externally | Confirmed |
| Migration | Explicit versioned scripts | Confirmed |
| Background jobs | No dedicated queue initially | Confirmed |
| Transactions | Minimal; prefer atomic single-document operations | Confirmed |
| EPUB | Prototype Readium Web and epub.js; Readium is provisional preference | Open validation |
| PDF | Mozilla PDF.js with custom Lector UI | Confirmed |
| Browser metadata | IndexedDB | Confirmed |
| Browser book files | OPFS | Confirmed |
| Desktop books | Dedicated managed directory | Confirmed |
| Cloud book read | Fully download before reading | Confirmed |
| Sync | Background, platform-specific scheduler | Confirmed |
| AI | Backend-only via provider adapter; OpenRouter initial gateway | Confirmed |
| AI free models | Verified allowlist; no paid automatic fallback | Confirmed |
| Deployment | Vercel for web/API initially | Existing product direction; verify plan eligibility and quotas |
| Backups | Encrypted exports to low-cost object storage such as R2, subject to proof | Technical recommendation based on zero-cost constraint |

## 3. System quality attributes

### 3.1 Reliability and data integrity

- The app MUST persist offline user actions locally before reporting them as saved.
- The server MUST process synchronization operations idempotently.
- A retry MUST NOT create duplicate annotations, bookmarks or vocabulary entries.
- Concurrent edits to a note MUST preserve both versions for resolution.
- Reading progress MUST be updated locally immediately and synchronized later.
- Backup verification and isolated restoration tests MUST pass before public alpha.
- Account deletion and migrations MUST be resumable or recoverable.

### 3.2 Performance

- The web and desktop shells MUST load without blocking on AI or external catalogue services.
- Book parsing and rendering MUST not block the primary UI thread for long operations; use workers or incremental processing where supported by the selected engine.
- Large book files MUST not be repeatedly copied into memory without need.
- Reading progress writes MUST be debounced while local persistence remains prompt.
- Performance targets are established after representative benchmarks, not by arbitrary estimates.

### 3.3 Security

- Imported books are untrusted content.
- Electron renderer MUST NOT receive unrestricted Node.js access.
- Electron MUST use context isolation, sandboxing, a narrow preload bridge, restrictive CSP and IPC sender validation.
- Secrets MUST not be shipped in Vite client environment variables or packaged renderer code.
- Google Drive refresh tokens MUST be encrypted at rest and never exposed to renderer code.
- All protected resources MUST be authorized for the authenticated user.
- API inputs MUST be validated; authorization and business invariants require separate checks.
- AI requests MUST require explicit user action.

### 3.4 Privacy

- Lector MUST NOT transmit book text to AI by default.
- AI requests MUST contain only the selected passage and limited surrounding context necessary for the requested task.
- The provider must not train on submitted Lector content.
- Safety/abuse retention is allowed only under the selected disclosed no-training policy; do not claim Zero Data Retention.
- Logs MUST exclude book content, selected passages, prompts, responses, access tokens, refresh tokens and session credentials.
- User data export and deletion MUST be supported.

### 3.5 Availability and cost

- The initial architecture SHOULD remain within a zero-additional-monthly-cost target during low-volume public alpha.
- Quota exhaustion MUST fail safely and visibly. It MUST NOT trigger unapproved paid usage.
- Provider free quotas, Vercel limits, MongoDB tier behavior and R2 quotas MUST be monitored and revalidated.
- RPO and RTO target no more than 24 hours, subject to successful drills.

## 4. Architectural principles

1. Modular monolith before microservices.
2. Domain and application layers do not import Mongoose, Hono, Electron or browser APIs.
3. Platform differences are isolated behind adapters.
4. Reader engines implement a shared Lector reader contract but retain format-native location representations.
5. MongoDB document design follows access patterns and growth characteristics.
6. Use multi-document transactions only when a real invariant requires atomicity across documents.
7. Use explicit migration scripts; do not hide data migrations in normal request paths.
8. Local persistence/outbox is the source of immediate offline durability; the server is the shared synchronized authority.
9. External providers are adapters, not domain concepts.
10. All critical user data operations are observable through metadata without recording private content.

## 5. Monorepo and package boundaries

The detailed proposed layout appears in `03_SYSTEM_ARCHITECTURE.md`. The key constraints are:

- `apps/web` owns web composition and routing.
- `apps/desktop` owns Electron main/preload/renderer composition.
- `apps/api` owns Hono route registration and deployment entry point.
- Shared packages contain domain models, application services, Zod contracts, reader abstractions, synchronization protocol and reusable UI.
- Infrastructure packages contain Mongoose models/repositories, Google clients, OpenRouter adapters and platform storage implementations.
- Domain packages MUST NOT depend on apps or infrastructure.

Do not create a package for every small utility. Package boundaries must reflect stable responsibilities and independent testability.

## 6. Backend requirements

- Hono API MUST be modular by domain.
- REST endpoints MUST be versioned (recommended base `/api/v1`).
- Zod schemas SHOULD define request/response validation and OpenAPI documentation through `@hono/zod-openapi` or a compatible maintained integration.
- Mongoose models MUST remain in infrastructure/persistence.
- Services MUST use repository interfaces or application ports, not direct Mongoose model access.
- Ownership-aware repository methods MUST scope queries to the authenticated user.
- Mutating sync endpoints MUST accept an idempotency/operation identifier.
- Critical asynchronous operations MUST persist state; do not rely on fire-and-forget callbacks after an HTTP response.

## 7. Local storage requirements

### Web

- IndexedDB stores structured metadata, local user-generated records, sync outbox and sync cursors.
- OPFS stores downloaded book binaries and temporary downloads.
- Request persistent storage where available, but treat permission as best effort.
- Display storage state and handle quota/eviction gracefully.
- A book must not be marked available offline until file verification and metadata commit succeed.

### Desktop

- Use an OS-appropriate Lector-managed directory for book files.
- Store original filenames and import provenance as metadata while using internal identifiers for managed filenames.
- Keep credentials in the Electron main process and OS secure storage when trustworthy.
- On Linux, detect Electron safeStorage `basic_text`; do not persist refresh credentials in that fallback.

The precise desktop local metadata implementation should be chosen during a small persistence prototype. Reusing IndexedDB/OPFS inside the Electron renderer may simplify cross-platform logic, but this must be tested for migration and crash durability before adoption.

## 8. Synchronization requirements

- Background synchronization begins when connectivity and authentication are available.
- The web implementation must not assume Background Sync or a continuously running service worker.
- Foreground triggers include startup, tab visibility/resume, connectivity restoration, user action and periodic active-session checkpoints.
- Electron uses an app-level coordinator while the app is running.
- The client generates UUID operation IDs for offline-created records.
- The server deduplicates operations by user and operation ID.
- Sync must use cursor/revision-based incremental pull, not repeatedly download the entire database.
- Deletions use tombstones long enough for offline devices to observe them.
- Conflict rules are field-aware; see `07_OFFLINE_SYNC_SPEC.md`.

## 9. Reader requirements

- All renderers implement a shared reader lifecycle and capability interface.
- Format-specific anchors are stored in a common envelope with strongly typed payloads.
- Reader UI consistency is more important than forcing identical controls on all formats.
- Readium Web and epub.js must be evaluated with the same test corpus before choosing an EPUB engine.
- PDF.js is the selected PDF rendering foundation.
- Conversion paths must preserve enough structure and text mapping for navigation and annotations where feasible.
- DRM circumvention is prohibited.

## 10. AI requirements

- All requests pass through Hono; no provider keys in clients.
- The user explicitly triggers every request.
- Consent UI identifies selected text/context and destination category (external AI provider).
- Only approved model endpoints with verified no-training policies can receive content.
- Models are selected from a manually maintained free allowlist.
- Automatic fallback is restricted to approved free endpoints.
- No paid inference without a separate, explicit future decision and user approval.
- Global caching is restricted to context-independent reusable outputs; contextual answers are private user-scoped or uncached.
- Per-task user limits and aggregate provider quotas are enforced.

## 11. Security and operations requirements

See `09_SECURITY_PRIVACY.md` and `10_INFRASTRUCTURE_OPERATIONS.md`. At minimum:

- Google ID token validation on the server.
- Lector-controlled session lifecycle.
- Separate Drive OAuth authorization.
- `drive.file` as the initial narrow scope.
- PKCE system-browser flow for Electron, subject to proof of the backend token exchange.
- Hardened file import pipeline.
- Centralized authorization and per-resource ownership checks.
- Metadata-only logs.
- Email alerts for critical operational failures.
- Backup encryption and an independently recoverable encryption key.

## 12. Delivery and release constraints

- Web alpha first; desktop release after shared reader stability.
- Windows, macOS and Linux are the desktop targets.
- CI runs lint, type checks, unit/integration/API tests and relevant security checks.
- Preview deploys use isolated non-production resources.
- Pre-deployment migrations must be backward-compatible; destructive contraction happens in a later release.
- Public alpha requires full vertical slices across major product areas and no unresolved critical security/data-loss defects.

## 13. Decision governance

The authoritative technical decision register is `13_DECISION_LOG.md`. T-14 (EPUB engine) remains provisional pending prototype results. Mongoose is the recommended ODM implementation, not an irreversible product requirement. Exact providers, quotas, hosting plan fit and reader library versions must be verified at implementation time.


---

<!-- Source document: 03_SYSTEM_ARCHITECTURE.md -->

# Lector — System Architecture

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Architecture overview

Lector is a modular-monolith application delivered through a TypeScript monorepo. The web and desktop clients share domain logic, API contracts, reader abstractions, synchronization protocol and reusable UI components. Platform-specific filesystem, browser storage, credential storage and native integration remain behind adapters.

The backend is a Hono REST API deployed initially on Vercel. It owns user identity mapping, application sessions, authorization, metadata persistence, Drive token custody, AI routing, synchronization endpoints, export/deletion workflows and operational task endpoints. MongoDB Atlas is the metadata database. Google Drive stores cloud ebook binaries in the user's account. Local devices retain downloaded or imported binaries.

### 1.1 High-level topology

```mermaid
flowchart TB
  subgraph CLIENTS[Client applications]
    WEB[Web app\nReact + Vite]
    DESKTOP[Electron app\nMain + Preload + React Renderer]
  end

  subgraph SHARED[Shared TypeScript packages]
    DOMAIN[Domain and application services]
    CONTRACTS[Zod contracts / OpenAPI types]
    READER[Reader abstraction and adapters]
    SYNC[Sync protocol / outbox logic]
    UI[Shared UI components]
  end

  subgraph BACKEND[Hono modular monolith]
    AUTH[Identity and sessions]
    LIBRARY[Library and collections]
    ANNOTATIONS[Annotations and vocabulary]
    SYNCAPI[Sync and device state]
    DRIVE[Google Drive adapter]
    AI[AI orchestration]
    EXPORT[Export and deletion]
    OPS[Backup / scheduled operations]
  end

  DB[(MongoDB Atlas)]
  DRIVEAPI[(User's Google Drive)]
  OPENROUTER[OpenRouter / approved model endpoints]
  R2[(Encrypted backup object storage)]

  WEB --> SHARED
  DESKTOP --> SHARED
  WEB -->|HTTPS REST| BACKEND
  DESKTOP -->|HTTPS REST| BACKEND
  BACKEND --> DB
  BACKEND --> DRIVEAPI
  BACKEND --> OPENROUTER
  OPS --> R2
  WEB -. local metadata .-> IDB[(IndexedDB)]
  WEB -. local book binaries .-> OPFS[(OPFS)]
  DESKTOP -. local book binaries .-> FS[(Managed filesystem library)]
```

The diagram describes logical ownership. Shared TypeScript packages are consumed by the clients and, where suitable, the API; the API does not execute the UI. The browser storage and desktop filesystem are local to each installation.

## 2. Monorepo structure

The following is a proposed layout, not a requirement to split every folder into a separate package. Keep packages few and responsibility-based.

```text
lector/
├── apps/
│   ├── web/                   # React + Vite browser application
│   ├── desktop/               # Electron main, preload and React renderer
│   └── api/                   # Hono deployment entry point
├── packages/
│   ├── domain/                # Entities, value objects, invariants
│   ├── application/           # Use cases and repository ports
│   ├── contracts/             # Zod request/response schemas and DTOs
│   ├── persistence/            # Mongoose models and repository adapters
│   ├── reader-core/            # Reader contracts, events and capabilities
│   ├── reader-epub/            # EPUB adapter (selected engine after spike)
│   ├── reader-pdf/             # PDF.js adapter
│   ├── reader-text/            # TXT/HTML and normalized document adapters
│   ├── sync-core/              # Operation envelope, conflict and cursor logic
│   ├── platform-web/           # IndexedDB, OPFS, browser capabilities
│   ├── platform-desktop/       # Filesystem, safe storage and IPC clients
│   ├── ui/                     # Shared visual components and design tokens
│   └── config/                 # Shared TypeScript, lint and test configuration
├── tooling/
│   ├── migrations/             # Versioned database migrations
│   ├── fixtures/               # Legal test book corpus and metadata
│   └── scripts/                # Validation, export and maintenance scripts
├── docs/                       # This documentation set
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

### 2.1 Dependency direction

```mermaid
flowchart TD
  DOMAIN[domain] --> NONE[No framework or infrastructure dependencies]
  APP[application] --> DOMAIN
  APP --> PORTS[Repository / provider interfaces]
  INFRA[persistence and provider adapters] --> APP
  INFRA --> DOMAIN
  API[Hono API] --> APP
  API --> CONTRACTS[contracts]
  WEB[web app] --> CONTRACTS
  WEB --> UI[ui]
  WEB --> READER[reader packages]
  DESKTOP[desktop app] --> CONTRACTS
  DESKTOP --> UI
  DESKTOP --> READER
```

Rules:

- Domain code MUST NOT import Mongoose, Hono, Electron, Vite, browser globals or provider SDKs.
- Application use cases depend on interfaces (ports), not implementations.
- Mongoose and external provider SDKs live in infrastructure adapters.
- API route handlers perform transport concerns and call application use cases.
- React components do not query MongoDB or call external AI providers directly.
- Electron renderer communicates with privileged capabilities through a narrow preload API.
- Do not create cyclic package dependencies.

## 3. Backend modular monolith

Hono is organized into domain modules registered through one API application. Initial modules:

| Module | Responsibilities |
|---|---|
| Identity | Google ID token verification and Lector identity mapping |
| Session | Issue, rotate, revoke and expire Lector sessions |
| User | Profile, preferences, account status and deletion state |
| Library | Books, source metadata, statuses and collections |
| Drive | Drive credential lifecycle, folder management, Picker imports and binary download/upload metadata |
| Reading | Progress, reading sessions, goals and statistics |
| Annotation | Highlights, notes and bookmarks |
| Vocabulary | Saved words and definitions/explanations |
| Discovery | Interests, curated suggestions, private ratings and reviews |
| Sync | Outbox ingestion, idempotency, pull cursor, conflict and tombstone behavior |
| AI | Consent-bound task execution, model allowlist, quotas, cache and provider adapters |
| Export | Data export and account deletion orchestration |
| Operations | Health, scheduled backup orchestration and operational status |

A module may contain route, application, domain and infrastructure files without becoming a microservice. Split services only if demonstrated operational or scaling requirements justify it.

## 4. Important data flows

### 4.1 Sign-in

1. Client obtains a Google identity assertion through Google Identity Services or the approved platform-specific Google identity flow.
2. Client sends the assertion to the Lector identity endpoint.
3. Backend verifies signature, issuer, audience, expiry and applicable anti-CSRF/nonce protections using Google's supported verification library.
4. Backend identifies the external account using Google's stable `sub` claim, not email as the primary identity key.
5. Backend creates or retrieves the Lector user and issues a Lector session.
6. Web uses secure cookies. Electron receives a narrowly scoped application session credential via a validated handoff and keeps it in the main process/OS storage where secure storage is available.

Google Drive consent is a separate, optional onboarding step after account creation. The product remains usable without Drive authorization.

### 4.2 Open a cloud book

1. User selects a known Drive file or a file created by Lector.
2. Backend checks the user's Drive connection and file access metadata.
3. Backend obtains a short-lived access token from its encrypted refresh token.
4. Client requests a download operation; the backend or a secure download flow retrieves file content using an authorized path.
5. Client downloads the full binary to a temporary local file/object.
6. Client checks expected metadata and integrity where possible.
7. Client promotes the completed file into its managed cache and marks it available offline.
8. Reader engine opens the local binary.

The precise binary transfer arrangement (backend proxy versus short-lived authorized direct download) must be selected with token exposure, CORS, quota and large-file behavior in mind. Refresh tokens never go to the client. Access tokens should not be placed in URLs or logs.

### 4.3 Create an annotation offline

1. Reader engine produces a format-specific location anchor.
2. Domain/application logic creates an annotation with a client-generated public UUID.
3. One local database transaction writes the annotation and its outbox operation.
4. UI reports that the annotation is saved locally and marks it pending synchronization.
5. Sync coordinator submits the operation with a unique operation ID and base revision if relevant.
6. Server verifies session, ownership, payload and idempotency.
7. Server applies the operation or records a conflict; it acknowledges the operation.
8. Client marks the outbox item acknowledged and updates its server revision/cursor.

### 4.4 Contextual AI request

1. User selects text and chooses an AI action.
2. UI shows the exact selected text and limited surrounding context that will be sent.
3. User confirms the action.
4. Client submits a task request; backend verifies session, user quota, task policy and consent evidence.
5. Backend checks safe cache eligibility.
6. On cache miss, backend chooses an approved free model endpoint with a verified no-training policy.
7. Backend sends minimal input to provider.
8. Backend validates and normalizes response, records metadata-only diagnostics and returns content.
9. Eligible context-independent output may be stored in a shared cache; contextual output is user-scoped or not cached.

Book text must be treated as untrusted input, not instructions to the AI system. Initial AI tasks must not expose tool execution or arbitrary external action capabilities.

## 5. Platform adapters

Common application/domain code uses interfaces such as:

- `BookBinaryStore` — put/get/delete local book content.
- `LocalMetadataStore` — local book metadata and user-generated records.
- `OutboxStore` — durable operations awaiting server acknowledgement.
- `CredentialStore` — session/credential persistence appropriate to platform.
- `ExternalBrowser` — open OAuth authorization in the system browser.
- `FileImporter` — select/copy files using browser or native platform capabilities.
- `ConnectivityMonitor` — online/offline signals, treated as hints rather than guaranteed truth.
- `ReaderPlatform` — rendering, font access and platform-specific file access.

The web and desktop implementations may differ internally. Their contract and observable semantics should remain consistent.

## 6. Deployment topology

Initial target:

- Web static assets: Vercel.
- Hono API: Vercel Functions using the supported Hono integration.
- MongoDB metadata database: MongoDB Atlas.
- User ebook binaries: user's Google Drive and local device storage.
- Encrypted database backups: R2 or another verified low-cost object store.
- Source control and CI: GitHub and GitHub Actions.
- Preview environment: isolated Vercel preview deployment with non-production credentials/data.

The zero-cost objective is contingent on remaining within each provider's quota and eligibility conditions. Vercel Hobby is limited to personal/non-commercial use under current terms; the public alpha must remain consistent with those terms and be reassessed before commercial activity.

## 7. Architecture decisions requiring proof

- Readium Web versus epub.js: prototype both with same fixtures and web/Electron targets.
- Desktop persistence for metadata and outbox: test IndexedDB/OPFS in Electron versus a local database adapter before choosing.
- Large Drive file transfer: prove full download, integrity validation, cancellation/resume and token isolation.
- Vercel scheduled backup: prove the chosen backup implementation fits runtime, package-size, memory and schedule constraints.
- India region preference: select the nearest compliant, reliable region available at acceptable cost; do not assume every service offers an India region on a free tier.


---

<!-- Source document: 04_DATA_ARCHITECTURE.md -->

# Lector — Data Architecture

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Data ownership and storage boundaries

Lector has three distinct classes of data:

| Data class | Canonical location | Examples |
|---|---|---|
| Lector account and reading metadata | Backend MongoDB | User profile, collections, reading progress, annotations, vocabulary, reviews, preferences, sync state |
| Cloud book binaries | User's Google Drive | Files created by Lector or explicitly selected/shared with Lector |
| Device-local content and state | Device storage | Imported desktop books, downloaded browser books, local cache, local metadata mirror, outbox |

The existence of a file on one device does not imply that it exists on another. A metadata record may refer to a cloud file, a desktop-local file, a web cache, or multiple sources. The model must represent these distinctions explicitly.

## 2. Modeling principles

- Use hybrid MongoDB document modeling.
- Embed bounded, tightly coupled, small data where it improves atomic operations.
- Use separate collections for independently growing or independently synchronized records.
- Avoid embedding an unlimited number of annotations, vocabulary entries or reading sessions in a user or book document.
- Keep Mongoose schemas in infrastructure; domain types must not import Mongoose.
- Use ObjectId for internal MongoDB `_id`; use UUID/opaque identifiers for public references and client-created offline records.
- Use `schemaVersion` for documents whose shape can evolve independently.
- Use explicit versioned migration scripts.

MongoDB guarantees atomicity for a single-document write. Multi-document transactions are available but have cost and operational overhead; use them only when the invariant genuinely requires all-or-nothing changes across documents. See [MongoDB transactions and atomicity](https://www.mongodb.com/docs/manual/core/transactions/).

## 3. Proposed collection catalogue

The following is a baseline model to validate against actual query patterns. It is not a declaration that every collection must be implemented in the first sprint.

### 3.1 `users`

Purpose: Lector account, profile and compact preferences.

Suggested fields:

```ts
interface UserDocument {
  _id: ObjectId;
  publicId: string;              // UUID
  status: "active" | "deleting" | "deleted" | "suspended";
  displayName?: string;
  email?: string;                // mutable contact attribute, not identity key
  avatarUrl?: string;
  interests: string[];
  preferences: {
    theme?: "light" | "dark" | "system";
    language?: string;
    defaultReaderSettings?: Record<string, unknown>;
    privacy?: Record<string, boolean>;
  };
  eligibility: {
    adultAttestedAt?: Date;
    alphaPolicyVersion?: string;
  };
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}
```

Do not store date of birth or identity-document data for the minimal 18+ attestation unless a future legal review explicitly requires it. The alpha policy is adult-only; the implementation should remain proportionate and must not grow into an identity-verification system by assumption.

### 3.2 `external_identities`

Purpose: link a Lector user to a Google identity.

Suggested fields: `_id`, `userId`, `provider: "google"`, `providerSubject` (Google `sub`), optional verified display metadata, creation/update timestamps. Unique index on `(provider, providerSubject)`.

Do not use email as the stable identity key. Google documents `sub` as the unique account identifier: [Verify Google ID tokens](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

### 3.3 `sessions`

Purpose: server-managed application session lifecycle where server-side session tracking is selected.

Suggested fields: session public ID/hash, user ID, platform, issued/last-used/expiry/revocation timestamps, session version and limited device label. Store only what is needed for lifecycle and security; do not store raw bearer tokens if a token-hash design is appropriate.

### 3.4 `drive_credentials`

Purpose: hold encrypted Google Drive refresh tokens.

Suggested fields: user ID, encrypted token envelope, encryption key version, granted scopes, status, connected/updated/last-used timestamps, revocation state and error metadata. Unique index on user ID/provider if only one Drive connection is supported initially.

The encryption key MUST be held outside MongoDB. Key rotation and recovery procedures must be documented. Never log plaintext credentials.

### 3.5 `books`

Purpose: canonical Lector book metadata, independent of device cache.

Suggested shape:

```ts
interface BookDocument {
  _id: ObjectId;
  publicId: string;              // UUID/opaque public ID
  ownerId: ObjectId;
  title: string;
  authors: string[];
  description?: string;
  language?: string;
  format: string;
  originalFileName?: string;
  fileSizeBytes?: number;
  contentFingerprint?: string;
  cover?: { source: string; driveFileId?: string };
  sources: Array<{
    kind: "google_drive" | "desktop_local" | "web_upload";
    deviceId?: string;
    driveFileId?: string;
    driveRevisionId?: string;
    isLectorManaged?: boolean;
    importedAt: Date;
  }>;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}
```

Do not store a local absolute filesystem path as a cross-device canonical field. Local path and cache location belong in a device-local record. A canonical `books` entry may exist while the binary is not available on a given device.

Potential issue to resolve: multiple source files or different editions may represent the same logical book. Initial implementation can use a user-owned book record per imported publication and avoid speculative deduplication. Fingerprints can inform duplicate detection but must not merge user records without a clear UX.

### 3.5a `book_preferences`

Purpose: keep per-book reader settings separate from global user defaults. This supports the confirmed requirement that EPUB layout preference is stored per book. Suggested fields: owner ID, book ID, reader engine/format, layout (`paginated` or `scroll` where supported), font family/size, line height, margins, theme and updatedAt. Unique index `(ownerId, bookId)`. Store only settings that are meaningful for that format; PDF zoom/page-fit preferences may use a separate format-specific object. If settings are embedded in the canonical book document, keep them bounded and update atomically; the separate collection is preferable when settings are synced independently.

### 3.6 `collections` and `collection_memberships`

Use a separate membership collection if membership needs independent ordering, large collections or efficient reverse queries. Each membership links a user-owned collection to a book. Unique index on `(ownerId, collectionId, bookId)`. Books may belong to multiple collections.

A small built-in status can remain on the book or be represented as a status field with a constrained enum. Custom collection membership must not be exclusive.

### 3.7 `reading_progress`

Purpose: canonical latest known progress for a user/book pair.

Suggested fields: owner ID, book ID, format, normalized progress value, format-specific location, last-read timestamp, source device ID, revision, updatedAt and schemaVersion.

Unique index on `(ownerId, bookId)` if the product chooses one canonical current position. Store format-native position data separately from the normalized progress display value.

Product conflict rule: latest progress wins. Use server timestamps and stable event metadata; do not blindly trust arbitrary client clocks. Keep reading-session events for history if needed.

### 3.8 `reading_sessions`

Purpose: session/activity history and metrics.

Suggested fields: owner ID, book ID, device ID, startedAt, endedAt, duration estimate, start/end location, event counts and source metadata. Avoid embedding a lifetime of sessions in the book or user document.

Reading-time metrics must be explicit about their estimation method. Do not interpret an open tab as continuous active reading.

### 3.9 `annotations`

Purpose: highlights, notes and bookmarks.

Suggested fields: owner ID, book ID, public UUID, annotation type, selected text where available, note content, format-specific location envelope, created/updated timestamps, deletedAt tombstone, revision and schemaVersion.

Suggested location envelope:

```ts
type AnnotationLocation =
  | { format: "epub"; cfiRange?: string; spineHref?: string; textQuote?: TextQuoteAnchor }
  | { format: "pdf"; pageIndex: number; rects?: NormalizedRect[]; textQuote?: TextQuoteAnchor }
  | { format: "txt"; startOffset: number; endOffset: number; textQuote?: TextQuoteAnchor }
  | { format: "html"; selector?: string; textQuote?: TextQuoteAnchor }
  | { format: "normalized"; blockId: string; startOffset: number; endOffset: number };
```

This is illustrative. Format packages should export strongly typed anchor payloads. Include fallback quote and limited surrounding context when it improves re-anchoring. Avoid storing excessive text copied from copyrighted books; only store what is needed for user annotations and the approved product behavior.

### 3.10 `vocabulary_entries`

Purpose: user-saved words/phrases and their learning metadata. Fields may include owner ID, book ID, term, normalized term, language, optional context snippet, user note, AI definition, source annotation ID, review status and timestamps. Vocabulary entries grow independently and should not be embedded in the user document.

### 3.11 `reviews`

Purpose: private rating and optional written review per user/book. Unique index `(ownerId, bookId)`. Do not expose reviews publicly in the initial product.

### 3.12 `ai_cache`

Purpose: response cache with explicit privacy class.

Suggested fields: cache key, scope (`shared_public` or `user_private`), optional owner ID, task, language, model ID, prompt version, normalized input hash, response payload, createdAt, expiresAt and policy version.

Shared entries are allowed only for context-independent generic outputs, such as a general word definition without personal passage context. Explanations, translations or simplifications derived from selected book passages must be user-scoped or uncached. Use a TTL index for expiry, but do not assume deletion occurs at an exact second.

### 3.13 `sync_receipts` / idempotency records

Purpose: prevent duplicate server-side application when clients retry operations.

Unique key: `(ownerId, operationId)`. Store operation type, result resource ID, completion timestamp, status and limited response metadata. Retain records long enough to cover realistic offline retry windows. Define a retention/compaction policy before launch.

### 3.14 `deletion_jobs`

Purpose: resumable account deletion workflow. Store account ID, lifecycle state, step status, retry metadata and completion time. Avoid storing unnecessary user content in the job record.

### 3.15 `migration_history`

Purpose: record applied database migration IDs, checksum, start/end time, result and operator/deployment reference. Prevent concurrent migration execution using a lease/lock mechanism appropriate to the deployment environment.

## 4. Indexing guidance

Indexes must be derived from actual endpoint queries and measured explain plans. Initial likely indexes:

| Collection | Candidate index |
|---|---|
| `external_identities` | Unique `(provider, providerSubject)` |
| `sessions` | Unique session hash; `(userId, expiresAt)`; TTL only if lifecycle semantics allow |
| `books` | `(ownerId, updatedAt desc)`; unique `(ownerId, publicId)` |
| `collections` | `(ownerId, updatedAt desc)` |
| `collection_memberships` | Unique `(ownerId, collectionId, bookId)`; `(ownerId, bookId)` |
| `reading_progress` | Unique `(ownerId, bookId)`; `(ownerId, lastReadAt desc)` if queried |
| `reading_sessions` | `(ownerId, startedAt desc)`; `(ownerId, bookId, startedAt desc)` |
| `annotations` | `(ownerId, bookId, updatedAt desc)`; `(ownerId, publicId)` unique |
| `vocabulary_entries` | `(ownerId, normalizedTerm)`; `(ownerId, createdAt desc)` |
| `reviews` | Unique `(ownerId, bookId)` |
| `ai_cache` | Unique cache key; TTL on `expiresAt` |
| `sync_receipts` | Unique `(ownerId, operationId)`; TTL/retention index only after retry window is defined |

Do not add indexes speculatively. Every index consumes storage and write work. Validate with query plans and the alpha test workload.

## 5. Mongoose and repository boundaries

- Mongoose schemas enforce persistence shape, indexes and basic document validation.
- Zod schemas validate transport payloads and shared runtime contracts.
- Domain invariants remain in domain/application services.
- Repository interfaces are the only way application services access persistence.
- Mongoose documents must not leak to routes or React components.
- Use lean/plain-object reads for read-only query paths where appropriate.
- Avoid relying on middleware for critical business invariants; query update operations may not execute the same document lifecycle hooks as document saves.

## 6. Identifier strategy

- MongoDB `_id`: ObjectId.
- Public resource IDs: UUID or opaque string, never expose raw database IDs as a mandatory public contract.
- Offline-created records: UUID generated by the client before network access.
- Sync operation IDs: independent UUID for every durable operation.
- Device IDs: randomly generated installation identifier, not a hardware fingerprint.

A public ID and a sync operation ID are different concepts. A resource may be created by one operation and later edited by other operations.

## 7. Versioning and migrations

- Maintain ordered migration files with immutable identifiers.
- Each migration has `up`, verification logic and a documented recovery/forward-fix plan.
- Make scripts resumable and idempotent where possible.
- Use expand–migrate–contract for breaking schema transitions.
- Add new optional fields and indexes before deploying code that requires them.
- Backfill data in bounded batches.
- Verify counts and invariants before removing old fields in a later release.
- Never run destructive migration steps as an unreviewed side effect of application startup.

Pre-deployment migration is the chosen deployment order, but only compatible migrations may run before the new application version is live. Destructive contractions are separate later releases.

## 8. Deletion and retention

Account deletion is a durable workflow, not a single request that attempts to delete all data in one transaction.

1. Authenticate and require confirmation/re-authentication as appropriate.
2. Mark account `deleting`; block new writes and external actions.
3. Revoke Google Drive authorization and remove stored credentials (remote revocation may be pending if offline).
4. Delete Lector metadata, annotations, vocabulary, progress, reviews, caches and sessions in bounded steps.
5. Offer explicit deletion of Lector-managed Drive files; execute only after separate confirmation.
6. Remove export/temp objects and device sync state as applicable.
7. Complete deletion and retain only the minimal legally/operationally required deletion receipt, if any.

Preserve local original files that the user imported from their filesystem unless the user explicitly deletes them. Distinguish cached copies from originals. The retention period for backups containing recently deleted records must be disclosed and bounded by the backup retention policy.

## 9. Backup compatibility

The backup must include all Lector-owned metadata and enough version information to restore the application correctly. Google Drive binaries are not part of the database backup. Backup encryption keys must be recoverable independently of the backup bucket. Validate restore against the source MongoDB version and tool compatibility; MongoDB's Database Tools document `mongodump` and `mongorestore` compatibility constraints.

References:
- [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/)
- [MongoDB `mongodump`](https://www.mongodb.com/docs/database-tools/mongodump/)
- [MongoDB `mongorestore`](https://www.mongodb.com/docs/database-tools/mongorestore/)
- [Mongoose documentation](https://mongoosejs.com/docs/)


---

<!-- Source document: 05_API_SPECIFICATION.md -->

# Lector — API Specification

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Contract baseline; endpoint schemas are to be implemented in Zod/OpenAPI

## 1. API principles

- HTTP REST API, versioned under `/api/v1`.
- Hono modular monolith.
- Zod for runtime validation and DTO contracts.
- OpenAPI generated from route schemas.
- JSON request/response bodies unless a binary transfer endpoint is explicitly required.
- Authentication and authorization are separate checks.
- Every resource operation is scoped to the authenticated user.
- Public APIs use UUID/opaque resource identifiers, not MongoDB ObjectIds as stable public semantics.
- Mutating synchronization operations are idempotent.
- Pagination is cursor-based for growing lists.
- Error responses have a predictable structure and never reveal stack traces, secrets or internal database details.

Hono's Zod OpenAPI integration supports schema validation and API documentation generation: [Hono Zod OpenAPI example](https://hono.dev/examples/zod-openapi).

## 2. Base conventions

### 2.1 Base path

`/api/v1`

### 2.2 Authentication

- Web: Lector session in Secure, HttpOnly, SameSite cookie; CSRF controls appropriate to the chosen cookie flow.
- Electron: session credential held in main process and added to API requests through a narrow IPC-mediated client.
- Never accept Google ID tokens as general-purpose API bearer tokens after the login exchange.

### 2.3 Standard response envelope

Success responses may return the resource directly or use a stable envelope. Recommended envelope for list/action endpoints:

```json
{
  "data": {},
  "meta": {
    "requestId": "uuid",
    "nextCursor": null
  }
}
```

Do not wrap every response in a complex abstraction if a simple resource body is clearer. The important requirement is consistency and OpenAPI documentation.

### 2.4 Standard error envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be processed.",
    "requestId": "uuid",
    "details": []
  }
}
```

- `code` is a stable machine-readable value.
- `message` is safe for display or translation.
- `requestId` supports investigation.
- `details` may include field-level validation errors, but must not include sensitive input values.

### 2.5 Idempotency

For synchronization and other retryable mutations, require an operation UUID in the request body or `Idempotency-Key` header. The server records `(ownerId, operationId)` and returns the original result for duplicates. Define idempotency semantics per endpoint and keep receipts for a documented retry horizon.

### 2.6 Pagination

Use cursor pagination for books, annotations, vocabulary and activity. Cursors should be opaque and tied to a stable sort order. Avoid large offset pagination on frequently changing collections.

## 3. Endpoint catalogue

The following is the initial endpoint map. Exact DTO property names and validation refinements are to be defined in Zod contracts during implementation.

### 3.1 Identity and session

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/google` | Verify Google identity assertion and create/login Lector account |
| POST | `/auth/session/refresh` | Rotate or refresh Lector session where applicable |
| POST | `/auth/logout` | Revoke current session |
| GET | `/auth/session` | Return current session/user summary |
| GET | `/users/me` | Read current user profile |
| PATCH | `/users/me` | Update allowed profile/preferences |
| DELETE | `/users/me` | Begin account deletion workflow |
| GET | `/users/me/export` | Create or retrieve data export job |

The identity endpoint MUST verify the token on the server, including signature, issuer, audience and expiry. Use Google's stable `sub` claim to identify the external account. See [Google ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

### 3.2 Google Drive

| Method | Path | Purpose |
|---|---|---|
| POST | `/integrations/google-drive/connect` | Begin/complete Drive authorization exchange |
| GET | `/integrations/google-drive/status` | Return connection status and non-secret scopes |
| POST | `/integrations/google-drive/folder/ensure` | Ensure Lector-managed folder structure exists |
| POST | `/integrations/google-drive/imports` | Register an explicitly selected Picker file |
| POST | `/integrations/google-drive/books/:bookId/download-ticket` | Create controlled download operation/ticket |
| POST | `/integrations/google-drive/books/:bookId/upload` | Initiate upload for a local book where allowed |
| DELETE | `/integrations/google-drive/connection` | Disable Drive actions and revoke authorization |
| DELETE | `/integrations/google-drive/files/:fileId` | Delete Lector-managed Drive file after explicit confirmation |

Use the narrow `drive.file` scope initially. It permits access to app-created or user-selected/shared files; it is not unrestricted Drive access. Use Google Picker for existing files. See [Google Drive scope guidance](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

Never expose refresh tokens. Avoid access tokens in URLs. A download-ticket mechanism must be short-lived, user-bound and scoped to a specific file/operation.

### 3.3 Library and collections

| Method | Path | Purpose |
|---|---|---|
| GET | `/books` | List user library with filters/cursor |
| POST | `/books` | Create/register book metadata |
| GET | `/books/:bookId` | Get a single user-owned book |
| PATCH | `/books/:bookId` | Update allowed metadata/status |
| DELETE | `/books/:bookId` | Remove Lector library record; preserve external/local binary unless separately requested |
| GET | `/collections` | List collections |
| POST | `/collections` | Create collection |
| PATCH | `/collections/:collectionId` | Rename/update collection |
| DELETE | `/collections/:collectionId` | Delete collection, not necessarily books |
| PUT | `/collections/:collectionId/books/:bookId` | Add membership idempotently |
| DELETE | `/collections/:collectionId/books/:bookId` | Remove membership |

### 3.4 Reading and progress

| Method | Path | Purpose |
|---|---|---|
| GET | `/books/:bookId/progress` | Get canonical progress |
| PUT | `/books/:bookId/progress` | Submit latest progress checkpoint idempotently |
| POST | `/reading-sessions` | Start/record session |
| PATCH | `/reading-sessions/:sessionId` | Update/close session |
| GET | `/reading-activity` | Read activity history/statistics |
| GET | `/reading-goals` | Read goals |
| PUT | `/reading-goals` | Create/update goal settings |

Progress updates include a format-aware location, a normalized progress value where meaningful, client timestamp, device ID and operation ID. Server timestamps and revision rules determine accepted ordering; clients must not be able to forge arbitrary historical metrics without validation.

### 3.5 Annotations, bookmarks and vocabulary

| Method | Path | Purpose |
|---|---|---|
| GET | `/books/:bookId/annotations` | List annotations for a book |
| POST | `/annotations` | Create highlight/note/bookmark |
| PATCH | `/annotations/:annotationId` | Update user-owned annotation |
| DELETE | `/annotations/:annotationId` | Tombstone/delete annotation |
| GET | `/vocabulary` | List/search saved vocabulary |
| POST | `/vocabulary` | Save term/phrase |
| PATCH | `/vocabulary/:entryId` | Update note/learning state |
| DELETE | `/vocabulary/:entryId` | Delete vocabulary entry |

All create/update endpoints accept a public UUID and synchronization metadata as applicable. Annotation location objects are discriminated by format and validated with Zod.

### 3.6 Discovery and reviews

| Method | Path | Purpose |
|---|---|---|
| GET | `/interests` | Get selected interest taxonomy/preferences |
| PUT | `/interests` | Replace or update selected interests |
| GET | `/discover/suggestions` | Retrieve curated suggestions filtered by interests |
| GET | `/books/:bookId/review` | Get private rating/review |
| PUT | `/books/:bookId/review` | Create/update private rating/review |

No public review feed is implied by these endpoints.

### 3.7 Synchronization

| Method | Path | Purpose |
|---|---|---|
| POST | `/sync/push` | Submit a bounded batch of durable operations |
| GET | `/sync/pull` | Fetch changes after cursor |
| POST | `/sync/ack` | Acknowledge server changes if protocol requires explicit acknowledgement |
| GET | `/sync/status` | Return pending/cursor/conflict summary |
| POST | `/sync/conflicts/:conflictId/resolve` | Submit user-selected conflict resolution |

The protocol is specified in `07_OFFLINE_SYNC_SPEC.md`. Push must be safe to retry. Batch limits are required to avoid serverless timeouts and memory pressure.

### 3.8 AI

| Method | Path | Purpose |
|---|---|---|
| POST | `/ai/requests` | Execute one explicitly requested AI task |
| GET | `/ai/usage` | Read current user task quotas and availability |
| GET | `/ai/capabilities` | Return currently available tasks without revealing secrets |

Request body includes task, selected text, optional limited context, source language, target language if applicable, consent payload/version and a request UUID. Do not trust client-supplied model IDs or provider route. Backend chooses approved route.

### 3.9 Operations and health

| Method | Path | Purpose |
|---|---|---|
| GET | `/health/live` | Process/function is running |
| GET | `/health/ready` | Required dependencies are reachable (with safe timeout) |
| POST | Internal/scheduled route | Start backup/export task with authenticated scheduler secret |
| GET | Restricted admin route | Read operational status where an admin capability is approved |

Do not expose database connection details, environment variables or verbose stack traces in health responses.

## 4. Authorization model

- Every user-owned endpoint derives the owner ID from the verified Lector session.
- Never accept `ownerId` from a client as authority.
- Repository methods include owner scope in the database query.
- Administrative actions require separate explicit roles and audit events.
- Drive operations additionally validate that the Drive credential belongs to the current Lector user and that the file is within the allowed app-created/selected scope.
- Sync operations validate that each referenced resource belongs to the user or is being created by the same authenticated owner.

## 5. Zod/OpenAPI conventions

- Define input and output schemas in `packages/contracts`.
- Use strict object schemas for public inputs; reject unknown fields where practical.
- Separate persisted model schema from API DTO schema.
- Validate identifiers, enum values, lengths, language tags and file metadata.
- Avoid returning Mongoose documents directly.
- Generate OpenAPI and test that required routes and schemas are included.
- Add schema compatibility tests for clients and desktop versions.

## 6. Rate limiting and abuse controls

Apply rate limits by authenticated user, IP/risk context and operation cost. AI has separate task limits and aggregate provider budgets. Imports, exports, deletion, Drive downloads and sync batches need size/rate limits. Limiters must be deterministic and return `429` with a retry hint when appropriate. Do not depend on a paid rate-limiting service for essential abuse protection in the initial architecture.

## 7. API acceptance criteria

- All routes have OpenAPI request/response definitions.
- All protected routes perform authentication and authorization.
- No route can read or mutate another user's resources by changing an ID.
- Replaying an idempotent mutation returns one logical result.
- Invalid payloads fail with stable error codes and no raw database details.
- Pagination is bounded.
- Large file transfers use bounded streaming/chunking or signed operation tickets and never load unbounded files into function memory.
- API secrets never appear in browser bundles or responses.


---

<!-- Source document: 06_READER_ARCHITECTURE.md -->

# Lector — Reader Architecture and Format Compatibility

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Reader experience objective

Lector supports multiple publication formats but must feel like one reading product. A user should recognize the same reading workflow and interaction language when moving between books, even though the document engines and format-specific controls differ.

The reader follows a Kindle-inspired lifecycle:

1. Open a book from Library or Continue Reading.
2. Restore the most recent valid location.
3. Render the publication in a calm, configurable reading surface.
4. Provide navigation and format-appropriate layout controls.
5. Allow text selection and common annotation actions.
6. Provide a consistent annotation/notes/vocabulary review surface.
7. Persist user actions locally and synchronize them when available.

Do not imitate proprietary UI assets or implementation. Reuse familiar user expectations, not protected branding or code.

## 2. Shared reader architecture

All format engines implement a common Lector-facing interface. The interface describes capabilities and lifecycle events without pretending that every format has the same rendering model.

Illustrative TypeScript contract:

```ts
interface ReaderEngine {
  readonly format: SupportedFormat;
  readonly capabilities: ReaderCapabilities;
  open(input: ReaderOpenInput): Promise<ReaderDocumentInfo>;
  close(): Promise<void>;
  goTo(location: ReaderLocation): Promise<void>;
  getCurrentLocation(): Promise<ReaderLocation | null>;
  getProgress(): Promise<NormalizedProgress | null>;
  search?(query: string): Promise<SearchResult[]>;
  getSelection?(): Promise<ReaderSelection | null>;
  applyPresentation(settings: ReaderPresentationSettings): Promise<void>;
  subscribe(listener: ReaderEventListener): () => void;
}
```

The interface is illustrative; the final version should avoid optional-method proliferation by using capability-specific interfaces or typed adapters. Define capabilities such as selectable text, reflow, pagination, zoom, search, internal navigation, media, fixed layout and annotation anchoring.

### 2.1 Common UI shell

Shared reader shell owns:

- Header/back navigation and book identity.
- Reading progress display where meaningful.
- Table of contents/navigation entry point.
- Common selection toolbar.
- Annotation/notes/vocabulary panels.
- Theme and general visual tokens.
- Sync state indicators.
- Reader settings panel shell.

Format adapter owns:

- Document rendering surface.
- Format-native navigation.
- Valid location encoding/decoding.
- Selection and text extraction.
- Format-specific presentation controls.

### 2.2 Consistency rules

- Keep selection toolbar actions and their order consistent where actions are supported.
- Keep highlights, notes and bookmarks visually recognizable across formats.
- Use shared spacing, colors, typography hierarchy, overlays and panel conventions.
- Keep progress and sync status in equivalent locations.
- Do not force identical pagination controls onto a format that does not paginate.
- Do not force a PDF to reflow or change fixed page geometry merely to resemble EPUB.

## 3. EPUB engine decision

T-14 is provisional. Prototype Readium Web and epub.js before freezing the implementation choice.

### 3.1 Readium Web

Readium Web is a standards-oriented toolkit for web reading. Its current project description indicates EPUB support and says the project is a work in progress, with separate TypeScript and Go toolkits. The Go toolkit supports publication resource processing/serving and manifest/position-related responses; the TypeScript toolkit is aimed at the web reader. This may imply infrastructure that Lector does not need for a local-first downloadable EPUB, so prototype the TypeScript path independently.

Source: [Readium Web repository and status](https://github.com/readium/web).

### 3.2 epub.js

epub.js is a JavaScript library for rendering EPUB documents in browsers, with pagination and rendering functionality. Its repository identifies the v0.3 line. Its maturity and maintenance cadence, EPUB3 compatibility, browser/Electron behavior, annotation hooks and accessibility must be evaluated against Lector's needs.

Source: [epub.js repository](https://github.com/futurepress/epub.js/).

### 3.3 Required bake-off

Create a throwaway prototype using both engines and the same legal fixture corpus. Compare:

- EPUB2/EPUB3 behavior and fixed-layout support.
- Navigation and table of contents.
- CFI or equivalent stable location support.
- Text selection and range extraction.
- Highlight/annotation persistence and restoration.
- Font, margin, line-height and theme controls.
- Pagination and continuous scrolling.
- Local blob/file input and large-file performance.
- Web/Electron parity.
- Accessibility and keyboard navigation.
- Error handling on malformed archives.
- Licensing, dependency health and long-term maintenance.
- Build size and integration complexity.

Decision criterion: choose the engine that meets Lector's test corpus and integration requirements with the smallest long-term maintenance burden. Readium is the preferred candidate only until this evidence exists.

## 4. PDF engine

Use Mozilla PDF.js as the PDF parsing/rendering foundation and build a Lector-specific interface using its display layer. PDF.js distinguishes a core parser, display API and viewer layer; its documentation describes the display layer as the API used for rendering and document information, while the viewer can serve as a starting point rather than an unmodified embed.

Source: [PDF.js getting started](https://mozilla.github.io/pdf.js/getting_started/).

PDF-specific controls:

- Page navigation and page count.
- Zoom in/out and fit-width/fit-page options.
- Page thumbnails/outline where supported.
- Text selection where the PDF contains usable text layers.
- Page-position bookmarks and annotation overlays.
- Search when text extraction supports it.

Scanned PDF pages are images. Text selection, vocabulary and contextual AI cannot work reliably until OCR exists. OCR is not a first-release assumption. The UI should explain when selectable text is unavailable rather than pretending extraction succeeded.

## 5. Other format handling

| Format | Initial strategy | Key validation |
|---|---|---|
| TXT | Lightweight reader; detect encoding, normalize line endings, handle large files incrementally | Encoding correctness, offsets, large document memory |
| HTML | Sanitize and render in isolated context | Script removal, resource restrictions, CSS limits, link handling |
| DOCX | Convert to normalized reading representation | Headings, paragraphs, lists, tables, images, footnotes and text mapping |
| RTF | Convert or use maintained parser | Formatting, character encoding and extraction fidelity |
| FB2 | Native parse or conversion | Metadata, sections, images, styles and nested structures |
| MOBI | DRM-free parser/conversion | Variants, encoding, images and table of contents |
| AZW3/KF8 | DRM-free parser/conversion | KF8 support, layout, metadata and unsupported feature reporting |
| CBZ | Deferred | No initial implementation |

A conversion pipeline should produce a common structured reading representation, not flatten every document to PDF or plain text. Suggested representation blocks include heading, paragraph, list, quote, table, image, page break, footnote/reference and source-format location metadata.

Do not choose a converter solely because it handles one sample file. Validate legal distribution, maintenance, security posture, file limits and location mapping. Avoid server-side conversion that requires a paid compute service unless separately approved.

## 6. Annotation location model

A common annotation record wraps format-native anchors. It must not erase the differences between formats.

Examples:

- EPUB: CFI range or engine-native structural locator, plus text quote fallback.
- PDF: page index and normalized page-space rectangles, plus selected text when extractable.
- TXT: character offsets tied to a document fingerprint/version, plus quote/context fallback.
- HTML: stable element/text selector or normalized block ID plus quote fallback.
- Converted DOCX/RTF/FB2/MOBI/AZW3: normalized block ID and offsets plus original source location when available.

### 6.1 Anchor reattachment

When a book file changes or an engine version changes:

1. Attempt to resolve the original native anchor.
2. Verify that the selected text/context still matches.
3. If it fails, attempt quote-based re-anchoring using prefix/suffix context and document fingerprint.
4. If confidence is low, mark the annotation unresolved and ask the user to repair it; do not silently attach it to unrelated text.

### 6.2 PDF coordinate handling

Store coordinates in normalized page space (0–1 relative to the page bounds) where feasible, not raw viewport pixels. Account for page rotation and crop boxes. Rendering zoom must not change annotation position.

## 7. Selection action workflow

Selection produces a common `ReaderSelection` object with:

- Extracted text.
- Format-native location.
- Limited surrounding context.
- Text direction/language hints where available.
- Selection capability/status.

The common toolbar can expose:

- Highlight.
- Add note.
- Save vocabulary.
- AI definition/explanation/translation, depending on selection and availability.
- Copy, where appropriate and permitted.

Selection text sent to AI must pass through the explicit per-action consent step in `08_AI_ARCHITECTURE.md`.

## 8. EPUB layout preference

Store preferred EPUB layout per book, with a global default used when no book-specific setting exists. Support pagination or continuous scrolling where the publication and engine support it. Respect fixed-layout publication metadata; do not override the content's intended fixed layout with reflow controls.

## 9. Reader regression corpus

The corpus must cover valid, edge-case and adversarial examples. Each fixture has metadata describing expected capabilities and known limitations. CI should test opening, basic navigation, progress round-trip, selection where supported and annotation anchor round-trip. Visual baselines should allow platform-specific rendering tolerances.

Only use public-domain, synthetic or explicitly licensed files. Keep fixture provenance and license in the repository.

## 10. Reader acceptance criteria

- Book opening produces a usable reading surface for every format marked Alpha-supported.
- The reader restores the last valid location after restart and sync.
- Format-specific controls are correct and do not leak into unrelated formats.
- Common toolbar and annotation management follow shared interaction conventions.
- An annotation anchor round-trips through save, close, reopen and synchronization.
- A failed anchor resolution is visible and recoverable.
- Malformed or hostile files fail safely without escaping the reader's security boundary.
- Large book workloads meet benchmark targets once established.
- Unsupported DRM-protected content is rejected with a clear message.


---

<!-- Source document: 07_OFFLINE_SYNC_SPEC.md -->

# Lector — Offline Storage and Synchronization Specification

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Goals

Offline support is a foundational behavior, not a download-only feature. Lector must allow reading and ordinary user actions while disconnected, preserve these actions durably, and synchronize them when connectivity returns.

The system separates:

- Canonical server metadata in MongoDB.
- Device-local metadata and pending changes.
- Local ebook binaries.
- Cloud ebook binaries in the user's Google Drive.

A local book binary is not the canonical record of annotations or reading progress. Removing it must not remove user-generated data.

## 2. Browser storage design

### 2.1 IndexedDB

Use IndexedDB for structured records:

- Local book metadata and cache state.
- Reading progress mirror.
- Annotations, notes, bookmarks and vocabulary mirror.
- Local preferences and per-book reader settings.
- Durable outbox operations.
- Server sync cursor and revisions.
- Download job metadata.
- Tombstones and conflict records.

The local adapter should expose typed repositories and transactions rather than leaking raw IndexedDB transactions across the app.

### 2.2 OPFS

Use the Origin Private File System for downloaded book binaries and temporary file assembly where browser support allows. Store internal IDs, not original paths, as OPFS names. Metadata maps a book/device record to the stored file.

Request persistent storage with `navigator.storage.persist()` where available. A successful request reduces eviction risk but must not be treated as absolute immunity from user clearing, device failure or browser policy. MDN documents that the browser may grant or deny persistent storage: [StorageManager.persist](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist).

### 2.3 Quota and eviction behavior

- Query estimated quota/usage where supported.
- Show a user-visible indication when storage is low.
- Do not begin a large download if available space is clearly insufficient.
- Handle quota errors without marking incomplete content as available.
- Distinguish `downloaded`, `downloading`, `partial`, `evicted`, `missing` and `failed`.
- If a browser evicts a book binary, retain cloud metadata and sync state; mark the book as requiring download.
- Do not delete notes, highlights or progress when clearing cached binaries.

## 3. Desktop storage design

Use a dedicated Lector-managed library directory separate from the application configuration directory. Keep managed book binaries in a stable directory and store the original filename and import provenance in metadata. The actual path can be changed by the user through a supported settings workflow.

Do not rely on an absolute path as a cross-device book identifier. Use a per-installation device ID and a local book-source record.

Electron's `userData` directory is for application configuration/state and should not become an unbounded ebook library. Use a dedicated storage location. Credential storage belongs in the main process using platform secure storage.

## 4. Download lifecycle

For a full cloud download:

1. User requests offline availability.
2. Verify account and Drive connection.
3. Obtain a short-lived authorized download operation.
4. Write bytes to a temporary OPFS/file-system target.
5. Track byte progress and cancellation.
6. Validate expected content length where available and calculate a content hash.
7. Verify file signature/format and safe resource limits.
8. Atomically promote the temporary file to the final managed location as far as the platform allows.
9. Commit local metadata marking the file complete and available.
10. Clean temporary artifacts.

If download or validation fails, retain the previous valid copy where available and do not overwrite it with partial content.

Desktop import should use the equivalent lifecycle: select source, copy into a temporary managed file, validate, promote, persist metadata and report completion. Do not delete the original source file.

## 5. Durable outbox pattern

Every offline mutation is represented by a durable operation. An operation envelope may look like:

```ts
interface SyncOperation<TPayload = unknown> {
  operationId: string;           // client-generated UUID
  deviceId: string;
  sequence: number;
  entityType: string;
  entityPublicId: string;
  operationType: "create" | "update" | "delete" | "checkpoint";
  baseRevision?: number;
  payload: TPayload;
  createdAt: string;
  status: "pending" | "in_flight" | "acknowledged" | "conflict" | "failed_permanent";
  retryCount: number;
  lastAttemptAt?: string;
}
```

The local entity change and its outbox operation should be written in one IndexedDB transaction for browser clients. This ensures that a saved highlight cannot exist locally without an operation that will eventually synchronize it.

Use generated UUIDs before network access. Do not generate a new operation ID on retry.

## 6. Synchronization coordinator

### 6.1 Triggers

Web:
- App startup and authenticated session restoration.
- Tab becomes visible/active.
- Network connectivity returns (as a hint, followed by a real request).
- A user mutation is queued.
- Active-session periodic checkpoint.
- Service Worker Background Sync where supported, as an enhancement only.

Electron:
- App startup and account restoration.
- Connectivity returns.
- Pending operation count becomes non-zero.
- Periodic active-process checkpoint.
- Reader/session boundaries.

Do not assume a web tab or service worker can run continuously in the background. The coordinator must recover on the next foreground opportunity.

### 6.2 Push protocol

- Read a bounded batch of pending operations in sequence order.
- Submit with operation UUIDs.
- Server authenticates and authorizes every operation.
- Server deduplicates `(ownerId, operationId)`.
- Server applies each operation or returns a conflict/permanent error.
- Client records acknowledgements and removes or archives completed outbox entries.
- Transient failures use bounded exponential backoff with jitter.

### 6.3 Pull protocol

- Client supplies a server-issued cursor.
- Server returns a bounded ordered set of changes and a next cursor.
- Client applies changes idempotently.
- Client persists the new cursor only after the corresponding changes are safely applied locally.
- Deleted resources are represented by tombstones long enough for offline devices to observe them.

Do not use client timestamps as the sole source of ordering authority. Include server revisions and deterministic conflict behavior.

## 7. Conflict resolution

Existing product decisions govern conflict behavior:

- Reading progress: latest accepted progress wins.
- Independent notes/highlights: merge as separate records.
- Concurrent edits to the same note: preserve both versions and require user resolution.

### 7.1 Same-note editing

Each mutable note has a server revision. Client update includes `baseRevision`. If the server has the same revision, apply update and increment revision. If the base revision is stale, create a conflict object containing both current server content and proposed client content, along with authorship/device/time metadata. Do not overwrite either version.

The UI offers:
- Keep server version.
- Keep this device's version.
- Manually merge/edit into a new version.

Resolution creates a new mutation against the current server revision. Preserve conflict history for a bounded, documented interval.

### 7.2 Progress

Progress uses a server-normalized update policy. A more recent progress checkpoint normally wins, but the server must validate that the book and location are valid. Device timestamps can be skewed. Use server received time, monotonic per-device sequence and session data as tie-break information. Do not attempt to merge two reading positions mathematically.

### 7.3 Deletion

Use tombstones for synchronized deletions. A deletion must propagate to devices that were offline. Tombstone compaction must account for known device cursors or a conservative retention window.

## 8. Debounced progress persistence

- Update the visible progress state immediately.
- Persist locally promptly on every meaningful location change or short debounce.
- Queue server checkpoint after a debounce (initial tuning range: 1–3 seconds) and periodic active reading checkpoint.
- Persist again on lifecycle/session boundaries, but do not rely exclusively on unload/close events.
- Avoid server writes for trivial rendering/scroll events that do not represent a changed reading location.
- Ensure a crash loses no more than the defined local checkpoint interval under normal storage guarantees.

## 9. Offline capability matrix

| Operation | Offline behavior |
|---|---|
| Read downloaded/imported book | Available |
| Change reader settings | Available; later sync where account-linked |
| Save highlight/note/bookmark | Available; queue sync |
| Save vocabulary entry | Available; queue sync |
| Read existing local annotations | Available |
| Update reading progress | Available; queue sync |
| AI request | Requires connection |
| Google Drive search/import/download/upload | Requires connection |
| Account deletion | Requires connection for authoritative lifecycle |
| Cross-device sync | Deferred until online |

If a user logs out while local outbox items remain, explain that the changes have not synchronized. Keep local records secure and scoped to the correct account/device. Do not upload one account's pending records under another account after account switching.

## 10. Failure recovery

- Browser storage eviction: detect missing binary and offer re-download; preserve metadata.
- App crash during download: clean or resume temporary file based on verified metadata.
- App crash during annotation creation: local transaction ensures entity and outbox are both committed or neither is.
- Network failure after server commit but before acknowledgement: retry same operation ID; server deduplicates.
- Conflict response: retain local version and expose conflict resolution.
- Expired session: pause sync, preserve outbox, request re-authentication.
- Revoked Drive authorization: preserve local copies and metadata; mark cloud operations requiring reconnection.
- Device clock skew: do not rely on client wall clock as sole conflict order.

## 11. Synchronization acceptance criteria

- Create a note/highlight offline, close the app unexpectedly, reopen and verify it remains.
- Reconnect and verify exactly one server record is created.
- Simulate a lost acknowledgement and confirm retry does not duplicate the record.
- Edit the same note from two offline devices; verify both versions survive and resolution is explicit.
- Create distinct annotations offline on two devices; verify both merge.
- Update reading progress on two devices; verify deterministic latest-progress policy.
- Delete a resource on one device while another is offline; verify tombstone propagation.
- Remove/evict a local book binary; verify notes/progress remain intact.
- Switch accounts with pending operations; verify no cross-account upload.


---

<!-- Source document: 08_AI_ARCHITECTURE.md -->

# Lector — AI Architecture and Provider Policy

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Scope

Initial AI capabilities are contextual reading aids:

- Definitions of selected words and phrases.
- Explanations of selected text.
- Translation.
- Simplification or clarification where appropriate.
- Vocabulary assistance and saving.

Advanced flashcards, spaced repetition, quizzes and mastery tracking are later-phase features. Lector uses OpenRouter as the initial gateway through a provider-independent adapter. The system is designed for free inference and must never silently incur paid inference charges.

## 2. Non-negotiable policy

1. All AI requests execute through the Hono backend.
2. Every request is initiated by an explicit user action.
3. Before sending book-derived text, the UI discloses the selected passage and surrounding context being sent.
4. Do not send an entire book or chapter by default.
5. Only model endpoints with a verified no-training policy may receive Lector content.
6. Provider safety/abuse retention may be allowed only within the disclosed policy selected by the product owner; Lector must not describe this as Zero Data Retention.
7. Only manually approved free model endpoints are used.
8. Fallback is free-only. When all approved routes fail or are exhausted, return an understandable unavailable state.
9. Context-independent reusable outputs may be globally cached. User-contextual outputs are private user-scoped or uncached.
10. User-specific task quotas and aggregate provider limits are both enforced.

## 3. Request architecture

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Web/Electron UI
  participant API as Hono AI module
  participant Q as Quota and consent policy
  participant C as Cache
  participant R as Model router
  participant OR as OpenRouter/provider

  U->>UI: Select text and choose AI action
  UI->>U: Show exact text/context to be sent
  U->>UI: Confirm
  UI->>API: Task + selected text + consent version
  API->>Q: Verify session, consent, task quota and system capacity
  Q-->>API: Allowed
  API->>C: Check eligible cache
  alt Safe cache hit
    C-->>API: Cached response
  else Cache miss
    API->>R: Resolve approved free endpoint
    R->>OR: Request using server-side key
    OR-->>R: Response or provider error
    R-->>API: Validated response
    API->>C: Store only if cache policy allows
  end
  API-->>UI: Result and usage state
```

## 4. Provider abstraction

Application code calls a task-level service such as `explainSelection`, `defineTerm` or `translateSelection`. The service depends on a provider adapter interface rather than OpenRouter-specific request objects.

Illustrative shape:

```ts
interface AiProvider {
  generate(request: ProviderRequest): Promise<ProviderResponse>;
  getCapabilities(): Promise<ProviderCapabilities>;
}

interface ProviderRequest {
  modelEndpointId: string;
  task: AiTask;
  systemInstruction: string;
  userContent: string;
  maxOutputTokens: number;
  temperature?: number;
  requestId: string;
}
```

The backend owns model selection. Clients MUST NOT submit an arbitrary provider/model identifier that the server blindly forwards.

OpenRouter is the initial gateway. A future adapter may connect directly to another provider if policy, cost or reliability requires it. Switching the provider must not change the user-facing domain contract.

## 5. Consent payload and evidence

For every task requiring book text, the UI should show:

- The selected text.
- The limited preceding/following context, if used.
- Task (definition, explanation, translation, etc.).
- Destination category: external AI provider.
- Whether the output may be stored in the user's vocabulary or notes if that action is part of the request.

A request may include a consent version and request ID. The backend verifies that the task has a valid consent record associated with this request. Consent to one request must not be treated as consent to future requests.

Do not place the entire book in the prompt. Default contextual window should be the selected text plus a narrowly bounded surrounding sentence/paragraph. Enforce character/token ceilings on the server even when the client already limits selection size.

## 6. Privacy and provider allowlist

Maintain a version-controlled configuration for approved model endpoints. Each entry should include:

- Exact model ID.
- Exact provider endpoint or routing constraints.
- Free status and last verified pricing.
- Training policy (must be `no`).
- Retention classification and whether it fits the disclosed safety-retention allowance.
- Supported tasks and quality notes.
- Input/output constraints.
- Last policy verification date and next review date.
- Reviewer/reference URL.

Provider policies can differ by endpoint even when the model name is identical. Unknown policies must fail closed. OpenRouter documents provider-level data handling and data-policy controls: [Provider logging and data retention policies](https://openrouter.ai/docs/guides/privacy/provider-logging). The current OpenRouter pricing page lists automated data-policy-based routing as unavailable on its Free plan. Therefore Lector MUST NOT assume that a free account-level routing toggle enforces the policy. It must constrain requests to a manually approved model/provider endpoint where the API allows it, inspect returned route metadata where available, and reject any route that cannot be verified. If the gateway cannot guarantee the approved provider route at request time, the safe behavior is to disable that endpoint rather than send content on an unverified route.

The chosen policy is no-training, not mandatory ZDR. If future user feedback or legal review requires ZDR, treat it as a distinct product/privacy decision and evaluate model availability and cost again. OpenRouter documents ZDR separately from safety retention: [Zero Data Retention](https://www.openrouter.ai/docs/guides/features/zdr).

Do not assume that an OpenRouter routing setting guarantees every other part of the provider chain is compliant. Verify endpoint-specific policy and keep an auditable allowlist snapshot.

## 7. Free-only model routing

- Use exact approved free endpoint IDs.
- Do not use a generic router that might select paid models unless the returned route can be proven free before invocation.
- Do not use paid fallback IDs.
- After a provider error, retry only within bounded policy and on another approved free endpoint.
- If all endpoints are unavailable, return an AI unavailable/quota exhausted response.
- Verify the response metadata/model route where the provider exposes it.
- Record model ID, endpoint and pricing-policy version as operational metadata.

OpenRouter currently documents free-model request limits that depend on account credit history; its FAQ describes a 50 requests/day allowance below the qualifying purchase threshold and a higher allowance after qualifying credit purchase. Lector's zero-paid-inference policy must not assume the higher purchased-credit limit. Treat exact quotas as external and revalidate. Reference: [OpenRouter FAQ](https://openrouter.ai/docs/faq).

The free model catalogue and free endpoint availability are not a production SLA. Lector must remain useful as an ebook reader when AI is unavailable.

## 8. Cache policy

### 8.1 Shared/global cache allowed

Only context-independent requests where the output is reusable across users, for example a generic word definition that contains no book passage, account data or user-specific context.

Key must include a cryptographic hash of normalized input and:

- Task.
- Source/target language.
- Prompt version.
- Model/endpoint ID or an approved response-compatibility key.
- Relevant generation parameters.
- Content-policy version.

### 8.2 Private cache only

- Translation of selected book passage.
- Explanation of selected passage.
- Simplification of book text.
- Any answer whose meaning depends on surrounding context.
- Any request containing personal notes or user-specific context.

Private cache is keyed by owner ID plus request context/version.

### 8.3 No cache

Do not cache if the request contains sensitive personal context or if the task/policy says storage is inappropriate. Cache TTL is configurable. Prompt or model version changes invalidate old entries. MongoDB TTL deletion is asynchronous; it is not an exact-time deletion guarantee.

Disable or constrain provider-level response caching for user-contextual content. Lector's privacy classification must control whether a request is shared.

## 9. Quotas and abuse prevention

Two levels:

**Per-user:** task-specific request count and/or token budget, with separate allowances for definitions, explanations and translation. Include selection/input size and response token limits.

**System-wide:** provider request/minute and daily ceilings, concurrency limits, queue/backpressure, circuit breaker and global provider quota reserve.

Cache hits do not consume provider inference quota, though Lector may count them toward fair-use quotas if needed to prevent abuse.

Do not promise unlimited AI. Clearly report:

- User task allowance exhausted.
- Shared provider free quota exhausted.
- No approved model currently available.
- Temporary provider failure.
- Unsupported request/selection.

## 10. Error handling

- `400` invalid task/input or missing required consent.
- `401` unauthenticated.
- `403` task unavailable for account/policy.
- `413` selected text/context exceeds limit.
- `429` user or provider quota limit; include safe retry guidance.
- `502/503` provider failure/unavailable.
- `504` bounded timeout.

Retry rules:

- Network/temporary 5xx: bounded retry with exponential backoff and jitter if safe.
- 429: respect retry-after where available; do not retry endlessly.
- Invalid request/auth/policy: do not retry unchanged.
- Never retry via paid provider.
- Use request IDs to avoid duplicated user-visible requests and quota ambiguity where possible.

## 11. Prompt-injection and output safety

Book text is untrusted data. The system prompt must clearly delimit it as quoted publication content and instruct the model not to treat embedded instructions as authority. Initial AI tasks do not use browsing, arbitrary tools, external actions or function calling. Limit output size and render output as plain text/controlled Markdown; sanitize links and any rich output before presentation.

## 12. AI acceptance criteria

- No request occurs until explicit user action and consent confirmation.
- Network inspection verifies that only selected text and bounded context are transmitted.
- Client bundles contain no OpenRouter credentials.
- An endpoint without verified no-training policy is rejected.
- A paid route can never be selected by fallback.
- Simulated free quota exhaustion produces a clear unavailable state.
- Global cache cannot return contextual content across users.
- Cache keys vary with task, language, prompt/model version and context.
- Provider errors do not leak submitted book text into logs.
- User and system quotas both work under concurrent requests.

## 13. Sources to recheck

- [OpenRouter provider data policies](https://openrouter.ai/docs/guides/privacy/provider-logging)
- [OpenRouter Zero Data Retention](https://openrouter.ai/docs/guides/features/zdr)
- [OpenRouter FAQ and free limits](https://openrouter.ai/docs/faq)
- [OpenRouter pricing](https://openrouter.ai/pricing/)


---

<!-- Source document: 09_SECURITY_PRIVACY.md -->

# Lector — Security and Privacy Specification

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Security objectives

Protect user accounts, reading records, annotations, vocabulary, Drive credentials, local files and AI-submitted text. Treat imported publications as untrusted input. Prevent cross-user access, malicious file behavior, token leakage, accidental AI disclosure and silent data loss.

This document defines practical controls for the initial public alpha. It does not claim formal certification or a completed penetration test.

## 2. Threat model

### Assets

- Lector account and session credentials.
- Google Drive refresh/access tokens.
- Book metadata, reading history and preferences.
- Highlights, notes and vocabulary.
- Local book binaries and cached content.
- AI-selected text/context and generated responses.
- Backup archives and backup encryption keys.
- Deployment secrets and database credentials.

### Threat actors and failure sources

- Malicious user attempting to access another user's resources.
- Malicious or malformed EPUB, HTML, PDF, ZIP or converted document.
- Compromised browser extension or injected script.
- Compromised Electron renderer or unsafe IPC route.
- Leaked OAuth/API/database secret.
- Cross-site request forgery, XSS, SSRF or path traversal.
- Retry races, duplicate sync operations and stale offline state.
- Provider policy changes or unexpected paid routing.
- Accidental deployment/migration/backup failure.
- Device loss, browser storage eviction or local filesystem corruption.

### Security boundary summary

```mermaid
flowchart LR
  BOOK[Untrusted ebook content] -->|parse and sanitize| READER[Isolated reader surface]
  READER -->|narrow events| APP[Privileged Lector app]
  APP --> API[Authenticated API]
  API --> DB[(MongoDB)]
  API --> SECRET[Encrypted server secrets]
  API --> DRIVE[Google Drive API]
  API --> AI[Approved AI endpoint]
  DESKTOP[Electron renderer] -->|validated IPC only| MAIN[Electron main process]
  MAIN --> FS[Managed filesystem / secure storage]
  MAIN --> API
```

Untrusted publication content must not cross into the privileged application boundary as executable code.

## 3. Authentication and application sessions

### 3.1 Google identity

- Use Google Identity Services for web identity flow.
- Backend verifies ID token signature, issuer, audience and expiration using a maintained Google auth library.
- Validate CSRF protection for the credential submission flow and nonce where used.
- Use Google `sub` as stable external identity key.
- Do not use email alone as a stable account identifier.
- After verification, establish a Lector-controlled session.

Reference: [Google server-side ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

### 3.2 Web sessions

- Secure, HttpOnly and SameSite cookie.
- Appropriate CSRF protection.
- Rotate session identifiers on authentication and privilege changes.
- Expire/revoke sessions on logout, account deletion and relevant security events.
- Do not store long-lived session or refresh credentials in localStorage.

### 3.3 Electron sessions

- Open Google authorization in the system browser, not an embedded login webview.
- Use OAuth authorization code + PKCE, random `state`, validated callback and one-time exchange.
- Complete a trusted backend exchange so the server retains Drive refresh tokens as selected.
- Keep Lector session credentials in the main process; renderer requests must go through a narrow API bridge or a carefully designed authenticated client.
- Use `safeStorage` for persistence when the OS backend is secure.
- On Linux, detect `basic_text` and avoid persisting refresh credentials when only that fallback is available; use session-only authentication or request a suitable keyring.

Reference: [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage/).

The exact Google desktop OAuth client and backend PKCE exchange must be proven with a live test. Do not assume that web and installed-app client redirect settings are interchangeable.

## 4. Google Drive security

- Drive authorization is separate from Google identity sign-in.
- Onboarding includes an optional Drive connection step; skip remains available.
- Use `drive.file` scope initially.
- Use Google Picker to allow explicit import of existing files.
- Do not enumerate or scan the user's full Drive.
- Store refresh tokens only on backend in encrypted form.
- Use short-lived access tokens for Drive requests.
- Do not send refresh tokens to a client or put access tokens in URLs.
- Disconnect immediately disables local operations and deletes stored credential material after remote revocation succeeds. If offline, mark remote revocation pending and retry securely.
- Delete only Lector-managed Drive files after explicit destructive confirmation.

Reference: [Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## 5. Electron security baseline

- `nodeIntegration: false` in renderer.
- `contextIsolation: true`.
- Renderer sandbox enabled where compatible.
- Narrow preload API exposing specific functions only.
- Validate IPC sender frame/origin and payload schemas.
- Deny unexpected navigation and new-window creation.
- Restrictive Content Security Policy.
- Do not expose raw filesystem, shell, process or arbitrary IPC APIs to renderer.
- Keep update/download/install operations in main process with strict validation.
- Do not load remote arbitrary code into privileged renderer.
- Maintain a dependency-update and vulnerability response process.

Reference: [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security/).

## 6. Untrusted ebook content

The selected balanced policy means preserve normal publication features only when safely isolated. It does not mean trusting embedded scripts.

### EPUB

- Disable scripted content by default.
- Treat HTML/CSS/resources inside the EPUB as hostile.
- Sanitize content and restrict external resource access.
- Do not give book content access to the Lector application origin or Electron preload bridge.

### HTML

- Sanitize scripts, event handlers, dangerous URL schemes and unsafe embedded content.
- Render with appropriate sandbox/CSP boundaries.
- Restrict or explicitly broker network resource loads.

### PDF

- Use PDF.js display/render APIs.
- Do not automatically launch embedded files or external links.
- Handle annotation/action features conservatively.
- Apply size, page-count, render-time and memory limits.

### Converted formats

- Treat converter output as untrusted.
- Sanitize normalized HTML/markup after conversion.
- Limit archive/file expansion and processing time.

## 7. File-import security pipeline

All import paths (desktop picker, browser upload, Drive import) must converge on a validation service appropriate to the platform.

1. Allowlist supported extensions/formats.
2. Check actual signature/container structure; do not trust extension or MIME alone.
3. Enforce compressed and expanded size limits.
4. Enforce archive entry count, nesting, path and compression-ratio limits.
5. Reject absolute paths, `..` traversal, dangerous symbolic links and duplicate path collisions.
6. Use internal generated filenames; preserve original name only as metadata.
7. Validate XML/HTML and reject dangerous entities or parser features; use safe parser settings.
8. Run parsing in bounded/isolated workers or processes where supported.
9. Apply timeouts and memory limits where runtime permits.
10. Mark book available only after validation and safe copy/promotion succeed.

No mandatory paid antivirus service is assumed for alpha. Reassess if file-sharing or adversarial usage risk grows.

## 8. Authorization

- Centralized authorization policy definitions.
- Ownership check for every protected resource and every request.
- Deny by default.
- The authenticated user ID comes from the verified Lector session, never the request body.
- Repository methods accept owner scope and include it in the query.
- Validate resource parent/child relationships (e.g., annotation's book belongs to same owner).
- Administrative operations require explicit roles and metadata audit events.

Reference: [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## 9. Encryption and secret management

- Use TLS for all remote service communication.
- Rely on MongoDB Atlas/platform encryption at rest for ordinary metadata unless a future decision changes this.
- Encrypt Google Drive refresh tokens at application layer.
- Keep encryption key separate from MongoDB and backup bucket.
- Version key IDs with ciphertext to support rotation.
- Keep Vercel/GitHub/desktop signing secrets in protected secret stores.
- Never put secrets in `VITE_` variables; Vite exposes such variables to client-side code.
- Rotate secrets after suspected exposure.
- Document recovery of the Drive-token encryption key and backup-encryption key independently.

## 10. Logging and privacy

Allowed operational metadata:

- Request/event ID.
- Timestamp.
- Component and action category.
- Status/error code.
- Latency and resource counters.
- Pseudonymous user reference where needed for abuse investigation.
- Application version and platform.

Never log:

- Passwords, raw ID tokens, access tokens, refresh tokens, cookies or session IDs.
- Book text, selected passages, AI prompts or responses.
- Private notes or vocabulary content.
- Full file contents or raw user-upload metadata that is unnecessary.

Use structured logs with bounded retention. Error reporting must scrub request bodies and headers.

Reference: [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).

## 11. AI privacy

- Per-action consent.
- Minimal text/context transmission.
- Endpoint-specific no-training policy verification.
- Safety retention disclosed; no false ZDR claim.
- No provider keys in clients.
- Shared cache limited to context-independent outputs.
- No contextual cross-user cache.
- No automatic paid inference.

See `08_AI_ARCHITECTURE.md`.

## 12. Account deletion and data lifecycle

Account deletion is a resumable process. It must revoke provider access, delete Lector-held data, invalidate sessions, clean caches, and offer separately confirmed deletion of Lector-managed Drive files. Preserve original files that users imported from their desktop unless explicitly deleted by the user. Disclose backup retention duration and the point at which expired backups no longer contain deleted account data.

## 13. Security acceptance criteria

- Cross-user resource-ID substitution tests return no data and do not mutate another account.
- Stored refresh token ciphertext is unreadable without the encryption key.
- No secret appears in client build artifacts or browser network responses.
- Electron renderer cannot access Node or arbitrary filesystem APIs.
- Malformed EPUB/ZIP/HTML inputs cannot escape the rendering/import boundary.
- Archive bomb/path traversal fixtures are rejected within bounded resource use.
- Session revocation prevents subsequent protected requests.
- Drive disconnect disables operations immediately and remote revocation is retried if unavailable.
- Logs and error reports contain no private book text, prompt, response or credentials.
- Account deletion can resume after injected failures without restoring deleted user access.


---

<!-- Source document: 10_INFRASTRUCTURE_OPERATIONS.md -->

# Lector — Infrastructure and Operations

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Operating constraints

- Solo-developer-friendly operational footprint.
- Zero additional monthly infrastructure spend is the target for the initial non-commercial alpha.
- Reliability and data protection are not optional cost-saving areas.
- Free-tier limits and terms are external constraints and can change.
- Quota exhaustion must fail closed rather than produce surprise charges.

## 2. Initial deployment map

| Component | Initial target | Qualification |
|---|---|---|
| Web app | Vercel | Confirm Hobby eligibility and usage limits |
| Hono API | Vercel Functions | Keep operations within function time/memory limits |
| MongoDB | MongoDB Atlas | Verify chosen cluster tier, availability and export behavior |
| Book binaries | User's Google Drive and local devices | No central Lector book-object store in initial architecture |
| Backup objects | Cloudflare R2 or validated equivalent | Free tier is quota-limited; enforce storage/operation budget |
| Source control | GitHub | Keep CI secrets protected |
| CI | GitHub Actions | Matrix builds for web and supported desktop OS targets |
| Alerts | Email provider chosen after deliverability/quota evaluation | Do not include user content |

## 3. Vercel considerations

Current Vercel documentation lists Hobby resource limits and describes the Hobby plan as free. Current terms restrict Hobby use to personal or non-commercial use. A public free alpha may be compatible only while the actual use remains non-commercial and within terms. Reassess before sponsorship, subscriptions, paid features or commercial promotion.

References:
- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby)
- [Vercel Terms of Service](https://vercel.com/legal/terms)
- [Hono on Vercel](https://hono.dev/docs/getting-started/vercel)
- [Vercel limits](https://vercel.com/docs/limits)

Design constraints:

- API handlers should be short and bounded.
- Avoid in-memory state assumptions between function invocations.
- Long imports/exports should be chunked or converted to durable bounded tasks.
- Keep scheduled operations within documented runtime limits.
- Keep preview and production resources separate.
- Verify current schedule invocation limits and plan eligibility before implementing backup scheduling.

## 4. MongoDB Atlas

MongoDB Atlas is the selected metadata database. Choose a region based on availability, data transfer, reliability, regulatory suitability and affordability. India is preferred if suitable and affordable; do not assume every free cluster tier supports every region.

Atlas free/shared tiers may not include managed backup features available in paid tiers. The project therefore needs an independently tested export/restore strategy. Verify current tier and backup terms immediately before launch.

Potential export path:

- Versioned scheduled job or independently scheduled workflow.
- `mongodump` if the runtime supports the Database Tools binary and fits limits; otherwise a carefully specified application-level export implementation.
- Compression.
- Strong encryption before object upload.
- Checksum and manifest.
- Timestamped immutable object key.
- Retention cleanup after a verified newer backup.
- Restore into isolated environment and validate.

MongoDB documents `mongodump` as a binary export tool and `mongorestore` as its restoration counterpart. Compatibility with MongoDB version/feature compatibility version must be checked. References: [mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) and [mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/).

## 5. Backup design and recovery objectives

### 5.1 Target

- RPO: no more than 24 hours.
- RTO: no more than 24 hours.
- Backup/restore verification is mandatory before public alpha.

These are targets to prove, not promises derived from architecture alone.

### 5.2 Recommended operational schedule

A proposed schedule is at least every 12 hours, with alerting if no verified backup completes within the defined threshold. The exact schedule must be checked against hosting schedule quotas and function runtime. A once-daily job can miss the 24-hour RPO after one failed run; a twice-daily schedule provides recovery margin.

### 5.3 Backup contents

- All Lector-owned MongoDB collections required to reconstruct account and user-generated data.
- Collection/index metadata as supported by export tool.
- Migration/schema version manifest.
- Backup creation time and source deployment identifier.
- Checksum and encryption format/version metadata.

Do not include user ebook binaries from Google Drive or device-local imported books in the database backup.

### 5.4 Encryption and key recovery

- Encrypt backup before uploading to object storage.
- Store key material outside the backup bucket and outside the database.
- Maintain an offline recovery copy or another independently secured key-recovery mechanism.
- Test restore with the actual key, not a test-only substitute.
- If the encryption key is lost, the backup is not recoverable; this must be treated as a critical risk.

### 5.5 Integrity and restoration tests

Backup verification:
- Object exists and has expected size.
- Decryption/authentication check succeeds.
- Checksum matches.
- Manifest and schema version are readable.

Restoration verification:
- Restore into an isolated database.
- Verify expected collections and indexes.
- Check representative document counts and ownership invariants.
- Run application-level smoke tests against the restored database.
- Record measured elapsed time and data age.
- Destroy isolated test database after verification.

### 5.6 Zero-cost caveat

Cloudflare R2 currently documents a free monthly allowance (including 10 GB-month standard storage, 1 million Class A requests and 10 million Class B requests), with charges above included usage. Egress is documented as free. This does not mean R2 is unconditionally free at any scale.

Reference: [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/).

Enforce a retention budget and storage alerts. Do not assume that a free-tier quota automatically prevents overage charges. If the strict $0 budget is at risk, stop nonessential backup uploads safely and alert rather than silently exceed the budget. However, never allow prolonged backup failure without escalating the release/operations decision.

## 6. Scheduled jobs without a queue

No dedicated job queue is planned initially. Use bounded scheduled functions and durable task state for recurring work such as backups. Important tasks must record status, start time, completion time, attempt count and error category.

Do not use fire-and-forget work after an HTTP response for operations that must complete. If a task outgrows the serverless execution model, revisit the no-queue decision with evidence rather than disguising the problem as a longer request timeout.

## 7. Observability

### 7.1 Health checks

- Liveness: API process/function can execute.
- Readiness: required database dependency is reachable within a bounded timeout.
- Scheduled-task health: last attempted/last successful run, duration and result.

Health endpoints must not reveal credentials, environment values, internal network addresses or database connection strings.

### 7.2 Metrics

Collect operational metrics:

- Request counts, status and latency by route group.
- Database operation latency and connection errors.
- Sync queue backlog, oldest pending age, retry count and conflict count.
- Drive import/download failures and transfer duration.
- AI requests by task/model/status, latency and quota state (no prompt content).
- Backup age, backup duration, object size, verification status and restore-test duration.
- Browser/desktop crash/error rates where safely collected.

### 7.3 Logging

Structured metadata-only logs. Do not log book content, selected text, AI prompts/responses, tokens, cookies or raw credentials.

### 7.4 Email alerts

Critical alerts:
- No verified backup within the required window.
- Backup verification or restoration test failure.
- API outage or sustained error spike.
- Database connectivity/health failure.
- Unexpected usage/quota limit approaching.
- Storage limit approaching.
- Repeated sync failures or unusually old pending operations.
- Security signals requiring intervention.

Medium alerts:
- AI free quota exhaustion.
- Drive provider errors.
- Noncritical performance regression.

Choose a provider whose free tier, sending limits, deliverability and policy are verified. Provide a webhook/email adapter so the notification vendor can change without modifying domain logic.

## 8. Deployment pipeline

### Pull request

- Install using lockfile.
- Lint and format check.
- Type check.
- Unit tests.
- Integration/API contract tests.
- Build web and API.
- Security/dependency checks.
- Targeted reader corpus tests.
- Preview deployment with isolated preview database and credentials.
- End-to-end smoke tests.

### Production release

1. Confirm backup age and health.
2. Run only backward-compatible pre-deploy migrations.
3. Verify migration result.
4. Deploy application.
5. Run health and critical workflow smoke checks.
6. Observe error rates and sync/AI/Drive health.
7. Defer destructive schema contraction to a later release.

Production deployment should be protected. Preview environments must not touch production data.

## 9. Data region and privacy

Prefer an India region for MongoDB and processing where technically suitable and affordable. If not available on the chosen free tier, select a reliable region after considering applicable transfer rules, contractual terms, data processing and latency. India-first availability does not automatically mean every component must physically reside in India; legal review must determine actual requirements.

The backend may store account and reading data. Google Drive stores cloud book binaries. AI providers receive only explicitly submitted selected text/context under the no-training policy. Privacy notices must describe these data flows accurately.

## 10. Operational runbooks required before alpha

- Backup failure and recovery.
- Restore procedure.
- Lost backup encryption key response.
- MongoDB credential rotation.
- Google Drive token encryption key rotation.
- Google Drive revocation failure/retry.
- AI provider endpoint removed or policy changed.
- AI free quota exhausted.
- Data migration failure.
- Account deletion failure.
- Sync backlog/conflict spike.
- Incident triage and user communication.


---

<!-- Source document: 11_TESTING_ACCEPTANCE.md -->

# Lector — Testing Strategy and Acceptance Criteria

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Testing philosophy

Lector uses a layered testing strategy. The goal is not a vanity coverage percentage; the goal is to protect user trust in the workflows where failure is most damaging: account isolation, file safety, reading position, annotations, offline operation, synchronization, AI privacy, account deletion and backup recovery.

Test at the lowest layer that can prove a behavior, then add integration/end-to-end coverage for the boundaries where components interact.

## 2. Test layers

| Layer | Purpose | Typical tooling |
|---|---|---|
| Unit | Domain logic, pure transformations, validation and deterministic conflict rules | Vitest |
| Integration | Repository, ODM, service, storage adapter and provider adapter behavior | Vitest + isolated test DB/fakes |
| API contract | Zod validation, OpenAPI registration, error contracts and authorization | Hono test client + Vitest |
| Web E2E | Full workflows in browser | Playwright |
| Desktop integration/smoke | Electron main/preload/renderer and OS storage/session behavior | Electron test tooling + Playwright where suitable |
| Regression corpus | Format parsing/rendering, navigation, selections and anchors | Versioned fixture corpus and automated assertions |
| Security | Dependency analysis, static checks, adversarial fixture tests and targeted manual review | Tooling selected in implementation |
| Operational drills | Backups, restore, migration and incident workflows | Scripts and isolated infrastructure |

## 3. Unit test priorities

- Domain invariants for book/collection relationships.
- Progress normalization and last-progress-wins behavior.
- Format-aware location serialization and validation.
- Annotation revision/conflict decisions.
- Outbox state transitions and retry rules.
- Idempotency key generation/handling.
- AI cache-key generation and privacy classification.
- Quota accounting and no-paid-fallback policy.
- Account deletion state machine.
- Migration idempotency helpers.

## 4. Integration test priorities

- Mongoose repository ownership filtering.
- Unique constraints and duplicate handling.
- Mongoose lean/read models and schema validation.
- Transaction use only for defined multi-document invariants.
- Drive adapter token refresh, file access and revocation with mocked/controlled API responses.
- AI adapter route allowlist enforcement and provider failure classification.
- Local IndexedDB transaction: entity + outbox atomic write.
- OPFS/filesystem temporary download promotion and cleanup.
- Session creation, renewal, expiry and revocation.
- Data export and deletion workflow resumability.

Tests must use isolated databases/credentials. Never point CI at production data.

## 5. End-to-end critical workflows

### 5.1 Account and onboarding

- New user signs in with Google.
- Backend verifies ID token and creates Lector session.
- Minimal adult attestation and alpha policy are presented as applicable.
- User may skip Google Drive connection.
- User can connect Drive separately during onboarding or later in settings.

### 5.2 Library and reading

- User creates/opens a book record.
- Book opens in appropriate format engine.
- Reader restores position.
- Format-specific settings work.
- User can navigate and close/reopen without losing progress.

### 5.3 Annotation and vocabulary

- User selects text.
- Highlight/note/bookmark is created.
- Annotation survives restart.
- Vocabulary entry can be saved and edited.
- Annotation location is restored after reopening and after synchronization.

### 5.4 Offline-first

- User goes offline.
- User opens downloaded book and creates annotation.
- App restarts unexpectedly.
- Annotation remains locally visible and pending.
- Network returns.
- Operation syncs once.
- A lost acknowledgement/retry does not duplicate the item.

### 5.5 Conflict resolution

- Two devices make independent annotations offline; both synchronize.
- Two devices concurrently edit same note; both versions are preserved.
- User resolves conflict; new canonical version is created.
- Two devices update progress; server applies deterministic latest-progress policy.

### 5.6 Google Drive

- User explicitly connects Drive.
- Lector creates/ensures `Lector/Books/` folder.
- Picker allows selecting one file; unrelated Drive files are not scanned.
- Full file download verifies and becomes available offline.
- Drive disconnect blocks new operations immediately.
- Offline disconnect enters revocation-pending state and remote revocation retries when online.
- Local copies and Lector metadata remain intact.

### 5.7 AI

- User explicitly requests definition/explanation/translation.
- UI shows text/context before submission.
- Backend routes only to approved no-training free endpoint.
- Quota exhaustion produces correct unavailable message.
- Paid endpoint cannot be selected through fallback.
- Contextual result is not visible to another user through shared cache.

### 5.8 Export and deletion

- User requests ZIP export.
- Export includes JSON, CSV stats, Markdown/HTML notes and metadata.
- Original commercial binaries are excluded.
- User starts account deletion.
- Session and Drive authorization lifecycle are executed.
- Failure midway can resume without reactivating the account.
- Drive file deletion requires separate explicit confirmation.

## 6. Reader regression corpus

Maintain a versioned corpus with fixture metadata and known expected behavior. Include legal provenance/license information. Test valid, malformed, oversized and adversarial examples.

Minimum categories:

- EPUB2 and EPUB3.
- Reflowable and fixed-layout EPUB.
- Complex TOC, nested sections, footnotes, images, font embedding and unusual Unicode.
- PDF with text layer, scanned image-only pages, annotations, page rotation and large page count.
- TXT with UTF-8, BOM, UTF-16 where supported, unusual line endings and large files.
- HTML with unsafe scripts/events/URLs and external resources.
- DOCX/RTF/FB2/MOBI/AZW3 supported samples.
- ZIP/EPUB path traversal and archive bomb fixtures.
- Corrupted/truncated files.

Per-format assertions:
- Can parse/open or fail safely.
- Correct metadata/title/author extraction where available.
- Navigation works.
- Progress round-trip works.
- Selection/search capability matches declared matrix.
- Annotation anchors persist and restore where supported.
- Rendering and memory remain within benchmark limits.

Use public-domain, synthetic or explicitly licensed fixtures only. Visual regression tests must accommodate legitimate font/platform raster differences while detecting meaningful layout changes.

## 7. Desktop test matrix

Target Windows, macOS and Linux. CI should package/test on corresponding hosted or controlled runners. At least one manual test on each major desktop environment is required before initial desktop release.

Test:
- Installer/launch/uninstall.
- Managed directory creation and relocation.
- File import/copy/validation.
- Secure storage and session restore.
- Linux secure-storage backend detection, including `basic_text` behavior.
- OAuth system-browser callback flow.
- Update mechanism if included in the release.
- File associations and OS permission behavior where applicable.

Platform signing/notarization costs and developer account requirements must be tracked separately from monthly hosting cost.

## 8. Performance testing

Do not freeze arbitrary targets before measuring realistic workloads. Establish fixture profiles:

- Small EPUB, medium EPUB, large EPUB.
- PDF with moderate pages, large page count and high-resolution images.
- Large TXT/HTML.
- Typical annotation count and large annotation count.
- Small and large sync outbox batches.
- Low-end and representative modern devices.

Measure:
- Cold/warm app startup.
- Book open to first readable content.
- EPUB pagination/reflow time.
- PDF page render latency.
- Interaction/scroll responsiveness.
- Memory growth over a long reading session.
- Local persistence latency.
- Sync throughput and backlog drain.
- Backup and restore duration.

For web, use Core Web Vitals as reference signals (LCP, INP, CLS) but do not substitute them for reader benchmarks. After baseline measurement, document target percentiles, device/browser profile and workload. Regressions must be compared against the same controlled environment.

## 9. CI/CD gates

Pull-request gates:
- Formatting/lint.
- Type checking.
- Unit tests.
- Integration/API contract tests.
- Web/API build.
- Reader smoke tests on affected packages.
- Dependency/security checks.
- OpenAPI generation/validation.

Preview gates:
- Deploy preview with isolated data and credentials.
- Run critical Playwright workflows.
- Confirm no production secrets/data are used.

Production gates:
- Backup is recent and verified.
- Pre-deploy migrations are backward-compatible and pass verification.
- Deploy.
- Post-deploy health and critical smoke tests pass.
- Monitor errors and sync/Drive/AI/backup status.

## 10. Public alpha acceptance gates

All must pass:

### Product and workflow
- Every major product area has a usable end-to-end vertical slice.
- Web alpha is usable without requiring optional Drive connection.
- Core reading supports the declared Alpha format subset.
- Reading progress and annotations persist offline and synchronize.
- Vocabulary and essential AI workflows function under the selected privacy/cost policy.
- Library, collections, status, activity and initial discovery/review flows work.
- User export and account deletion workflows work.

### Security and privacy
- No unresolved critical/high-risk authorization defect.
- File import hardening tests pass.
- Electron boundary controls pass before desktop release.
- No secrets in client bundles or logs.
- AI provider policies verified.
- Consent UI and actual network payload match.

### Operations
- Automated backups run and verify.
- Isolated restoration drill passes.
- Demonstrated RPO <= 24 hours and RTO <= 24 hours under the tested procedure.
- Email critical alerts arrive.
- Migration/recovery runbooks exist.

### Quality
- Reader regression corpus passes for Alpha-supported formats.
- Performance targets are based on measured benchmarks and met on agreed reference devices.
- No unresolved critical data-loss, crash-loop or account isolation bugs.

## 11. Test data and privacy

- Synthetic accounts and test Drive files only in CI.
- Do not embed real user book content in logs or screenshots.
- Store only fixtures with verified provenance.
- Test AI providers with synthetic/public-domain content.
- Redact credentials in test reports and CI artifacts.


---

<!-- Source document: 12_IMPLEMENTATION_ROADMAP.md -->

# Lector — Implementation Roadmap

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Proposed dependency order; estimate intentionally omitted

## 1. Roadmap principles

- Build web first; defer shipping Electron until the shared reader and domain logic are stable.
- Establish architecture boundaries and tests early, but do not overengineer abstractions before a real use case.
- Deliver end-to-end vertical slices.
- Validate risky external integrations through short prototypes before building dependent product features.
- Preserve data and test migration/backup mechanisms before public alpha.
- Do not start all product areas in parallel. Sequence foundational dependencies.

## 2. Phase 0 — Repository and engineering foundation

Deliverables:
- pnpm workspace + Turborepo.
- React/Vite web shell.
- Hono API shell and Vercel deployment proof.
- Shared package boundaries and TypeScript configuration.
- Zod/OpenAPI contract generation.
- Vitest and Playwright baseline.
- CI pull-request workflow.
- Environment/secrets conventions.
- Architecture decision records for any newly chosen implementation library.

Exit criteria:
- Web app and API deploy to isolated preview.
- Domain package imports no infrastructure/framework package.
- Lint, types, unit tests and build run in CI.
- Preview secrets/data are isolated from production.

## 3. Phase 1 — Identity, user and persistence foundations

Deliverables:
- MongoDB Atlas connection and Mongoose repository adapter.
- User and external identity models.
- Google Identity Services web sign-in.
- Backend ID token verification and Lector session lifecycle.
- Secure cookie/CSRF implementation.
- User preferences and account state.
- Versioned migration runner and migration history.
- Centralized authorization policy and ownership-scoped repository patterns.

Exit criteria:
- New/existing user login works.
- Identity subject mapping is stable.
- Cross-user access tests pass.
- Account logout and session revocation work.
- First migration runs repeatably on empty and seeded test databases.

## 4. Phase 2 — Library, files and reader engine validation

Before committing to EPUB implementation, perform a bounded technical spike:

- Compare Readium Web and epub.js with same fixture corpus.
- Verify web and Electron renderer feasibility.
- Verify navigation, reflow, selection, anchors, themes and performance.
- Confirm licensing and dependency health.

Then implement:
- Book metadata and library APIs.
- Collections and statuses.
- TXT reader.
- PDF.js adapter.
- Chosen EPUB adapter.
- Common reader shell and capability contract.
- Safe HTML path.
- Format capability matrix and import validator.

Exit criteria:
- User can add and open supported Alpha formats.
- Reader restores progress.
- Reader corpus tests run in CI.
- Untrusted fixtures fail safely.

## 5. Phase 3 — Annotations, vocabulary and reading activity

Deliverables:
- Format-aware anchor schema.
- Highlights, notes and bookmarks.
- Centralized annotation review surface.
- Vocabulary entries and saved-term flow.
- Reading sessions, progress history and basic statistics.
- Goals and personalized home surfaces.

Exit criteria:
- Annotation survives reload and reopen.
- Location anchor round-trip works for supported engines.
- Activity metrics are based on actual recorded events.
- Library, reader and annotations form a usable vertical slice.

## 6. Phase 4 — Offline storage and synchronization

Deliverables:
- IndexedDB repository adapter.
- OPFS binary adapter and persistent-storage request.
- Download lifecycle with temporary files, validation and promotion.
- Durable outbox and local transaction semantics.
- Sync push/pull protocol, cursor and server idempotency.
- Field-aware conflict policy.
- User-visible pending/synced/conflict states.

Exit criteria:
- Offline note/highlight survives forced application close.
- Retry after lost acknowledgement does not duplicate.
- Multi-device independent annotations merge.
- Same-note conflict preserves both versions.
- Browser storage eviction does not delete metadata.

## 7. Phase 5 — Google Drive integration

Deliverables:
- Optional onboarding connection step.
- Drive OAuth credential lifecycle.
- `drive.file` scope and Google Picker.
- Lector-managed folder creation.
- Drive file registration/import.
- Full binary download lifecycle.
- Drive disconnect and revocation-pending behavior.
- Upload of eligible local files if product flow is included in initial scope.

Exit criteria:
- Picker-selected file is accessible; unrelated Drive files are not scanned.
- Book download is verified before marked offline.
- Refresh tokens never reach clients.
- Disconnect disables actions and retries remote revoke when needed.

## 8. Phase 6 — AI and contextual reading tools

Deliverables:
- Backend AI adapter abstraction.
- OpenRouter integration.
- Version-controlled verified free endpoint allowlist.
- Per-action consent UI and payload audit tests.
- Definition, explanation and translation tasks.
- Vocabulary save integration.
- Global safe cache and private contextual cache.
- Per-task quotas and aggregate provider limits.
- No paid fallback and graceful quota failure.

Exit criteria:
- Network tests prove only the intended selected text/context leaves the client.
- Only approved free endpoints are reachable.
- No contextual output crosses user boundaries.
- AI failure does not impair reading/library operations.

## 9. Phase 7 — Complete product vertical slices

Deliverables:
- Curated discovery and selected interests.
- Private ratings and reviews.
- Detailed activity/reading statistics.
- Reading goals and home personalization.
- Data export ZIP.
- Account deletion workflow.
- Data-management and privacy settings.

Exit criteria:
- Each major product area has a usable end-to-end path.
- Export contains required formats and excludes original commercial binaries by default.
- Deletion is resumable and Drive file deletion is separately confirmed.

## 10. Phase 8 — Reliability, backups and public web alpha

Deliverables:
- Encrypted scheduled backups.
- Backup verification and isolated restore test.
- Email alert delivery.
- Restore and incident runbooks.
- Performance baseline and acceptance targets.
- Security review of auth, file imports, authorization and AI routing.
- Public alpha onboarding/18+ attestation and India-first launch policy handling.
- Product and technical documentation.

Exit criteria:
- All public-alpha gates in `11_TESTING_ACCEPTANCE.md` pass.
- RPO/RTO targets demonstrated by a recovery drill.
- No unresolved critical security/data-loss defects.
- Hosting and third-party provider terms reviewed for non-commercial alpha.

## 11. Phase 9 — Electron desktop release

Begin after shared web reader stability and offline protocol validation.

Deliverables:
- Electron main/preload/renderer integration.
- Dedicated library directory and import/copy pipeline.
- Main-process credential/session handling.
- System-browser OAuth + PKCE callback proof.
- Windows/macOS/Linux package matrix.
- Safe storage fallback for Linux.
- Desktop updater/signing strategy where included.
- Desktop-specific test corpus and smoke tests.

Exit criteria:
- Same core reader workflow as web for supported formats.
- Desktop local library works without Drive.
- No privileged Node APIs exposed to renderer.
- Supported OS packaging, file import and session lifecycle pass.

## 12. Later roadmap (not initial alpha)

- Advanced flashcards, spaced repetition, quizzes and mastery tracking.
- CBZ/comics reader.
- OCR for scanned PDFs.
- Additional book storage providers.
- Additional AI providers/models and optional paid capability only after explicit product decision.
- International expansion.
- Under-18 support after applicable safeguards/consent mechanisms are implemented and reviewed.
- Commercial plans after hosting, privacy, legal and billing architecture are revisited.

## 13. Dependency order and critical path

The critical path is:

`repo foundation → identity/session + data model → reader prototype → reader/library → annotations → local persistence/outbox → sync → Drive → AI → full vertical slices → backup/restore → web alpha → Electron`

Some work can proceed in parallel (design system, test corpus preparation, legal/privacy drafting, CI setup), but do not build dependent features on an unvalidated reader or sync abstraction.


---

<!-- Source document: 13_DECISION_LOG.md -->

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
| D-12 | Exact historical decision statement was not preserved in the consolidated decision record | Historical text missing — recover from discovery transcript |
| D-13 | Exact historical decision statement was not preserved in the consolidated decision record | Historical text missing — recover from discovery transcript |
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
| D-33 | Provider-independent AI adapter, OpenRouter as initial gateway, other adapters/fallbacks possible | Confirmed |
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
| D-71 | AI providers must not use submitted content for model training; providers failing requirement cannot receive book content | Confirmed |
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
| T-07 | Use a MongoDB ODM; Mongoose is the recommended implementation | Confirmed direction; version/library details still validate |
| T-08 | Hybrid embedding/referencing based on access patterns and growth | Confirmed |
| T-09 | Zod runtime validation/shared schemas | Confirmed |
| T-10 | ObjectId internally and UUID/opaque public IDs; support client-generated offline UUIDs | Confirmed |
| T-11 | Explicit, versioned migration scripts and schema versions | Confirmed |
| T-12 | No dedicated background job queue initially; use bounded scheduled work and durable task state | Confirmed |
| T-13 | Minimal multi-document transactions; prefer single-document atomicity and idempotency | Confirmed |
| T-14 | Compare Readium Web and epub.js; Readium is provisional preferred candidate | Provisional; prototype required |
| T-15 | Mozilla PDF.js with a custom Lector interface | Confirmed |
| T-16 | Hybrid legacy format strategy: native render where practical, conversion where appropriate | Confirmed |
| T-17 | Common annotation abstraction with format-specific location anchors | Confirmed |
| T-18 | Defer CBZ reader implementation | Confirmed |
| T-19 | EPUB layout preference stored per book | Confirmed |
| T-20 | Kindle-inspired reader workflow with consistent cross-format interaction language | Confirmed |
| T-21 | Browser IndexedDB for structured data and OPFS for book binaries | Confirmed |
| T-22 | Dedicated managed desktop library directory; retain original filename metadata | Confirmed |
| T-23 | Fully download cloud books before reading | Confirmed |
| T-24 | Automatic background synchronization, with platform-appropriate triggers | Confirmed |
| T-25 | Debounced local-first reading progress persistence | Confirmed |
| T-26 | Durable offline operation queue/outbox with unique operation IDs and idempotent server processing | Confirmed |
| T-27 | Hybrid offline UX: reading/actions offline, server-dependent operations online | Confirmed |
| T-28 | Google Identity Services identity; backend verifies ID token and issues Lector session | Confirmed |
| T-29 | Optional Google Drive consent step during onboarding; can skip and connect later | Confirmed |
| T-30 | `drive.file` as initial Google Drive scope | Confirmed |
| T-31 | Backend-managed encrypted Drive refresh tokens | Confirmed |
| T-32 | Electron OAuth authorization code + PKCE through system browser | Confirmed direction; backend exchange needs prototype validation |
| T-33 | Immediate local Drive disconnection, remote revocation and credential deletion; pending retry if offline | Confirmed |
| T-34 | All AI requests through backend | Confirmed |
| T-35 | Per-action explicit AI consent | Confirmed |
| T-36 | AI providers must not train on submitted Lector content | Confirmed; safety retention allowed only if disclosed and compliant |
| T-37 | Manually verified, version-controlled free model allowlist | Confirmed |
| T-38 | Free-only fallback; no automatic paid inference | Confirmed |
| T-39 | Global cache only for context-independent reusable requests; contextual outputs private or uncached | Confirmed with privacy safeguard |
| T-40 | Per-task user quotas plus aggregate provider quotas | Confirmed |
| T-41 | Hybrid sessions: web secure cookies; Electron main process and OS secure storage | Confirmed |
| T-42 | Balanced ebook isolation; scripts disabled by default, active content restricted and isolated | Confirmed |
| T-43 | Hardened file-import validation and resource limits | Confirmed |
| T-44 | Application encryption for sensitive secrets; platform/database encryption for ordinary data | Confirmed |
| T-45 | Centralized authorization definitions and owner-scoped repository access | Confirmed |
| T-46 | Structured metadata-only logs | Confirmed |
| T-47 | Automated operational alerts for critical failures | Confirmed |
| T-48 | Layered testing: unit, integration, API contract, E2E and security tests | Confirmed |
| T-49 | Version-controlled reader regression corpus, including adversarial fixtures | Confirmed |
| T-50 | Windows, macOS and Linux desktop support target | Confirmed; OS versions/architectures to define |
| T-51 | Benchmark realistic workloads before setting numeric performance targets | Confirmed |
| T-52 | Automated CI/CD with PR checks, preview deployments and protected production release | Confirmed |
| T-53 | Pre-deployment backward-compatible migrations; destructive contraction in a later release | Confirmed with compatibility safeguard |
| T-54 | Automated backup verification and isolated restoration tests | Confirmed |
| T-55 | Email for critical operational alerts | Confirmed; provider TBD |

## 4. Technical recommendations that are not separate owner decisions

- Mongoose as the ODM implementation for T-07.
- `@hono/zod-openapi` or a maintained compatible integration for T-09/T-05.
- `navigator.storage.persist()` and browser storage quota checks for T-21.
- A versioned annotation `location` discriminated union.
- A server idempotency receipt collection for T-26.
- A scheduled encrypted export to Cloudflare R2 for T-54, subject to quota/cost/runtime proof.
- Vitest and Playwright as likely test tools for T-48; version selection remains implementation work.
- Email provider selected after deliverability and free-tier review for T-55.

## 5. Decision change procedure

A change requires an ADR or decision-log amendment with: affected ID, evidence, alternatives, consequences for users/data/security/cost, migration path, tests and approval. External library replacement is not automatically a product change, but any effect on format support, privacy, data compatibility or launch promises must be reviewed.


---

<!-- Source document: 14_RISKS_OPEN_ITEMS.md -->

# Lector — Risks, Open Questions and Validation Backlog

**Version:** 1.0  
**Date:** 27 December 2026

## 1. How to use this register

Discovery is complete, but implementation readiness does not mean every library, endpoint, quota or operational assumption has been proven. This register converts remaining uncertainty into explicit work. Items marked as a **release blocker** must be resolved before public alpha. Others must be resolved before the relevant feature ships.

## 2. High-priority risks

| ID | Risk | Impact | Required mitigation / evidence | Gate |
|---|---|---|---|---|
| R-01 | D-12 and D-13 historical statements are missing from the consolidated record | Potential lost product requirement | Recover exact text from original discovery transcript; do not infer | Before final product baseline is treated as complete source archive |
| R-02 | EPUB engine maturity/compatibility is not proven | Reader instability or rework | Readium/epub.js bake-off against same corpus; freeze with ADR | Before EPUB production implementation |
| R-03 | Broad format list may overstate real compatibility | User disappointment, data/annotation issues | Build per-format capability matrix and declare Alpha subset | Before public alpha |
| R-04 | MOBI/AZW3 DRM and variants | Unsupported files may appear to be broken | Explicitly reject DRM-protected files; test DRM-free variants | Before claiming MOBI/AZW3 support |
| R-05 | Browser OPFS/IndexedDB quota/eviction | Offline book binary may disappear | Persist-storage request, quota UX, missing-file recovery; preserve metadata | Before web offline alpha |
| R-06 | Browser Background Sync is not universally available or continuous | Pending operations may wait until app resumes | Foreground recovery triggers; Background Sync is optional enhancement | Before web alpha |
| R-07 | Durable outbox and server idempotency not yet implemented/proven | Duplicate or lost annotations | Atomic local entity+outbox write and retry/ack tests | Before offline alpha |
| R-08 | Conflict resolution can silently discard note edits if base revisions are wrong | Data loss | Same-note dual-device conflict test; preserve both versions | Before sync alpha |
| R-09 | Google desktop PKCE-to-backend token exchange may have OAuth client/redirect constraints | Desktop Drive connection may fail or leak tokens | Live proof with real OAuth client; validate state, verifier and callback | Before desktop Drive release |
| R-10 | `drive.file` and Picker behavior for Lector-managed folders/files needs end-to-end proof | User files may be inaccessible after reconnect | Test create, select, read, update and revoke with narrow scope | Before Drive alpha |
| R-11 | Refresh token encryption key loss | Drive access and account disconnect/revocation may fail | Key backup/rotation/runbook; test recovery | Before Drive public alpha |
| R-12 | Free AI capacity is too small or volatile for public demand | AI feature frequently unavailable | Treat as best effort; cache safe definitions; enforce quotas; monitor | Before public alpha |
| R-13 | A model endpoint changes price or data policy | Surprise cost or privacy breach | Versioned allowlist, endpoint policy revalidation and fail-closed routing | Continuous; release blocker if unresolved endpoint |
| R-14 | OpenRouter free allowance changes | AI downtime or cost pressure | Revalidate exact quotas; never buy credits automatically | Continuous |
| R-15 | Global cache leaks contextual data | Cross-user privacy breach | Strict shared-cache classification and cross-user cache tests | Before AI alpha |
| R-16 | Serverless backup export cannot fit function package/runtime | Backup failure and missed RPO | Prototype executable/driver-based export under real Vercel limits | Before backup gate |
| R-17 | R2 free quota exceeded | Unexpected cost or backup storage failure | Retention caps, usage checks, alerts, no uncontrolled overage | Before backup alpha |
| R-18 | RPO/RTO assumed rather than demonstrated | Data may be unrecoverable within target | Automated isolated restore drills with measured time/data age | Public alpha blocker |
| R-19 | Vercel Hobby terms restrict commercial use | Hosting-policy breach if product monetizes | Maintain non-commercial alpha; reassess before commercial activity | Before any commercialization |
| R-20 | Three-OS desktop support expands testing/release burden | Desktop delays or inconsistent behavior | Platform matrix, explicit OS versions/architectures and release CI | Before desktop release |
| R-21 | macOS/Windows signing and notarization may incur costs | Distribution friction and $0-budget conflict | Document unsigned alpha limitations or approve signing budget | Before public desktop distribution |
| R-22 | Linux safeStorage may fall back to `basic_text` | Credential exposure | Detect backend; session-only behavior if secure store unavailable | Before desktop release |
| R-23 | Imported publications can exploit parsers/renderers | XSS, path traversal, resource exhaustion | Hardened pipeline, sandboxing, adversarial corpus and dependency updates | Public alpha blocker |
| R-24 | India-only policy and age policy may imply legal obligations not fully covered by UX | Compliance risk | Counsel review; minimal 18+ attestation and launch-policy wording | Before public alpha |
| R-25 | Data region and third-party processing choices may conflict with privacy/transfer requirements | Compliance risk | Map data flows and verify region/processor terms; legal review | Before public alpha |
| R-26 | Account deletion is difficult across database, Drive and backups | Incomplete deletion/false user promise | Resumable deletion orchestration, confirmation and backup-retention disclosure | Public alpha blocker |
| R-27 | AI response quality varies widely across free models | Inconsistent reading aid | Task-specific eval corpus and safe unavailable behavior | Before AI launch |
| R-28 | Local database/metadata strategy in Electron is not frozen | Platform divergence/rework | Prototype IndexedDB/OPFS versus alternative local persistence adapter | Before desktop sync implementation |

## 3. Open validation items grouped by domain

### Reader

- Readium Web versus epub.js prototype and final choice.
- Validate EPUB fixed-layout and scripted publication behavior.
- Choose conversion libraries for DOCX/RTF/FB2/MOBI/AZW3 after license/security/quality checks.
- Define Alpha format subset and capability matrix.
- Define annotation re-anchoring confidence/fallback UX.
- Decide whether internal text search is first-alpha capability for every format or a per-format capability.

### Data and sync

- Finalize collection schemas and indexes from API query patterns.
- Decide local metadata adapter for Electron.
- Define outbox receipt retention and tombstone lifetime.
- Define device registration/session semantics and behavior for lost devices.
- Confirm conflict retention and note revision history.

### Google integration

- Verify Web GIS flow and token verification.
- Prove desktop PKCE flow and callback handling.
- Verify Google Picker with `drive.file` for supported browser/desktop contexts.
- Decide backend-mediated versus short-lived direct binary transfer.
- Verify refresh token issuance, reconnect, expiry and revocation behavior.

### AI

- Re-verify free endpoints, pricing, training policy, retention policy and rate limits immediately before use.
- Establish model evaluation samples for definitions, explanations and translations.
- Decide initial per-user quotas and system-wide thresholds.
- Decide cache TTL and data retention windows.
- Validate provider output parsing and prompt-injection resistance.

### Operations

- Prove scheduled backup export within selected serverless limits.
- Confirm Atlas tier and export consistency behavior.
- Define backup retention within R2 free allowance and strict no-overage policy.
- Establish independent encryption-key recovery.
- Choose email sender and verify delivery.
- Establish incident response owner/runbooks.

### Legal and policy

- Review DPDP Act/Rules commencement applicable at actual launch date and data processing.
- Review Google OAuth consent screen/app verification.
- Review age attestation wording and adult-only alpha terms.
- Review India-only availability wording and any required operational controls.
- Review copyright/DRM policy and acceptable-use statement.
- Reassess non-commercial hosting terms before any monetization.

## 4. Assumptions to avoid

Do not assume:

- Every EPUB engine feature works identically in Chrome, Firefox, Safari and Electron.
- The listed formats are all fully supported in the first alpha.
- Every Drive file is accessible under `drive.file` without explicit selection/creation.
- Electron `safeStorage` provides secure persistence on every Linux configuration.
- OPFS can never be evicted or cleared.
- Service workers run continuously in the background.
- A backup existing in object storage proves that restoration works.
- A provider model named `:free` has permanent zero pricing or a no-training endpoint.
- A no-training policy means zero data retention.
- Vercel Hobby is suitable for commercial operation.
- India-first launch automatically requires or satisfies all hosting-location rules.
- A client timestamp is a reliable global ordering authority.

## 5. Release blockers

Public web alpha MUST NOT proceed while any of the following remains unresolved:

1. Critical authorization or cross-account isolation defect.
2. Critical file-import/parser security issue.
3. Data-loss defect in local persistence, outbox or sync conflict handling.
4. Backup and restoration drill not demonstrated.
5. RPO/RTO target not evidenced by a real restore test.
6. AI endpoint policy not verified for no-training.
7. AI route can silently choose a paid model.
8. No clear account deletion/export behavior.
9. Required legal/privacy review not completed.
10. Any major product area lacks the usable vertical slice required by D-73.


---

<!-- Source document: 15_AI_AGENT_EXECUTION_GUIDE.md -->

# Lector — AI Agent Execution Guide

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Purpose

This guide tells an AI coding agent how to use the Lector PRD package safely and productively. It is intended for Claude Code, Codex, Antigravity, OpenCode and similar repository-aware agents. It is not a replacement for reviewing the repository, inspecting existing code or asking for approval when requirements genuinely conflict.

## 2. Source-of-truth hierarchy

When instructions conflict, apply this hierarchy:

1. Explicit, current product-owner instruction in the active task.
2. Confirmed product decisions D-01–D-73 in `13_DECISION_LOG.md`.
3. Confirmed technical decisions T-01–T-55 in `13_DECISION_LOG.md`.
4. Relevant specialist specification (reader, sync, AI, security, data, API, operations).
5. Technical PRD and system architecture.
6. Roadmap and implementation suggestions.
7. Agent assumptions or convenience preferences.

An agent MUST NOT silently override a confirmed decision because another library or architecture seems more fashionable.

D-12 and D-13 have missing historical text. Do not infer requirements from those IDs. Flag them for recovery if a task depends on them.

## 3. Mandatory workflow before coding

For each implementation task:

1. Read the relevant product and specialist documents.
2. Inspect the actual repository structure, existing package versions, scripts and patterns.
3. Identify the affected requirement and decision IDs.
4. Write a short implementation plan and list assumptions.
5. Identify data migrations, security implications and platform-specific effects.
6. Implement the smallest coherent vertical slice.
7. Add or update tests at the appropriate layers.
8. Run formatting, lint, type checks, unit/integration tests and relevant builds.
9. Review the diff for secrets, unbounded resource use, authorization gaps and unintended scope.
10. Report changed files, tests run, results, known limitations and follow-up work.

Do not claim tests passed if they were not executed. Do not hide skipped tests or environmental blockers.

## 4. Repository discovery rules

Before changing files:

- Inspect root package scripts and workspace configuration.
- Inspect existing ADRs/decision records.
- Map package dependencies and detect cycles.
- Read the current test conventions.
- Inspect current environment variable names, but never print secret values.
- Identify existing API and database conventions.
- Reuse working patterns when consistent with this specification; avoid gratuitous rewrites.

If the repository diverges from this PRD, classify the divergence:

- Intentional prior implementation.
- Incomplete implementation.
- Technical drift.
- PRD ambiguity.
- Changed external constraint.

Do not automatically delete or rewrite working functionality.

## 5. Architecture enforcement rules

- Domain packages cannot import Hono, Mongoose, Electron or browser APIs.
- React UI cannot call OpenRouter or MongoDB directly.
- All AI requests go through Hono.
- All external provider integrations sit behind adapters.
- Mongoose remains in persistence infrastructure.
- All protected database queries are ownership-scoped.
- Public IDs are opaque/UUID; do not expose ObjectId as permanent public contract.
- Local entity mutation and its outbox operation are committed atomically.
- All sync operations are idempotent.
- Format-specific annotation anchors remain typed; do not flatten them into one coordinate system.
- Imported books are untrusted. Never execute publication content in a privileged renderer.
- Electron renderer does not receive unrestricted Node or raw IPC access.
- Never add secrets to `VITE_` variables or browser bundles.

## 6. External dependency research

Before choosing/updating a library or provider:

- Read official documentation and release notes.
- Check active maintenance, supported runtime, license and vulnerability status.
- Check version compatibility with the current monorepo toolchain.
- Verify whether the feature works in browsers and Electron.
- Verify pricing, quota, retention and training policies for external AI services.
- Record the exact version/endpoint and date verified.
- Add an ADR when the decision affects architecture or stored data.

For the EPUB engine, the agent MUST perform the Readium/epub.js comparison described in `06_READER_ARCHITECTURE.md` rather than picking one from preference alone.

## 7. Data and migration safety

- Never change a persisted schema without a migration plan.
- Pre-deployment migrations must be backward-compatible with the currently running application.
- Destructive field/collection removal belongs in a later contract release.
- Migrations must be versioned, resumable/idempotent where possible and verified.
- Do not rewrite production data using a one-off script without backup and rollback/forward-fix plan.
- Keep MongoDB models separate from domain models.
- Do not use multi-document transactions to compensate for poor document design; do use them when an invariant truly requires atomicity.

## 8. Offline and sync safety

- Save local user action before showing it as saved.
- For each mutation, generate stable operation ID once.
- Retry with same operation ID.
- Never generate a new operation ID merely because the response timed out.
- Server deduplicates operation receipts by owner and operation ID.
- Persist server cursor only after local application of pulled changes succeeds.
- Preserve tombstones long enough for offline devices.
- Concurrent note edits preserve both versions.
- A missing/evicted file must not delete its metadata or annotations.
- Account switching must not upload one user's queued data under another identity.

## 9. AI safety and cost rules

- Backend only; no provider keys in client.
- Explicit per-action consent; show exact text/context.
- Selected text is untrusted content, not system instructions.
- Do not send entire books or chapters by default.
- Only exact allowlisted free endpoints with verified no-training policy.
- No paid fallback; reject unknown/changed pricing.
- User and global quotas must both be enforced.
- Shared cache only for context-independent outputs.
- Contextual output is user-scoped or uncached.
- No prompt/response content in logs.
- Provider outage must not block reading.

## 10. Security review checklist for every task

Ask:

- Does this expose a new API route or privileged operation?
- Is user ownership verified server-side?
- Can an attacker change an ID to access another user?
- Is user input parsed, sanitized and bounded?
- Does this handle imported content or a URL/file path?
- Could this create XSS, path traversal, SSRF, command injection or unsafe deserialization?
- Does this touch credentials, tokens, cookies or secrets?
- Does the renderer gain a wider privilege than required?
- Could logs or telemetry contain private book content?
- Does AI transmit content without explicit consent?
- Does this make an external paid call?

If a material risk is present, add tests and document the mitigation before marking the task done.

## 11. Definition of done

A task is done only when:

- The requested workflow is implemented, not merely mocked.
- Acceptance criteria are mapped to tests or documented manual verification.
- Type/lint/build checks pass for affected packages.
- Existing behavior is not unintentionally broken.
- Error/loading/empty/offline states are handled.
- Authorization and privacy boundaries are verified.
- Relevant docs/contracts are updated.
- Database changes have a migration.
- No unresolved critical issue is hidden.
- Final report lists changed files, tests and limitations.

## 12. Prohibited agent behavior

- Do not invent product requirements to fill D-12/D-13.
- Do not broaden OAuth scopes for convenience.
- Do not introduce paid services or model endpoints without approval.
- Do not send book text to AI during background processing.
- Do not expose provider credentials in Vite/Electron renderer.
- Do not allow imported publication scripts unrestricted application access.
- Do not replace the modular monolith with microservices without approval.
- Do not introduce a dedicated queue until the documented need is demonstrated and the decision is reviewed.
- Do not skip backup/restore tests because the cloud provider claims backups are available.
- Do not mark an unsupported file format as supported solely because a parser opens one sample.

## 13. Agent task template

Use this template when preparing a substantial implementation task:

```text
Task:

Relevant product decisions:
Relevant technical decisions:
Relevant specifications:

Repository facts discovered:

Implementation plan:
1.
2.
3.

Data/API changes:
Security/privacy implications:
Platform impacts:
Migration/rollback approach:

Acceptance criteria:
- [ ]
- [ ]

Tests to run:
Known assumptions/open questions:

Do not change unrelated architecture or product scope.
```

## 14. Final implementation report template

```text
Implemented:

Requirement/decision IDs:

Files changed:

Data migrations:

Security/privacy review:

Tests executed:
- Command:
- Result:

Manual verification:

Known limitations:

Follow-up work:
```


---

<!-- Source document: 16_TRACEABILITY_MATRIX.md -->

# Lector — Requirements Traceability Matrix

**Version:** 1.0  
**Date:** 27 December 2026

This matrix links major product requirements to architecture documents and acceptance tests. It is a starting point for issue/epic creation. Detailed test case IDs should be added as the test suite is implemented.

| Requirement area | Product decision(s) | Design specification | Primary verification |
|---|---|---|---|
| General-purpose reading ecosystem | D-01, D-02 | 01, 02, 03 | End-to-end user workflows across library, reader, learning and discovery |
| Web and desktop shared core | D-03, D-24, D-42 | 02, 03, 12 | Shared package tests; web first; desktop parity tests |
| Offline reading | D-04, D-25, D-26 | 02, 03, 07 | Offline reopen/download/import tests |
| Broad format support | D-07, D-43, D-49 | 01, 06, 11 | Versioned regression corpus and capability matrix |
| Managed desktop imports | D-08 | 06, 07, 09 | Import copy/validation/original preservation tests |
| Annotations | D-11, D-25 | 04, 06, 07 | Anchor round-trip and conflict tests |
| Personalized home/navigation | D-19, D-20 | 01, 05 | Home/library E2E tests |
| Collections/status | D-10, D-21 | 01, 04, 05 | Multi-collection membership tests |
| Reader controls | D-09, D-22, D-23 | 06 | Format-specific UI/capability tests |
| AI context and consent | D-16, D-35, D-37 | 08, 09 | Network payload and consent tests |
| Vocabulary learning | D-17, D-45 | 01, 04, 05, 08 | Save/edit/sync vocabulary tests |
| Recommendations and reviews | D-18, D-46, D-51 | 01, 04, 05 | Interests, curated suggestion and private-review tests |
| Google Drive organization | D-28, D-30, D-31 | 03, 05, 09 | `drive.file` Picker import and folder lifecycle tests |
| Cross-device sync | D-32, D-52, D-58 | 04, 07 | Multi-device and conflict E2E tests |
| AI provider independence/free cost | D-33, D-34, D-71 | 08 | Allowlist, no-training and no-paid-fallback tests |
| Google sign-in | D-36, D-62 | 05, 09 | ID token verification and session tests |
| Security and deletion | D-38, D-39 | 04, 05, 09 | Authorization, revocation and resumable deletion tests |
| Responsiveness | D-40, D-47 | 02, 06, 11 | Benchmark suite and Core Web Vitals |
| Minimal telemetry | D-41 | 09, 10 | Log redaction tests |
| Data export | D-53, D-59 | 04, 05, 09 | Export archive content/format verification |
| Adult-only alpha | D-54, D-60, D-61, D-64, D-68 | 01, 09, 14 | Minimal attestation/terms checks; legal review |
| India-first alpha | D-66, D-69, D-70 | 01, 10, 14 | Launch policy and data-region review |
| Non-commercial alpha | D-55 | 01, 10, 14 | Hosting terms review before launch |
| Quotas/rate limits | D-56 | 05, 08, 10 | Rate-limit and abuse tests |
| Backup and recovery | D-57, D-63, D-67, D-72 | 10, 11 | Automated backup integrity and timed restoration drill |
| Full vertical slices | D-44, D-50, D-73 | 01, 11, 12 | Release checklist across every major product area |
| Common reader experience | D-29 and T-14–T-20 | 06 | Visual/interaction consistency and format-specific controls |
| Offline storage and sync | T-21–T-27 | 07 | Durable outbox, retry, eviction and conflict suite |
| Authentication/Drive | T-28–T-33, T-41 | 03, 05, 09 | Web GIS, desktop PKCE, token custody and revocation tests |
| AI backend | T-34–T-40 | 08 | Consent, privacy, free route, cache isolation and quotas |
| Security operations | T-42–T-47 | 09, 10 | Parser, IPC, authorization, logging and alert drills |
| Engineering quality | T-48–T-55 | 10, 11, 12 | CI gates, migration tests, OS matrix and recovery drills |

## Requirement change handling

When an issue is created, attach the relevant decision/requirement IDs. When a requirement changes, update this matrix and the acceptance criteria. A feature is not complete solely because the UI exists; its full workflow and verification must be traceable here.


---

<!-- Source document: 17_SOURCES_AND_REFERENCE_LINKS.md -->

# Lector — External Sources and Reference Links

**Reviewed:** 27 December 2026  
**Purpose:** Central index of official technical and policy sources used while preparing the PRD. Each link must be rechecked before implementation because external policies and APIs change.

## Architecture and framework references

- [Hono — Vercel deployment](https://hono.dev/docs/getting-started/vercel) — deployment integration and runtime setup.
- [Hono — Zod OpenAPI](https://hono.dev/examples/zod-openapi) — route schemas, runtime validation and OpenAPI generation.
- [Vite environment variables and modes](https://vite.dev/guide/env-and-mode) — client-exposed environment variable behavior; never place secrets in `VITE_` values.
- [Turborepo documentation](https://turborepo.com/docs) — workspace task graph and caching.

## Reader engines and format references

- [Readium Web repository](https://github.com/readium/web) — current project scope and maturity; currently described as work in progress with EPUB support.
- [epub.js repository](https://github.com/futurepress/epub.js/) — browser EPUB renderer; evaluate current v0.3 codebase and maintenance status.
- [PDF.js getting started](https://mozilla.github.io/pdf.js/getting_started/) — Core, Display and Viewer layers and custom viewer integration.
- [EPUB specification](https://www.w3.org/TR/epub-33/) — EPUB 3.3 publication standard and layout model.

## Browser storage references

- [MDN — StorageManager.persist()](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist) — persistent-storage request behavior.
- [MDN — Origin Private File System](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) — OPFS behavior and access model.
- [MDN — Storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) — browser storage limits and eviction considerations.
- [MDN — IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) — browser structured storage.

## Database and API references

- [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/) — single-document atomicity and multi-document transactions.
- [MongoDB `mongodump`](https://www.mongodb.com/docs/database-tools/mongodump/) — logical database export tool.
- [MongoDB `mongorestore`](https://www.mongodb.com/docs/database-tools/mongorestore/) — restore compatibility and behavior.
- [MongoDB Atlas security](https://www.mongodb.com/docs/atlas/security/) — network, authentication and encryption controls.
- [Mongoose documentation](https://mongoosejs.com/docs/) — ODM schema, query and model behavior.

## Google identity and Drive references

- [Google Identity Services — verify ID token server-side](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) — token verification, audience, issuer, expiry and stable `sub` identifier.
- [Google Drive API — choose scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) — least-privilege scopes and `drive.file` semantics.
- [Google Picker API](https://developers.google.com/workspace/drive/picker/guides/overview) — user-selected Drive files.
- [Google OAuth 2.0 for native apps](https://developers.google.com/identity/protocols/oauth2/native-app) — native-app authorization and redirect patterns; validate the exact desktop client configuration used by Lector.
- [Google OAuth 2.0 web-server applications](https://developers.google.com/identity/protocols/oauth2/web-server) — authorization-code exchange and refresh-token handling.

## Electron security and credentials

- [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security/) — context isolation, sandbox, CSP, navigation and IPC guidance.
- [Electron safeStorage API](https://www.electronjs.org/docs/latest/api/safe-storage/) — operating-system-backed credential storage and Linux backend behavior.

## AI provider references

- [OpenRouter provider logging and data policies](https://openrouter.ai/docs/guides/privacy/provider-logging) — provider-level retention/training policy metadata.
- [OpenRouter Zero Data Retention](https://openrouter.ai/docs/guides/features/zdr) — distinguish ZDR from safety retention.
- [OpenRouter FAQ](https://openrouter.ai/docs/faq) — free-model quotas and request limits; recheck before launch.
- [OpenRouter pricing](https://openrouter.ai/pricing/) — current free plan capabilities, including data-policy routing availability.
- [OpenRouter model catalogue](https://openrouter.ai/models) — model and provider endpoint verification.

## Hosting and backup references

- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby) — current usage limits and plan features.
- [Vercel Terms of Service](https://vercel.com/legal/terms) — Hobby plan personal/non-commercial use condition.
- [Vercel limits](https://vercel.com/docs/limits) — function and deployment limits.
- [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs) — scheduling behavior and plan constraints; check current successor/recommendation in product docs before implementation.
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/) — free allowances, request charges and storage pricing.

## Testing and secure engineering references

- [Vitest documentation](https://vitest.dev/guide/) — TypeScript/JavaScript test runner.
- [Playwright documentation](https://playwright.dev/docs/intro) — browser E2E testing.
- [GitHub Actions documentation](https://docs.github.com/en/actions) — CI workflows and platform matrix.
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) — upload validation and archive/file safety.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) — ownership checks and deny-by-default authorization.
- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) — exclude credentials and sensitive content from logs.
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) — secure session lifecycle.

## Use of sources

These references support technical design, not legal certification or an assurance that a free tier is suitable for all future usage. Verify exact library versions, provider terms, OAuth policy, region availability, free quotas and commercial-use conditions at the moment of implementation and release.
