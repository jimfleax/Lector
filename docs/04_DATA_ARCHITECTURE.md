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

Purpose: server-managed application session lifecycle.

Suggested fields: session public ID, hashed session token (unique), user ID, platform, issued/last-used/expiry/revocation timestamps, session version and limited device label. Store only what is needed for lifecycle and security; never store raw bearer tokens.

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
  status: string;                // constrained built-in reading status enum; define in Zod/domain contract
  sourceType?: "upload" | "drive_picker" | "open_catalog"; // additive per ADR 0018
  catalogProvenance?: {
    catalogId: string;
    source: "gutenberg" | "doab" | "openlibrary_ia" | "wikisource" | "arxiv";
    externalId: string;
    assetId: string;
    licenseStatus: "public_domain" | "open_access";
    attributionUrl: string;
    originalFilename: string;
    sha256: string;
    importedAt: string;          // ISO-8601
  };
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

Purpose: user-saved words/phrases and their learning metadata. Fields may include owner ID, book ID, public UUID, term, normalized term, language, optional context snippet, user note, AI definition, source annotation ID, review status, timestamps, `deletedAt` tombstone and `revision` (required for offline synchronization per `02_TECHNICAL_PRD.md` and `07_OFFLINE_SYNC_SPEC.md`). Vocabulary entries grow independently and should not be embedded in the user document.

### 3.11 `reviews`

Purpose: private rating and optional written review per user/book. Unique index `(ownerId, bookId)`. Do not expose reviews publicly in the initial product.

### 3.12 `ai_cache`

Purpose: response cache with explicit privacy class.

Suggested fields: cache key, scope (`shared_public` or `user_private`), optional owner ID, task, language, model ID, prompt version, normalized input hash, response payload, createdAt, expiresAt and policy version.

Shared entries are allowed only for context-independent generic outputs, such as a general word definition without personal passage context. Explanations, translations or simplifications derived from selected book passages must be user-scoped or uncached. Use a TTL index for expiry, but do not assume deletion occurs at an exact second.

### 3.12a `ai_usage`

Purpose: per-bucket AI rate-limit and usage counters (migration `0006_ai_indexes.ts`).

Fields (`packages/persistence/src/models/ai-usage.model.ts`):

- `_id`: `ObjectId`
- `bucketKey`: `string` (required, max 256)
- `requestCount`: `number` (required, default `0`, min `0`)
- `tokenCount`: `number` (required, default `0`, min `0`)
- `cacheHitCount`: `number` (required, default `0`, min `0`)
- `expiresAt`: `Date` (required; TTL index)

Indexes: unique `{ bucketKey: 1 }` (`uniq_ai_usage_bucket_key`); TTL `{ expiresAt: 1 }` with `expireAfterSeconds: 0` (`ttl_ai_usage_expires_at`).

### 3.13 `sync_receipts` / idempotency records

Purpose: prevent duplicate server-side application when clients retry operations.

Unique key: `(ownerId, operationId)`. Store operation type, result resource ID, completion timestamp, status and limited response metadata. Retain records long enough to cover realistic offline retry windows. Define a retention/compaction policy before launch.

### 3.13a `sync_conflicts`

Purpose: preserve conflicting offline annotation and vocabulary edits for explicit user resolution (migration `0004_sync_indexes.ts`).

Fields (`packages/persistence/src/models/sync-conflict.model.ts`):

- `_id`: `ObjectId`
- `conflictId`: `string` (required, max 128)
- `ownerId`: `string` (required, max 128)
- `entityType`: `"annotation" | "vocabulary_entry"` (required)
- `entityPublicId`: `string` (required, max 256)
- `status`: `"open" | "resolved"` (required, default `"open"`)
- `serverSnapshot`: `Record<string, unknown>` (required, default `{}`)
- `clientPayload`: `Record<string, unknown>` (required, default `{}`)
- `serverRevision`: `number` (required, min `0`)
- `baseRevision`: `number | null` (optional, min `0`, default `null`)
- `deviceId`: `string | null` (optional, max 128, default `null`)
- `createdAt`: `Date` (required)
- `resolvedAt`: `Date | null` (optional, default `null`)
- `resolution`: `SyncConflictResolutionChoice | null` (optional, default `null`)
- `expiresAt`: `Date | null` (optional, default `null`; unset/null for open conflicts so TTL never expires unresolved conflicts; resolved conflicts expire after 90 days)
- `schemaVersion`: `number` (required, default `1`)

Indexes: unique `{ ownerId: 1, conflictId: 1 }` (`uniq_sync_conflicts_owner_conflict_id`); `{ ownerId: 1, status: 1, createdAt: -1 }` (`idx_sync_conflicts_owner_status_created`); `{ ownerId: 1, entityType: 1, entityPublicId: 1 }` (`idx_sync_conflicts_owner_entity`); TTL `{ expiresAt: 1 }` with `expireAfterSeconds: 0` (`ttl_sync_conflicts_expires_at`).

### 3.8a `reading_goals`

Purpose: per-user reading targets and timezone settings (migration `0003_annotations_vocab_activity_indexes.ts`).

Fields (`packages/persistence/src/models/reading-goal.model.ts`):

- `_id`: `ObjectId`
- `ownerId`: `string` (required, max 128)
- `dailyTargetMinutes`: `number` (optional, min `1`)
- `weeklyTargetMinutes`: `number` (optional, min `1`)
- `dailyTargetPages`: `number` (optional, min `1`)
- `weeklyTargetPages`: `number` (optional, min `1`)
- `timezone`: `string` (optional, max 64)
- `updatedAt`: `Date` (required)
- `revision`: `number` (required, min `0`, default `1`)
- `schemaVersion`: `number` (required, default `1`)

