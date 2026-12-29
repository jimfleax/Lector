/**
 * @lector/application — Open-Source Ebook Catalog ports and service errors.
 * Pure TypeScript — zero node, zod, framework, database, browser, or app imports.
 */

import type {
  BookFormat,
  BookRecord,
  CatalogAsset,
  CatalogDeliveryMode,
  CatalogEntry,
  CatalogFilter,
  CatalogSource,
  CatalogSourceStatus,
  LibraryBookMatchCandidate,
  PublicId,
} from "@lector/domain";

/** Standard Open Catalog error codes (docs/18_OPEN_CATALOG_PRD.md §5.7). */
export type CatalogErrorCode =
  | "CATALOG_INVALID_FILTER"
  | "CATALOG_RIGHTS_RESTRICTED"
  | "CATALOG_HOST_BLOCKED"
  | "CATALOG_ITEM_NOT_FOUND"
  | "CATALOG_IMPORT_CONFLICT"
  | "CATALOG_FILE_TOO_LARGE"
  | "CATALOG_FORMAT_UNSUPPORTED"
  | "CATALOG_RATE_LIMITED"
  | "CATALOG_UPSTREAM_UNAVAILABLE"
  | "CATALOG_UPSTREAM_TIMEOUT";

export interface CatalogServiceErrorOptions {
  readonly retryAfterSec?: number | undefined;
  readonly hint?: string | undefined;
}

/** Typed service error carrying the PRD §5.7 error code and HTTP status code. */
export class CatalogServiceError extends Error {
  readonly code: CatalogErrorCode;
  readonly statusCode: number;
  readonly retryAfterSec?: number | undefined;
  readonly hint?: string | undefined;

  constructor(
    code: CatalogErrorCode,
    statusCode: number,
    message: string,
    options?: CatalogServiceErrorOptions,
  ) {
    super(message);
    this.name = "CatalogServiceError";
    this.code = code;
    this.statusCode = statusCode;
    if (options?.retryAfterSec !== undefined) {
      this.retryAfterSec = options.retryAfterSec;
    }
    if (options?.hint !== undefined) {
      this.hint = options.hint;
    }
  }
}

export interface CatalogSearchQuery {
  readonly q?: string | undefined;
  readonly title?: string | undefined;
  readonly author?: string | undefined;
  readonly isbn?: string | undefined;
  readonly topic?: string | undefined;
  readonly languages?: readonly string[] | undefined;
  readonly formats?: readonly BookFormat[] | undefined;
  readonly sources?: readonly CatalogSource[] | undefined;
  readonly publicDomainOnly?: boolean | undefined;
  readonly sort?: "relevance" | "popular" | "newest" | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

export interface CatalogProviderSearchOptions {
  readonly timeoutMs: number;
  readonly limit: number;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly now: Date;
}

export interface CatalogProviderSearchResult {
  readonly entries: readonly CatalogEntry[];
  readonly nextCursor?: string | null | undefined;
}

/** Adapter contract implemented by each upstream Open Catalog source. */
export interface CatalogProviderPort {
  readonly source: CatalogSource;
  search(
    query: CatalogSearchQuery,
    options: CatalogProviderSearchOptions,
  ): Promise<CatalogProviderSearchResult>;
}

/** Persistent catalog metadata repository (seeded + ephemeral search entries). */
export interface CatalogEntryRepository {
  querySuggestions(filter: CatalogFilter, now: Date): Promise<readonly CatalogEntry[]>;
  findByCatalogId(catalogId: string, now: Date): Promise<CatalogEntry | null>;
  upsertMany(entries: readonly CatalogEntry[]): Promise<void>;
  listByCatalogIds(ids: readonly string[]): Promise<readonly CatalogEntry[]>;
}

export interface CatalogQueryCachePayload {
  readonly catalogIds: readonly string[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly nextCursor: string | null;
  readonly entries?: readonly CatalogEntry[] | undefined;
}

/** Short-lived normalized search query cache. */
export interface CatalogQueryCacheRepository {
  get(cacheKey: string, now: Date): Promise<CatalogQueryCachePayload | null>;
  set(cacheKey: string, payload: CatalogQueryCachePayload, expiresAt: Date): Promise<void>;
}

export type CatalogCircuitState = "closed" | "open" | "half_open";

export interface CatalogRateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSec?: number | undefined;
}

export interface CatalogCircuitSnapshot {
  readonly state: CatalogCircuitState;
  readonly consecutiveFailures: number;
  readonly openUntil: Date | null;
}

/** Serverless-safe persistent rate-limit and circuit-breaker state port. */
export interface CatalogProviderStateRepository {
  consumeRateLimit(
    provider: CatalogSource,
    windowMs: number,
    limit: number,
    now: Date,
  ): Promise<CatalogRateLimitResult>;
  getCircuitState(provider: CatalogSource, now: Date): Promise<CatalogCircuitSnapshot>;
  recordSuccess(provider: CatalogSource, now: Date): Promise<void>;
  recordFailure(
    provider: CatalogSource,
    threshold: number,
    cooldownMs: number,
    now: Date,
  ): Promise<CatalogCircuitSnapshot>;
}

export interface CatalogImportReceipt {
  readonly ownerId: PublicId;
  readonly operationId: string;
  readonly bookId: PublicId;
  readonly sha256: string;
  readonly catalogId?: string | undefined;
}

/** Idempotency receipt port scoped strictly to (ownerId, operationId). */
export interface CatalogImportReceiptPort {
  findByOwnerOperation(
    ownerId: PublicId,
    operationId: string,
  ): Promise<CatalogImportReceipt | null>;
  recordReceipt(
    ownerId: PublicId,
    operationId: string,
    bookId: PublicId,
    sha256: string,
    catalogId?: string,
  ): Promise<void>;
}

/** Owner-scoped book lookup port for Open Catalog deduplication. */
export interface CatalogBookLookupPort {
  findByOwnerAndCatalogId(ownerId: PublicId, catalogId: string): Promise<BookRecord | null>;
  listOwnedCatalogIds(ownerId: PublicId): Promise<readonly string[]>;
  listOwnedBooksForMatching?(ownerId: PublicId): Promise<readonly LibraryBookMatchCandidate[]>;
}

/** Pure SHA-256 hex hashing port (keeps node:crypto out of @lector/application). */
export interface CatalogHashPort {
  sha256Hex(input: string): string;
}

export type CatalogLogMetadata = Readonly<Record<string, string | number | boolean | undefined>>;

/**
 * Metadata-only structured logger port for Open Catalog.
 * Never log raw query text combined with userId, tokens, emails, or book content.
 */
export interface CatalogLoggerPort {
  info(event: string, meta?: CatalogLogMetadata): void;
  warn(event: string, meta?: CatalogLogMetadata): void;
  error(event: string, meta?: CatalogLogMetadata): void;
}

export interface CatalogBookView extends CatalogEntry {
  readonly alternateSources?:
    | readonly {
        readonly catalogId: string;
        readonly source: CatalogSource;
      }[]
    | undefined;
  readonly alreadyInLibrary: boolean;
  readonly libraryBookPublicId?: PublicId | undefined;
}

export interface CatalogDownloadResolution {
  readonly entry: CatalogEntry;
  readonly asset: CatalogAsset;
  readonly targetUrl: string;
  readonly mode: CatalogDeliveryMode;
  readonly suggestedFilename: string;
  readonly allowedHosts: readonly string[];
}
