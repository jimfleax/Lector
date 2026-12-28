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

Success responses MUST use the stable `{ data }` envelope (or `{ data, meta }` for list/paginated/action endpoints):

```json
{
  "data": {},
  "meta": {
    "requestId": "uuid",
    "nextCursor": null
  }
}
```

Single-resource endpoints return `{ "data": { ... } }` with optional `meta` when metadata (such as `requestId`) is included. Do not return unwrapped resource objects on some routes and wrapped envelopes on others.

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
| POST | `/auth/google/desktop-exchange` | Exchange desktop system-browser OAuth code + PKCE `codeVerifier` for a Lector session *(contract defined; live route gated on Desktop OAuth client registration)* |
| POST | `/auth/session/refresh` | Rotate or refresh Lector session where applicable |
| POST | `/auth/logout` | Revoke current session |
| GET | `/auth/session` | Return current session/user summary |
| GET | `/users/me` | Read current user profile |
| PATCH | `/users/me` | Update allowed profile/preferences |
| DELETE | `/users/me` | Begin account deletion workflow (returns `deletionResumeToken`, backup-retention disclosure, and local cleanup guidance) |
| GET | `/users/me/deletion` | Retrieve account deletion job status (authenticated session or single-purpose resume token) |
| POST | `/users/me/deletion/resume` | Resume a failed or incomplete account deletion job idempotently (authenticated session or single-purpose resume token) |
| POST | `/users/me/export` | Stream a `fflate` ZIP data export and record `export_jobs` metadata (excludes commercial binaries by default) |
| GET | `/users/me/export` | Retrieve data export job history and metadata |
| GET | `/users/me/privacy` | Read canonical privacy settings (with safe defaults for missing keys) |
| PATCH | `/users/me/privacy` | Update canonical privacy settings |

The identity endpoint MUST verify the token on the server, including signature, issuer, audience and expiry. Use Google's stable `sub` claim to identify the external account. See [Google ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

**Desktop OAuth exchange contract (`POST /api/v1/auth/google/desktop-exchange`):** Accepts `{ code, codeVerifier, redirectUri, state, deviceName? }` (see `DesktopGoogleExchangeRequestSchema` in `@lector/contracts`). Enforces PKCE `S256` with `codeVerifier` length `43..128`, a single-use `state`, and a strict loopback-only `redirectUri` (`http://127.0.0.1:<port>/...` or `http://[::1]:<port>/...`). Live backend route activation is gated on registering a Google Desktop OAuth client (`ADR 0017`, `T-32`, `R-09`).

### 3.2 Google Drive

| Method | Path | Purpose |
|---|---|---|
| POST | `/integrations/google-drive/connect` | Begin/complete Drive authorization exchange |
| GET | `/integrations/google-drive/status` | Return connection status and non-secret scopes |
| POST | `/integrations/google-drive/folder/ensure` | Ensure Lector-managed folder structure exists |
| POST | `/integrations/google-drive/imports` | Register an explicitly selected Picker file |
| POST | `/integrations/google-drive/books/:bookId/download-ticket` | Create controlled download operation/ticket |
| GET | `/integrations/google-drive/downloads/{ticket}` | Stream a Drive-backed book binary using a signed ticket (max 50 MiB, `no-store` / `nosniff`) |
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
| GET | `/books/{bookId}/preferences` | Get per-book reader preferences |
| PUT | `/books/{bookId}/preferences` | Upsert per-book reader preferences |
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
| GET | `/annotations` | List annotations across books for the authenticated user (paginated) |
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
| GET | `/discover/suggestions` | Retrieve curated suggestions filtered by interests (delegates internally to Open Catalog suggestions per `ADR 0018`) |
| GET | `/books/:bookId/review` | Get private rating/review |
| PUT | `/books/:bookId/review` | Create/update private rating/review |

No public review feed is implied by these endpoints.

### 3.7 Synchronization

| Method | Path | Purpose |
|---|---|---|
| POST | `/sync/push` | Submit a bounded batch of durable operations |
| GET | `/sync/pull` | Fetch changes after cursor (client persists cursor after local apply; no server ack step) |
| GET | `/sync/status` | Return pending/cursor/conflict summary |
| GET | `/sync/conflicts` | List unresolved conflict records for the authenticated user |
| POST | `/sync/conflicts/:conflictId/resolve` | Resolve a conflict by creating a new mutation against the current server revision |

