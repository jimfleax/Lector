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
- Client persists the new cursor only after the corresponding changes are safely applied locally. (No server `/sync/ack` endpoint is used; cursor persistence is client-side.)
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

Resolution creates a new mutation against the current server revision (via `POST /sync/conflicts/:conflictId/resolve` in [05_API_SPECIFICATION.md](./05_API_SPECIFICATION.md); unresolved conflicts are listed via `GET /sync/conflicts`). Preserve conflict history for a bounded, documented interval.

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
