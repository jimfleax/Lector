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
| EPUB | `foliate-js@1.0.1` ([ADR 0009](./adr/0009-epub-engine-readium-web.md)) | Confirmed |
| PDF | Mozilla PDF.js with custom Lector UI | Confirmed |
| Browser metadata | IndexedDB | Confirmed |
| Browser book files | OPFS | Confirmed |
| Desktop books | Dedicated managed directory | Confirmed |
| Cloud book read | Fully download before reading | Confirmed |
| Sync | Background, platform-specific scheduler | Confirmed |
| AI | Backend-only via provider adapter; direct Gemini → Mistral → Cloudflare Workers AI waterfall ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)) | Confirmed |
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
- Free-tier endpoints follow the approved `disclosed_free_tier` policy ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)): mandatory per-request `disclosureWarning` + explicit consent dialog (zero silent sends, zero full-book uploads, `tools: []`, no paid fallback); do not claim Zero Data Retention.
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
- Infrastructure packages contain Mongoose models/repositories, Google clients, direct AI provider adapters and platform storage implementations.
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
- `foliate-js@1.0.1` is the accepted EPUB engine ([ADR 0009](./adr/0009-epub-engine-readium-web.md)), superseding the initial Readium Web vs `epub.js` bake-off note.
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

The authoritative technical decision register is `13_DECISION_LOG.md`. T-14 (EPUB engine) is accepted as `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md). Mongoose is the recommended ODM implementation, not an irreversible product requirement. Exact providers, quotas, hosting plan fit and reader library versions must be verified at implementation time.