The protocol is specified in [07_OFFLINE_SYNC_SPEC.md](./07_OFFLINE_SYNC_SPEC.md). Push must be safe to retry. Batch limits are required to avoid serverless timeouts and memory pressure. Conflict resolution must not silently overwrite a newer server revision; it creates a new mutation against the current server revision.

### 3.8 AI

| Method | Path | Purpose |
|---|---|---|
| POST | `/ai/requests` | Execute one explicitly requested AI task (`define`, `explain`, `translate`, `summarize`) |
| GET | `/ai/usage` | Read current user task quotas and availability |
| GET | `/ai/capabilities` | Return currently available tasks, input limits, and explicit free-tier `disclosureWarnings` without revealing secrets |

Request body includes task (`define` | `explain` | `translate` | `summarize`), selected text (`define <= 120`, `explain <= 1500`, `translate <= 1500`, `summarize <= 6000`), optional limited context (`contextBefore <= 400`, `contextAfter <= 400`, combined `<= 6800`), source language, target language (required for `translate`), consent payload/version (`2026-12-v1`), and a request UUID. Do not trust client-supplied model IDs or provider route; backend selects from the verified direct Gemini → Mistral → Cloudflare Workers AI waterfall (with `gemini-3.5-flash-lite` promoted first for `summarize`/`explain` inputs `>= 1200` chars).

Responses include `cacheScope` (`shared_public` for bare `define` only; `user_private` for `explain`, `translate`, `summarize`, and contextual `define`), optional `cacheTier` (`client_idb` | `server_shared` | `server_private` | `none`), `cacheHit`, `modelId`, `providerSlug`, and `retentionClass`. `GET /ai/capabilities` surfaces `disclosureWarnings` for per-request consent UI stating that unpaid free-tier providers may retain or use submitted snippets to improve services.

### 3.9 Operations and health

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Legacy health alias (deprecated; prefer `/health/live` or `/health/ready`) |
| GET | `/health/live` | Process/function is running |
| GET | `/health/ready` | Required dependencies are reachable (with safe timeout) |
| POST | `TBD` (internal/scheduled route) | Start backup/export task with authenticated scheduler secret |
| GET | `TBD` (restricted admin route) | Read operational status where an admin capability is approved |

Do not expose database connection details, environment variables or verbose stack traces in health responses.

### 3.10 Open Catalog (`18_OPEN_CATALOG_PRD.md`, `ADR 0018`)

All endpoints require an authenticated active adult-attested Lector session (CSRF enforced on `POST /import`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/catalog/suggestions` | Return filtered, interest-aware open-catalog suggestions from `catalog_entries` (zero live upstream calls) |
| GET | `/catalog/search` | Bounded, cached federated search across enabled Tier 1 open catalogs with deduplication and partial degradation (`sourcesStatus[]`) |
| GET | `/catalog/items/:catalogId/download` | Deliver an enabled, verified asset via `mode=stream` (50 MB cap; `413` with `manifest` hint) or `mode=manifest` (100 MB cap) |
| POST | `/catalog/items/:catalogId/import` | Idempotently register a validated catalog book in `books` with `sourceType: "open_catalog"` and `catalogProvenance` (`operationId` dedupe) |

Supported Alpha formats are gated by the Format Capability Matrix (`epub`, `pdf`, `txt`, `html`); unsupported formats return `415 CATALOG_FORMAT_UNSUPPORTED`. Catalog error codes (`CATALOG_INVALID_FILTER`, `CATALOG_RIGHTS_RESTRICTED`, `CATALOG_HOST_BLOCKED`, `CATALOG_ITEM_NOT_FOUND`, `CATALOG_IMPORT_CONFLICT`, `CATALOG_FILE_TOO_LARGE`, `CATALOG_FORMAT_UNSUPPORTED`, `CATALOG_RATE_LIMITED`, `CATALOG_UPSTREAM_UNAVAILABLE`, `CATALOG_UPSTREAM_TIMEOUT`) are included in `ErrorCodeSchema`.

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
