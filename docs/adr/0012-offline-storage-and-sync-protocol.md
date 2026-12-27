# ADR 0012: Offline Storage and Synchronization Protocol

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-25`, `D-32`, `D-40`, `D-52`, `D-58`, `T-10`, `T-13`, `T-21`, `T-24`, `T-25`, `T-26`, `T-27`, `R-05`, `R-06`, `R-07`, `R-08`, `R-28`

## Context

Phase 4 delivers local-first offline reading and cross-device synchronization for Lector web while keeping platform-agnostic ports in `@lector/application` for future desktop adapters (`R-28`). Key constraints:

- Offline mutations must survive forced tab/browser closes without losing queued operations (`R-07`).
- Lost HTTP acknowledgments must never duplicate entities or silently overwrite concurrent edits (`R-07`, `R-08`).
- Browser storage eviction must never destroy canonical metadata, annotations, vocabulary, or reading progress (`R-05`).
- Web Background Sync is unreliable across browsers; foreground triggers are mandatory (`R-06`).
- **Gate 0 A2 invariant**: no `POST /api/v1/sync/ack` endpoint. Clients persist pull cursors strictly after local IndexedDB apply commits.

## Decision

### 1. Closed 9-Entity Sync Enum

```ts
export const SYNC_ENTITY_TYPES = [
  "book",
  "book_preferences",
  "collection",
  "collection_membership",
  "reading_progress",
  "annotation",
  "vocabulary_entry",
  "reading_goal",
  "reading_session",
] as const;
```

- `reading_session` is included so offline reading time is queued and never silently dropped (append/upsert by `(ownerId, publicId)`, server-validated duration cap; no delete or conflict UI).
- `annotation` and `vocabulary_entry` use full `revision` optimistic concurrency, `deletedAt` tombstones, and `sync_conflicts` preservation on stale `baseRevision`.
- `reading_progress` and `reading_goal` use latest-accepted server policy with `revision` (no conflict modal).
- `book` and `collection` support idempotent `create | update | delete` with additive optional `deletedAt?: Date | null` and `revision?: number` (default `1`).
- `book_preferences` and `collection_membership` support idempotent upsert/delete.

### 2. Unified `SyncOperation` Envelope (`packages/sync-core`)

Replaces the unused stub `OutboxOperation`. Each queued mutation carries:

- `operationId` (client UUID v4; **never regenerated on retry**), `deviceId` (stable per-profile UUID in `sync_meta`), `sequence` (monotonic per-`(accountId, deviceId)` int >= 1).
- `entityType`, `entityPublicId`, `operationType` (`"create" | "update" | "delete" | "checkpoint"`), `baseRevision?: number | null`, `payload`, `createdAt` (informational ISO-8601).
- Local delivery state: `status` (`"pending" | "in_flight" | "acknowledged" | "conflict" | "failed_permanent"`), `retryCount`, `lastAttemptAt?`, `nextRetryAt?`, `errorCode?`.

### 3. Per-Account IndexedDB Storage (`packages/platform-web`)

- Zero-dependency typed wrapper around native `indexedDB` (no runtime `idb` dependency); `fake-indexeddb` is used in `devDependencies` for Node unit tests.
- Database name is scoped per account: `lector_v1_${encodeURIComponent(accountId)}`. Account switches close the previous handle and open the new DB so pending ops from Account A never leak or upload under Account B.
- v1 object stores: `books`, `book_preferences`, `collections`, `collection_memberships`, `reading_progress`, `annotations`, `vocabulary_entries`, `reading_sessions`, `reading_goals`, `outbox`, `conflicts`, `downloads`, and `sync_meta`.
- **Atomic entity + outbox writes**: mutations execute in a single `readwrite` transaction across `[entityStore, "outbox", "sync_meta"]`, incrementing `lastSequence` and writing both the entity record and its `pending` `SyncOperation`. Any abort or error rolls back the entire transaction.

### 4. OPFS Binary Lifecycle & Eviction Recovery

- Store binaries under validated internal IDs only (`lector/books/<bookPublicId>.bin`, `lector/tmp/<bookPublicId>.<transferId>.part`); never store raw user filenames or paths.
- Download/import flow:
  1. Pre-flight `navigator.storage.estimate()`; block start if available quota < `expectedBytes + 5 MiB` safety margin and surface `lowStorage`.
  2. Stream bytes to the temp file with progress tracking and `AbortSignal` support.
  3. Validate byte length, SHA-256 (`crypto.subtle.digest`), and injected format validator (`validateImportFile` wired in `apps/web`).
  4. Atomic promote (`FileSystemFileHandle.move()` when supported; otherwise copy, verify, unlink). Failed validation never overwrites an existing valid binary.
  5. Commit IDB `downloads` metadata (`offlineState: "downloaded"`, `sha256`, `sizeBytes`, `verifiedAt`).
  6. Remove temp file in `finally`.
- Offline states: `"downloaded" | "downloading" | "partial" | "evicted" | "missing" | "failed"`.
- Call `navigator.storage.persist()` on first offline save or explicit user action; expose `persisted: boolean | "unsupported"`.
- On `NotFoundError` for a book marked `"downloaded"`, transition state to `"evicted"` while preserving all metadata, annotations, vocabulary, and progress, and prompt to re-select or re-download.
- If OPFS is unavailable, degrade cleanly to in-memory `SessionFileStore` with an explicit offline-binary-unavailable status.

### 5. Server Persistence & Retention (`migration 0004_sync_indexes`)

Keep migrations `0001`–`0003` untouched. Add:

- `sync_receipts`: unique `(ownerId, operationId)` and TTL `expiresAt = completedAt + 90d` (`expireAfterSeconds: 0`) for idempotent push deduplication and `E11000` race handling.
- `sync_conflicts`: unique `(ownerId, conflictId)`, query indexes on `(ownerId, status, createdAt desc)` and `(ownerId, entityType, entityPublicId, status)`, and sparse TTL `expiresAt = resolvedAt + 180d` **only once resolved** (open conflicts never expire).
- Soft-delete tombstones retained for at least `180d` before compaction.
- Minimal missing pull indexes on `book_preferences`, `collection_memberships`, `reading_progress`, `reading_goals`, and `reading_sessions`.
- Additive optional `deletedAt: Date | null` and `revision: number` (default `1`) on `books` and `collections`.

### 6. Sync API & Opaque Per-Entity Watermark Pull Cursor

All `/api/v1/sync/*` endpoints require an active session, enforce `ownerId === actor.userId`, require double-submit CSRF on `POST` routes, and are covered by the app `onError` scope. **No `POST /api/v1/sync/ack` endpoint exists.**

| Method | Path | Behavior |
| --- | --- | --- |
| `POST` | `/api/v1/sync/push` | Max `50` ops/batch, `1 MiB` body. Per-op validation; checks `sync_receipts` first (and catches `E11000`) to return cached `duplicate` outcomes. |
| `GET` | `/api/v1/sync/pull?cursor=&limit=` | Default `limit=50`, max `100`. Returns `{ changes, nextCursor, hasMore, serverTime }` including soft-delete tombstones. Client persists `nextCursor` only after local IDB apply commits. |
| `GET` | `/api/v1/sync/status` | Returns `{ serverTime, openConflictCount, lastAppliedAt, serverSchemaVersion }`. |
| `GET` | `/api/v1/sync/conflicts?status=open&cursor=&limit=` | Paginated `sync_conflicts` for the authenticated user. |
| `POST` | `/api/v1/sync/conflicts/:conflictId/resolve` | Idempotent via `sync_receipts`. Supports `keep_server`, `keep_device`, `manual_merge` with `expectedServerRevision` check (`409` with fresh snapshot on mismatch). |

- **Pull cursor**: opaque base64url JSON **per-entity watermark map** (`{ v: 1, watermarks: { [entityType]?: { ts: ISO, id: string } } }`). Server reads `limit + 1` per entity ascending by `(updatedAt, id)`, merges sorted by `(updatedAt, entityType, id)`, returns first `limit`, and advances watermarks strictly for returned items. Missing watermarks default to `1970-01-01T00:00:00.000Z`.

### 7. Field-Aware Conflict Policy

- **Reading progress**: latest accepted wins; same `sourceDeviceId` with older `sequence` is an idempotent no-op; cross-device uses server `receivedAt` with deterministic tie-break `(min(clientTs, serverNow + 5m), sequence, bookId)`.
- **Independent annotations / vocabulary**: client UUID `publicId` ensures concurrent creates merge as distinct records.
- **Concurrent same-note edit (`annotation` / `vocabulary_entry`)**: `op.baseRevision === existing.revision` applies and increments `revision`; mismatch (including edit vs tombstone) never overwrites and writes `sync_conflicts` with full `serverSnapshot` + `clientPayload` plus a `conflict` receipt.
- **Deletions**: soft-delete tombstones (`deletedAt = serverNow`, `revision + 1`).

### 8. Foreground Sync Triggers, Auth Expiry & Logout Safety

- Mandatory foreground triggers: session ready, `window.online`, `window.focus`, `document.visibilitychange` (`visible`), debounced post-mutation (`1500ms` progress / `500ms` notes), periodic checkpoint (`60s` while visible + online), and explicit **Sync now**. Service Worker Background Sync is deferred/optional.
- Backoff: bounded exponential backoff with jitter: `min(60_000, 1_000 * 2^min(retryCount, 6)) * [0.75..1.25]`.
- **`401` / `UNAUTHENTICATED`**: pause coordinator (`pausedReason = "auth_expired"`), revert `in_flight` ops to `pending` without incrementing `retryCount`, preserve outbox in `lector_v1_<accountId>`, and resume after re-authenticating as the same account.
- **Logout / account switch**: if `outbox.countPending() > 0`, show a warning dialog confirming unsynced changes remain saved locally for that account. On confirm, abort active sync, close the IDB handle, and reset UI sync state.

## Alternatives

- **Using `idb` wrapper library**: Rejected. Zero-dep native wrapper avoids runtime supply-chain risk and gives full control over multi-store atomic transactions.
- **Single `{ updatedAt, publicId }` pull cursor or global `change_log` collection**: Rejected. Single cursor is vulnerable to cross-collection ties/clock skew; a `change_log` adds write amplification (`T-13`).
- **`POST /api/v1/sync/ack` endpoint**: Rejected per Gate 0 A2. Server receipts already guarantee push idempotency and client-persisted cursors after IDB commit make pull acknowledgment redundant.
- **Last-write-wins for annotations/vocabulary**: Rejected. Violates `D-58` and risks silent note loss (`R-08`).
- **Wiping local IndexedDB on logout**: Rejected. Would silently destroy unsynced offline work.

## Consequences

- Offline notes/highlights survive forced reloads and restarts with atomic entity+outbox durability.
- Retries after dropped responses never duplicate records; concurrent same-note edits are preserved for explicit user resolution.
- Per-account DB names prevent cross-account data leaks while preserving pending work across auth expiry and logout.
- Retention windows (`90d` receipts, `180d` resolved conflicts, `180d` tombstones) require pre-alpha tuning review.
- Existing library read queries must filter out tombstoned `books`/`collections` (`deletedAt: null`) when soft-delete fields are introduced in Wave 2.

## Revisit trigger

Revisit when tuning retention TTLs before public alpha, adding server-side device registration/revocation, implementing Phase 9 Electron storage adapters (`R-28`), or enabling optional Service Worker Background Sync.