Indexes: unique `{ ownerId: 1 }` (`uniq_reading_goals_owner`).

### 3.14 `deletion_jobs`

Purpose: resumable account deletion workflow. Store account ID, lifecycle state, step status, retry metadata, hashed single-purpose `deletionResumeToken`, and completion time. Avoid storing unnecessary user content in the job record.

### 3.14a `export_jobs`

Purpose: metadata/status record for serverless streamed `fflate` ZIP user data exports (ADR `0015`). No archive binary blobs are stored in MongoDB or object storage.

Suggested fields: `_id`, `publicId` (UUID), `ownerId`, `state` (`pending` | `streaming` | `completed` | `failed`), `counts` (per-section exported row counts), `byteSize` (optional final archive byte size), `excludesCommercialBinaries: true` (`D-53`, `D-59`), `includeAiHistory`, `createdAt`, `completedAt`, `errorCode`. Indexes: `(ownerId, createdAt desc)` and unique `(ownerId, publicId)`.

### 3.15 `migration_history`

Purpose: record applied database migration IDs, checksum, start/end time, result and operator/deployment reference. Prevent concurrent migration execution using a lease/lock mechanism appropriate to the deployment environment.

### 3.15a `migration_locks`

Purpose: lease/lock collection preventing concurrent database migration execution (migration `0001_identity_indexes.ts`).

Fields (`packages/persistence/src/models/migration-lock.model.ts`):

- `_id`: `ObjectId`
- `lockId`: `string` (required, unique, indexed)
- `ownerId`: `string` (required)
- `acquiredAt`: `Date` (required)
- `expiresAt`: `Date` (required)

Indexes: unique `{ lockId: 1 }`.

### 3.16 Open Catalog collections (`18_OPEN_CATALOG_PRD.md`, `ADR 0018`)

MongoDB holds metadata, query caches, and provider rate-limit/circuit-breaker state only — **never** third-party ebook binaries.

- **`catalog_entries`**: Seeded offline catalog records (Atlas M0 seed from `config/discovery-catalog.json` + offline `tooling/scripts/ingest-gutenberg-catalog.ts`) and ephemeral resolved search entries referenced by downloads. Key fields: `catalogId` (unique), `(source, externalId)` (unique), `title`, `normalizedTitle`, `authors[]`, `languages[]`, `subjects[]`, `publicationYear`, `licenseStatus`, `attributionUrl`, `assets[]`, `dedupeKey`, `popularityScore`, `seedVersion`, `verifiedAt`, nullable `expiresAt` (TTL applies only when set).
- **`catalog_query_cache`**: Short-lived normalized cache for `GET /api/v1/catalog/search`. Key fields: `cacheKey` (SHA-256, unique), `payload` (normalized IDs + `sourcesStatus`), `createdAt`, `expiresAt` (TTL 15–60 min).
- **`catalog_provider_state`**: Serverless-safe rate limiting and circuit-breaker state. Key fields: `provider` (unique), `windowStart`, `requestCount`, `consecutiveFailures`, `circuitState` (`closed | open | half_open`), `openUntil`, `lastDumpChecksum`, `lastSyncedAt`.

## 4. Indexing guidance

Indexes must be derived from actual endpoint queries and measured explain plans. Initial likely indexes:

| Collection | Candidate index |
|---|---|
| `external_identities` | Unique `(provider, providerSubject)` |
| `sessions` | Unique session hash; `(userId, expiresAt)`; TTL only if lifecycle semantics allow |
| `books` | `(ownerId, updatedAt desc)`; unique `(ownerId, publicId)` |
| `book_preferences` | Unique `(ownerId, bookId)` |
| `collections` | `(ownerId, updatedAt desc)` |
| `collection_memberships` | Unique `(ownerId, collectionId, bookId)`; `(ownerId, bookId)` |
| `reading_progress` | Unique `(ownerId, bookId)`; `(ownerId, lastReadAt desc)` if queried |
| `reading_sessions` | `(ownerId, startedAt desc)`; `(ownerId, bookId, startedAt desc)` |
| `reading_goals` | Unique `(ownerId)` |
| `annotations` | `(ownerId, bookId, updatedAt desc)`; `(ownerId, updatedAt)` / `(ownerId, revision)` (cross-book sync pull); `(ownerId, publicId)` unique |
| `vocabulary_entries` | `(ownerId, normalizedTerm)`; `(ownerId, createdAt desc)`; `(ownerId, updatedAt)` / `(ownerId, revision)` (sync pull) |
| `reviews` | Unique `(ownerId, bookId)` |
| `ai_cache` | Unique cache key; TTL on `expiresAt` |
| `ai_usage` | Unique `(bucketKey)`; TTL on `expiresAt` |
| `sync_receipts` | Unique `(ownerId, operationId)`; TTL/retention index only after retry window is defined |
| `sync_conflicts` | Unique `(ownerId, conflictId)`; `(ownerId, status, createdAt desc)`; `(ownerId, entityType, entityPublicId)`; TTL on `expiresAt` |
| `deletion_jobs` | `(accountId, state)`; `(state, updatedAt)` for resumable job polling |
| `export_jobs` | `(ownerId, createdAt desc)`; unique `(ownerId, publicId)` |
| `migration_history` | Unique `migrationId` |
| `migration_locks` | Unique `lockId` |
| `catalog_entries` | Unique `(source, externalId)`; unique `catalogId`; `(languages, subjects, popularityScore desc)`; `(dedupeKey)`; TTL on `expiresAt` (partial/nullable) |
| `catalog_query_cache` | Unique `cacheKey`; TTL on `expiresAt` |
| `catalog_provider_state` | Unique `provider` |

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
