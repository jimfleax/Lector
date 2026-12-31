# ADR 0015: Phase 7 Data Export, Curated Discovery Catalog, and Resumable Account Deletion

- **Status**: Accepted
- **Date**: 2026-12-28
- **Linked D/T/R IDs**: `D-39`, `D-46`, `D-51`, `D-53`, `D-59`, `T-12`, `T-13`, `R-26`

## Context

Phase 7 completes Lector's core product vertical slices:

- Curated discovery and interest personalization without external catalog APIs (`D-46`, `D-51`).
- Private per-user, per-book ratings and written reviews (`D-51`).
- Detailed reading activity breakdowns and goals.
- User data export (`D-53`, `D-59`) on serverless infrastructure without object storage provisioned.
- Resumable, safe account deletion (`R-26`, `D-39`) without a background daemon (`T-12`).
- Canonical privacy preference management backward-compatible with existing `users.preferences.privacy` documents.

## Decision

### 1. Export ZIP Delivery — Serverless Streamed `fflate` ZIP + `export_jobs` Metadata

- `POST /api/v1/users/me/export` streams a ZIP archive built with `fflate` directly in the API response (`Content-Type: application/zip`, `Content-Disposition: attachment`, `X-Export-Job-Id`, `X-Content-Type-Options: nosniff`).
- MongoDB collection `export_jobs` stores metadata and status only (`publicId`, `ownerId`, `state`, `counts`, `byteSize`, `excludesCommercialBinaries: true`, `createdAt`, `completedAt`, `errorCode`). No archive binary blobs are stored in MongoDB or R2.
- Commercial book binaries are **excluded by default** (`D-53`, `D-59`).
- Archive contents: JSON snapshots (`profile`, `books`, `collections`, `progress`, `annotations`, `vocabulary`, `reviews`, `goals`, `sessions`), CSV stats (`reading-activity.csv`, `daily-summary.csv`), Markdown and HTML notes (`notes/*.md`, `notes/*.html`), `README.md`, and `manifest.json`.
- Bounded row caps (`EXPORT_LIMITS`) and streaming chunks keep memory and execution within serverless limits.
- Security hardening: CSV cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are neutralized with a leading `'`; all user-supplied text rendered into `.html` exports is strictly HTML-escaped.

### 2. Curated Discovery Catalog — Versioned In-Repo Static Seed

- Curated discovery metadata lives in `config/discovery-catalog.json` (versioned in-repo).
- Contains only reading interest taxonomy (`id`, `label`, `category`) and classic/public-domain book metadata (`id`, `title`, `authors`, `summary`, `language`, `format`, `interestIds`, `publicDomain`, optional safe `https://` source URL).
- Zero external catalog API calls (`D-46`, `D-51`), zero scraping, zero copyrighted text or cover images.
- `users.interests` stores taxonomy IDs only. Catalog entries are validated by pure domain/Zod schemas and tested in CI.

### 3. Resumable Account Deletion (`R-26`) — MongoDB `deletion_jobs` State Machine

- Account deletion runs as an idempotent, monotonic step state machine in MongoDB `deletion_jobs` with **no background daemon** (`T-12`):
  1. `sessions`
  2. `ai_private_cache`
  3. `sync_state`
  4. `drive_managed_files` (**SKIPPED unless explicit separate `confirmDeleteManagedDriveFiles: true` is provided**; runs before `drive_revoke` and `user_data` so Drive credentials and managed book file IDs are still available)
  5. `drive_revoke`
  6. `user_data`
  7. `identity_and_user`
- Starting deletion (`DELETE /api/v1/users/me`) immediately marks `users.status = "deleting"` to block normal writes, AI, and sync.
- Each step transitions `pending → in_progress → completed | failed | skipped` and tracks `{ attempts, lastErrorCode, completedAt }` so failed steps are safely retryable.
- Because step 1 (`sessions`) revokes live app sessions, `DELETE /api/v1/users/me` returns a short-lived, single-purpose `deletionResumeToken` (stored **hashed** in `deletion_jobs`, never raw) scoped strictly to `GET /api/v1/users/me/deletion` and `POST /api/v1/users/me/deletion/resume`.
- API responses include an explicit backup-retention disclosure (`BACKUP_RETENTION_DISCLOSURE`) and client instructions to wipe local IndexedDB/OPFS while preserving user-imported desktop/local original files.

## Alternatives Considered

- **Async R2 export bucket + signed URLs:** Rejected; R2 is not provisioned, violates zero-budget alpha constraints, and adds unnecessary infrastructure.
- **External book catalog APIs (Open Library, Google Books, etc.):** Rejected per `D-46`/`D-51` due to network dependency, latency, TOS, and cost risks.
- **Single-request MongoDB deletion transaction:** Rejected; fails mid-flight on remote Google Drive revocation/network errors and cannot guarantee resumability (`T-13`, `R-26`).
- **Background worker/daemon for deletion retries:** Rejected per `T-12` serverless deployment model.

## Consequences

- Exports require zero additional cloud storage and protect against CSV formula injection and HTML XSS.
- Discovery works offline and deterministically with zero external API keys or rate limits.
- Partial deletion failures never restore normal user access and can be safely resumed via hashed token.
- Existing `users.preferences.privacy` records remain backward-compatible because missing canonical keys resolve to safe defaults.

## Revisit Trigger

- User export sizes routinely exceed serverless memory/timeout limits (revisit async R2 + signed URL path).
- Product decision to add external licensed catalog partnerships or automated scheduled deletion workers.
- Changes to MongoDB backup retention window requiring an update to `BACKUP_RETENTION_DISCLOSURE`.
