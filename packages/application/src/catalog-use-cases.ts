/**
 * @lector/application — Open-Source Ebook Catalog use cases.
 * Pure TypeScript — zero node, zod, framework, database, browser, or app imports.
 */

import {
  CATALOG_LIMITS,
  CATALOG_SOURCES,
  type BookFormat,
  type BookRecord,
  type CatalogAsset,
  type CatalogDeliveryMode,
  type CatalogEntry,
  type CatalogFilter,
  type CatalogSource,
  type CatalogSourceStatus,
  type LibraryBookMatcher,
  type PublicId,
  computeCatalogDedupeKey,
  createLibraryBookMatcher,
  isAllowedCatalogHost,
  isFormatEnabled,
  isPublicCatalogLicense,
  normalizeCatalogTitle,
  normalizeContentFingerprint,
} from "@lector/domain";
import {
  CatalogServiceError,
  type CatalogBookLookupPort,
  type CatalogBookView,
  type CatalogDownloadResolution,
  type CatalogEntryRepository,
  type CatalogHashPort,
  type CatalogImportReceiptPort,
  type CatalogLoggerPort,
  type CatalogProviderPort,
  type CatalogProviderStateRepository,
  type CatalogQueryCacheRepository,
  type CatalogSearchQuery,
} from "./catalog-ports.js";
import type { BookRepository } from "./library-ports.js";
import type { Clock, IdGenerator } from "./ports.js";

export interface CatalogRuntimeConfig {
  readonly searchCacheTtlMs?: number | undefined;
  readonly ephemeralEntryTtlMs?: number | undefined;
  readonly adapterTimeoutMs?: number | undefined;
  readonly searchBudgetMs?: number | undefined;
  readonly rateLimitWindowMs?: number | undefined;
  readonly rateLimitMaxPerWindow?: number | undefined;
  readonly circuitFailureThreshold?: number | undefined;
  readonly circuitCooldownMs?: number | undefined;
  readonly formatMatrixVersion?: string | undefined;
}

const DEFAULT_CONFIG = {
  searchCacheTtlMs: 30 * 60 * 1000,
  ephemeralEntryTtlMs: 60 * 60 * 1000,
  adapterTimeoutMs: CATALOG_LIMITS.adapterTimeoutMs,
  searchBudgetMs: CATALOG_LIMITS.searchBudgetMs,
  rateLimitWindowMs: 60 * 1000,
  rateLimitMaxPerWindow: 30,
  circuitFailureThreshold: 3,
  circuitCooldownMs: 60 * 1000,
  formatMatrixVersion: "alpha-v1",
} as const;

export interface CatalogSuggestionsDeps {
  readonly entries: CatalogEntryRepository;
  readonly bookLookup: CatalogBookLookupPort;
  readonly clock: Clock;
  readonly logger?: CatalogLoggerPort | undefined;
}

export interface CatalogSuggestionsOptions {
  readonly userInterests?: readonly string[] | undefined;
}

export interface CatalogSuggestionsResult {
  readonly items: readonly CatalogBookView[];
  readonly appliedFilters: {
    readonly topics: readonly string[];
    readonly languages: readonly string[];
    readonly formats: readonly BookFormat[];
    readonly sources: readonly CatalogSource[];
    readonly sort: "relevance" | "popular" | "newest" | "random";
    readonly excludeInLibrary: boolean;
  };
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly nextCursor: string | null;
}

export interface CatalogSearchDeps {
  readonly providers: readonly CatalogProviderPort[];
  readonly entries: CatalogEntryRepository;
  readonly cache: CatalogQueryCacheRepository;
  readonly providerState: CatalogProviderStateRepository;
  readonly bookLookup: CatalogBookLookupPort;
  readonly hash: CatalogHashPort;
  readonly clock: Clock;
  readonly logger?: CatalogLoggerPort | undefined;
  readonly config?: CatalogRuntimeConfig | undefined;
}

export interface CatalogSearchResult {
  readonly items: readonly CatalogBookView[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly nextCursor: string | null;
  readonly cacheHit: boolean;
}

export interface CatalogDownloadDeps {
  readonly entries: CatalogEntryRepository;
  readonly clock: Clock;
  readonly logger?: CatalogLoggerPort | undefined;
}

export interface CatalogDownloadOptions {
  readonly format: BookFormat;
  readonly assetId?: string | undefined;
  readonly mode?: CatalogDeliveryMode | undefined;
}

export interface CatalogImportDeps {
  readonly entries: CatalogEntryRepository;
  readonly books: BookRepository;
  readonly bookLookup: CatalogBookLookupPort;
  readonly receipts: CatalogImportReceiptPort;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger?: CatalogLoggerPort | undefined;
}

export interface CatalogImportInput {
  readonly catalogId: string;
  readonly operationId: string;
  readonly assetId: string;
  readonly format: BookFormat;
  readonly originalFilename: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly storageTarget: "local_only" | "google_drive";
  readonly driveFileId?: string | undefined;
}

export interface CatalogImportResult {
  readonly book: BookRecord;
  readonly alreadyImported: boolean;
  readonly replayed: boolean;
}

function resolveAllowedFormats(requested?: readonly BookFormat[]): readonly BookFormat[] {
  if (!requested || requested.length === 0) {
    return ["epub", "pdf", "txt", "html"];
  }
  const enabled = requested.filter((fmt) => isFormatEnabled(fmt));
  if (enabled.length === 0) {
    throw new CatalogServiceError(
      "CATALOG_FORMAT_UNSUPPORTED",
      415,
      "That book format isn't supported right now.",
    );
  }
  return enabled;
}

function sanitizeCatalogEntry(
  entry: CatalogEntry,
  allowedFormatSet: ReadonlySet<string>,
  publicDomainOnly: boolean,
): CatalogEntry | null {
  if (!isPublicCatalogLicense(entry.licenseStatus)) {
    return null;
  }
  if (publicDomainOnly && entry.licenseStatus !== "public_domain") {
    return null;
  }
  const validAssets = entry.assets.filter(
    (asset) => isFormatEnabled(asset.format) && allowedFormatSet.has(asset.format),
  );
  if (validAssets.length === 0) {
    return null;
  }
  return {
    ...entry,
    assets: validAssets,
  };
}

function dedupeCatalogEntries(entries: readonly CatalogEntry[]): readonly (CatalogEntry & {
  readonly alternateSources?: readonly {
    readonly catalogId: string;
    readonly source: CatalogSource;
  }[];
})[] {
  const groups = new Map<string, CatalogEntry[]>();

  for (const entry of entries) {
    const key =
      entry.dedupeKey.trim().length > 0
        ? entry.dedupeKey
        : computeCatalogDedupeKey(entry.title, entry.authors[0] ?? "", entry.languages[0] ?? "");
    const existing = groups.get(key);
    if (existing) {
      existing.push(entry);
    } else {
      groups.set(key, [entry]);
    }
  }

  const results: Array<
    CatalogEntry & {
      readonly alternateSources?: readonly {
        readonly catalogId: string;
        readonly source: CatalogSource;
      }[];
    }
  > = [];

  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => {
      if (b.assets.length !== a.assets.length) return b.assets.length - a.assets.length;
      return (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
    });
    const primary = sorted[0];
    if (!primary) continue;

    const alternates = sorted
      .slice(1)
      .filter((alt) => alt.catalogId !== primary.catalogId)
      .map((alt) => ({ catalogId: alt.catalogId, source: alt.source }));

    if (alternates.length > 0) {
      results.push({ ...primary, alternateSources: alternates });
    } else {
      results.push(primary);
    }
  }

  return results;
}

async function loadLibraryBookMatcher(
  bookLookup: CatalogBookLookupPort,
  ownerId: PublicId,
): Promise<LibraryBookMatcher> {
  if (typeof bookLookup.listOwnedBooksForMatching === "function") {
    const candidates = await bookLookup.listOwnedBooksForMatching(ownerId);
    return createLibraryBookMatcher(candidates);
  }
  const ownedIds = await bookLookup.listOwnedCatalogIds(ownerId);
  const ownedSet = new Set<string>(ownedIds);
  return {
    match(target) {
      if (ownedSet.has(target.catalogId)) {
        return { publicId: "", reason: "catalog_id" };
      }
      if (target.alternateSources) {
        for (const alt of target.alternateSources) {
          if (ownedSet.has(alt.catalogId)) {
            return { publicId: "", reason: "alternate_source" };
          }
        }
      }
      return null;
    },
  };
}

function toCatalogBookView(
  entry: CatalogEntry & {
    readonly alternateSources?: readonly {
      readonly catalogId: string;
      readonly source: CatalogSource;
    }[];
  },
  matcher: LibraryBookMatcher,
): CatalogBookView {
  const matched = matcher.match(entry);
  if (matched === null) {
    return {
      ...entry,
      alreadyInLibrary: false,
    };
  }
  return matched.publicId.length > 0
    ? {
        ...entry,
        alreadyInLibrary: true,
        libraryBookPublicId: matched.publicId,
      }
    : {
        ...entry,
        alreadyInLibrary: true,
      };
}

function buildCanonicalSearchCacheKey(
  hash: CatalogHashPort,
  query: CatalogSearchQuery,
  formatMatrixVersion: string,
): string {
  const normalizeList = (values?: readonly string[]) =>
    values ? [...new Set(values.map((v) => v.trim().toLowerCase()).filter(Boolean))].sort() : [];

  const canonical = JSON.stringify({
    v: formatMatrixVersion,
    q: query.q?.trim().toLowerCase() ?? "",
    title: query.title?.trim().toLowerCase() ?? "",
    author: query.author?.trim().toLowerCase() ?? "",
    isbn: query.isbn?.replace(/[-\s]/g, "").toUpperCase() ?? "",
    topic: query.topic?.trim().toLowerCase() ?? "",
    languages: normalizeList(query.languages),
    formats: normalizeList(query.formats),
    sources: normalizeList(query.sources),
    publicDomainOnly: query.publicDomainOnly === true,
    sort: query.sort ?? "relevance",
    limit: query.limit ?? 20,
    cursor: query.cursor ?? "",
  });

  return hash.sha256Hex(canonical);
}

function buildSuggestedFilename(title: string, format: BookFormat): string {
  const slug = normalizeCatalogTitle(title)
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
  const safeStem = slug.length > 0 ? slug : "catalog-book";
  return `${safeStem}.${format}`;
}

function countInterestMatches(entry: CatalogEntry, interestSet: ReadonlySet<string>): number {
  if (interestSet.size === 0) return 0;
  let score = 0;
  for (const subject of entry.subjects) {
    if (interestSet.has(subject.trim().toLowerCase())) {
      score += 1;
    }
  }
  return score;
}

function createTimeoutError(source: CatalogSource, timeoutMs: number): CatalogServiceError {
  return new CatalogServiceError(
    "CATALOG_UPSTREAM_TIMEOUT",
    504,
    `Catalog provider ${source} timed out after ${timeoutMs}ms`,
  );
}

async function runProviderWithTimeout(
  provider: CatalogProviderPort,
  query: CatalogSearchQuery,
  options: {
    readonly timeoutMs: number;
    readonly limit: number;
    readonly cursor?: string | undefined;
    readonly now: Date;
  },
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(createTimeoutError(provider.source, options.timeoutMs));
    }, options.timeoutMs);
  });

  try {
    return await Promise.race([
      provider.search(query, {
        timeoutMs: options.timeoutMs,
        limit: options.limit,
        cursor: options.cursor,
        signal: controller.signal,
        now: options.now,
      }),
      timeoutPromise,
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * DB-only Open Catalog suggestions.
 * Executes ZERO live upstream provider calls.
 */
export async function getSuggestedCatalogBooks(
  deps: CatalogSuggestionsDeps,
  ownerId: PublicId,
  filter: CatalogFilter,
  options?: CatalogSuggestionsOptions,
): Promise<CatalogSuggestionsResult> {
  const startMs = deps.clock.now().getTime();
  const now = deps.clock.now();

  if (
    filter.authorYearStart !== undefined &&
    filter.authorYearEnd !== undefined &&
    filter.authorYearStart > filter.authorYearEnd
  ) {
    throw new CatalogServiceError(
      "CATALOG_INVALID_FILTER",
      400,
      "Start year must be before or equal to end year.",
    );
  }

  const limit = filter.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > CATALOG_LIMITS.suggestionsMaxLimit) {
    throw new CatalogServiceError(
      "CATALOG_INVALID_FILTER",
      400,
      `Please choose between 1 and ${CATALOG_LIMITS.suggestionsMaxLimit} results.`,
    );
  }

  const allowedFormats = resolveAllowedFormats(filter.formats);
  const allowedFormatSet = new Set<string>(allowedFormats);
  const excludeInLibrary = filter.excludeInLibrary !== false;
  const sort = filter.sort ?? "relevance";
  const appliedSources =
    filter.sources && filter.sources.length > 0 ? filter.sources : [...CATALOG_SOURCES];
  const appliedSourceSet = new Set<string>(appliedSources);
  const appliedTopics = filter.topics ?? options?.userInterests ?? [];
  const appliedLanguages = filter.languages ?? [];
  const interestSet = new Set<string>(
    [...(filter.topics ?? []), ...(options?.userInterests ?? [])]
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
  );

  const [rawEntries, matcher] = await Promise.all([
    deps.entries.querySuggestions(filter, now),
    loadLibraryBookMatcher(deps.bookLookup, ownerId),
  ]);

  const filtered: CatalogEntry[] = [];
  for (const raw of rawEntries) {
    if (!appliedSourceSet.has(raw.source)) continue;
    if (excludeInLibrary && matcher.match(raw) !== null) continue;
    if (
      filter.authorYearStart !== undefined &&
      raw.publicationYear !== undefined &&
      raw.publicationYear < filter.authorYearStart
    ) {
      continue;
    }
    if (
      filter.authorYearEnd !== undefined &&
      raw.publicationYear !== undefined &&
      raw.publicationYear > filter.authorYearEnd
    ) {
      continue;
    }
    const sanitized = sanitizeCatalogEntry(raw, allowedFormatSet, filter.publicDomainOnly === true);
    if (sanitized !== null) {
      filtered.push(sanitized);
    }
  }

  const sorted = [...filtered].sort((a, b) => {
    if (sort === "newest") {
      return (b.publicationYear ?? 0) - (a.publicationYear ?? 0);
    }
    if (sort === "popular") {
      return (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
    }
    // relevance (default): boost saved interest matches, then popularity
    const scoreDiff = countInterestMatches(b, interestSet) - countInterestMatches(a, interestSet);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
  });

  const sliced = sorted.slice(0, limit);
  const countBySource = new Map<CatalogSource, number>();
  for (const item of sliced) {
    countBySource.set(item.source, (countBySource.get(item.source) ?? 0) + 1);
  }

  const sourcesStatus: CatalogSourceStatus[] = appliedSources.map((source) => ({
    source,
    status: "cached",
    itemCount: countBySource.get(source) ?? 0,
  }));

  const items: CatalogBookView[] = sliced.map((entry) => toCatalogBookView(entry, matcher));

  deps.logger?.info("catalog.suggestions.ok", {
    itemCount: items.length,
    sourceCount: sourcesStatus.length,
    durationMs: Math.max(0, deps.clock.now().getTime() - startMs),
  });

  return {
    items,
    appliedFilters: {
      topics: appliedTopics,
      languages: appliedLanguages,
      formats: allowedFormats,
      sources: appliedSources,
      sort,
      excludeInLibrary,
    },
    sourcesStatus,
    nextCursor: null,
  };
}

/**
 * Cached, bounded federated Open Catalog search with circuit breaker,
 * deduplication, and partial degradation.
 */
export async function searchCatalogBooks(
  deps: CatalogSearchDeps,
  ownerId: PublicId,
  query: CatalogSearchQuery,
): Promise<CatalogSearchResult> {
  const startNow = deps.clock.now();
  const startMs = startNow.getTime();
  const cfg = {
    searchCacheTtlMs: deps.config?.searchCacheTtlMs ?? DEFAULT_CONFIG.searchCacheTtlMs,
    ephemeralEntryTtlMs: deps.config?.ephemeralEntryTtlMs ?? DEFAULT_CONFIG.ephemeralEntryTtlMs,
    adapterTimeoutMs: deps.config?.adapterTimeoutMs ?? DEFAULT_CONFIG.adapterTimeoutMs,
    searchBudgetMs: deps.config?.searchBudgetMs ?? DEFAULT_CONFIG.searchBudgetMs,
    rateLimitWindowMs: deps.config?.rateLimitWindowMs ?? DEFAULT_CONFIG.rateLimitWindowMs,
    rateLimitMaxPerWindow:
      deps.config?.rateLimitMaxPerWindow ?? DEFAULT_CONFIG.rateLimitMaxPerWindow,
    circuitFailureThreshold:
      deps.config?.circuitFailureThreshold ?? DEFAULT_CONFIG.circuitFailureThreshold,
    circuitCooldownMs: deps.config?.circuitCooldownMs ?? DEFAULT_CONFIG.circuitCooldownMs,
    formatMatrixVersion: deps.config?.formatMatrixVersion ?? DEFAULT_CONFIG.formatMatrixVersion,
  };

  const hasCriterion =
    Boolean(query.q?.trim()) ||
    Boolean(query.title?.trim()) ||
    Boolean(query.author?.trim()) ||
    Boolean(query.isbn?.trim()) ||
    Boolean(query.topic?.trim());

  if (!hasCriterion) {
    throw new CatalogServiceError(
      "CATALOG_INVALID_FILTER",
      400,
      "Please enter a search term, title, author, ISBN, or topic.",
    );
  }

  const trimmedQ = query.q?.trim();
  if (trimmedQ !== undefined && (trimmedQ.length < 2 || trimmedQ.length > 200)) {
    throw new CatalogServiceError(
      "CATALOG_INVALID_FILTER",
      400,
      "Please enter between 2 and 200 characters to search.",
    );
  }

  const limit = query.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > CATALOG_LIMITS.searchMaxLimit) {
    throw new CatalogServiceError(
      "CATALOG_INVALID_FILTER",
      400,
      `Please choose between 1 and ${CATALOG_LIMITS.searchMaxLimit} results.`,
    );
  }

  const allowedFormats = resolveAllowedFormats(query.formats);
  const allowedFormatSet = new Set<string>(allowedFormats);
  const cacheKey = buildCanonicalSearchCacheKey(deps.hash, query, cfg.formatMatrixVersion);

  const cached = await deps.cache.get(cacheKey, startNow);
  if (cached !== null) {
    const rawEntries = cached.entries ?? (await deps.entries.listByCatalogIds(cached.catalogIds));
    const matcher = await loadLibraryBookMatcher(deps.bookLookup, ownerId);
    const sanitized = rawEntries
      .map((entry) =>
        sanitizeCatalogEntry(entry, allowedFormatSet, query.publicDomainOnly === true),
      )
      .filter((entry): entry is CatalogEntry => entry !== null);
    const deduped = dedupeCatalogEntries(sanitized).slice(0, limit);

    deps.logger?.info("catalog.search.cache_hit", {
      itemCount: deduped.length,
      durationMs: Math.max(0, deps.clock.now().getTime() - startMs),
    });

    return {
      items: deduped.map((entry) => toCatalogBookView(entry, matcher)),
      sourcesStatus: cached.sourcesStatus.map((s) => ({
        ...s,
        status: s.status === "ok" ? "cached" : s.status,
      })),
      nextCursor: cached.nextCursor,
      cacheHit: true,
    };
  }

  const requestedSources =
    query.sources && query.sources.length > 0 ? new Set<CatalogSource>(query.sources) : null;
  const activeProviders = deps.providers.filter((provider) =>
    requestedSources
      ? requestedSources.has(provider.source)
      : (CATALOG_SOURCES as readonly string[]).includes(provider.source),
  );

  if (activeProviders.length === 0) {
    throw new CatalogServiceError(
      "CATALOG_UPSTREAM_UNAVAILABLE",
      503,
      "No book sources are available for that search right now.",
    );
  }

  const deadlineMs = startMs + cfg.searchBudgetMs;
  const providerOutcomes = await Promise.allSettled(
    activeProviders.map(async (provider) => {
      const now = deps.clock.now();
      const circuit = await deps.providerState.getCircuitState(provider.source, now);
      if (circuit.state === "open") {
        const retryAfterSec = circuit.openUntil
          ? Math.max(1, Math.ceil((circuit.openUntil.getTime() - now.getTime()) / 1000))
          : undefined;
        return {
          status: {
            source: provider.source,
            status: "unavailable" as const,
            itemCount: 0,
            ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
          },
          entries: [] as readonly CatalogEntry[],
          succeeded: false,
        };
      }

      const rateLimit = await deps.providerState.consumeRateLimit(
        provider.source,
        cfg.rateLimitWindowMs,
        cfg.rateLimitMaxPerWindow,
        now,
      );
      if (!rateLimit.allowed) {
        return {
          status: {
            source: provider.source,
            status: "rate_limited" as const,
            itemCount: 0,
            ...(rateLimit.retryAfterSec !== undefined
              ? { retryAfterSec: rateLimit.retryAfterSec }
              : {}),
          },
          entries: [] as readonly CatalogEntry[],
          succeeded: false,
        };
      }

      const remainingBudgetMs = Math.max(1, deadlineMs - deps.clock.now().getTime());
      const timeoutMs = Math.min(cfg.adapterTimeoutMs, remainingBudgetMs);

      try {
        const result = await runProviderWithTimeout(provider, query, {
          timeoutMs,
          limit,
          cursor: query.cursor,
          now,
        });
        await deps.providerState.recordSuccess(provider.source, deps.clock.now());
        return {
          status: {
            source: provider.source,
            status: "ok" as const,
            itemCount: result.entries.length,
          },
          entries: result.entries,
          succeeded: true,
        };
      } catch (err) {
        await deps.providerState.recordFailure(
          provider.source,
          cfg.circuitFailureThreshold,
          cfg.circuitCooldownMs,
          deps.clock.now(),
        );
        if (err instanceof CatalogServiceError) {
          if (err.code === "CATALOG_UPSTREAM_TIMEOUT") {
            return {
              status: { source: provider.source, status: "timeout" as const, itemCount: 0 },
              entries: [] as readonly CatalogEntry[],
              succeeded: false,
            };
          }
          if (err.code === "CATALOG_RATE_LIMITED") {
            return {
              status: {
                source: provider.source,
                status: "rate_limited" as const,
                itemCount: 0,
                ...(err.retryAfterSec !== undefined ? { retryAfterSec: err.retryAfterSec } : {}),
              },
              entries: [] as readonly CatalogEntry[],
              succeeded: false,
            };
          }
        }
        return {
          status: { source: provider.source, status: "unavailable" as const, itemCount: 0 },
          entries: [] as readonly CatalogEntry[],
          succeeded: false,
        };
      }
    }),
  );

  const sourcesStatus: CatalogSourceStatus[] = [];
  const collectedEntries: CatalogEntry[] = [];
  let succeededCount = 0;

  for (const outcome of providerOutcomes) {
    if (outcome.status === "fulfilled") {
      sourcesStatus.push(outcome.value.status);
      if (outcome.value.succeeded) {
        succeededCount += 1;
        collectedEntries.push(...outcome.value.entries);
      }
    }
  }

  if (succeededCount === 0) {
    deps.logger?.warn("catalog.search.all_failed", {
      providerCount: activeProviders.length,
      durationMs: Math.max(0, deps.clock.now().getTime() - startMs),
    });
    throw new CatalogServiceError(
      "CATALOG_UPSTREAM_UNAVAILABLE",
      503,
      "Couldn't reach any book sources right now. Please try again later.",
    );
  }

  const sanitized = collectedEntries
    .map((entry) => sanitizeCatalogEntry(entry, allowedFormatSet, query.publicDomainOnly === true))
    .filter((entry): entry is CatalogEntry => entry !== null);

  const deduped = dedupeCatalogEntries(sanitized);
  const expiresAtIso = new Date(startMs + cfg.ephemeralEntryTtlMs).toISOString();
  const ephemeralEntries = sanitized.map((entry) => ({
    ...entry,
    expiresAt: entry.expiresAt ?? expiresAtIso,
  }));

  if (ephemeralEntries.length > 0) {
    await deps.entries.upsertMany(ephemeralEntries);
  }

  await deps.cache.set(
    cacheKey,
    {
      catalogIds: deduped.map((e) => e.catalogId),
      sourcesStatus,
      nextCursor: null,
      entries: deduped,
    },
    new Date(startMs + cfg.searchCacheTtlMs),
  );

  const matcher = await loadLibraryBookMatcher(deps.bookLookup, ownerId);
  const finalItems = deduped.slice(0, limit).map((entry) => toCatalogBookView(entry, matcher));

  deps.logger?.info("catalog.search.ok", {
    providerCount: activeProviders.length,
    okCount: succeededCount,
    itemCount: finalItems.length,
    cacheHit: false,
    durationMs: Math.max(0, deps.clock.now().getTime() - startMs),
  });

  return {
    items: finalItems,
    sourcesStatus,
    nextCursor: null,
    cacheHit: false,
  };
}

/**
 * Resolves an authoritative download URL strictly from the catalog repository.
 * Never accepts client-supplied remote URLs.
 */
export async function resolveCatalogDownload(
  deps: CatalogDownloadDeps,
  catalogId: string,
  opts: CatalogDownloadOptions,
): Promise<CatalogDownloadResolution> {
  const now = deps.clock.now();
  const entry = await deps.entries.findByCatalogId(catalogId, now);
  if (entry === null) {
    throw new CatalogServiceError("CATALOG_ITEM_NOT_FOUND", 404, "We couldn't find that book.");
  }

  if (!isPublicCatalogLicense(entry.licenseStatus)) {
    throw new CatalogServiceError(
      "CATALOG_RIGHTS_RESTRICTED",
      403,
      "This book isn't available for download.",
    );
  }

  if (!isFormatEnabled(opts.format)) {
    throw new CatalogServiceError(
      "CATALOG_FORMAT_UNSUPPORTED",
      415,
      `The ${String(opts.format).toUpperCase()} format isn't supported right now.`,
    );
  }

  let asset: CatalogAsset | undefined;
  if (opts.assetId !== undefined) {
    asset = entry.assets.find((a) => a.assetId === opts.assetId);
    if (!asset) {
      throw new CatalogServiceError("CATALOG_ITEM_NOT_FOUND", 404, "This book file couldn't be found.");
    }
    if (asset.format !== opts.format) {
      throw new CatalogServiceError(
        "CATALOG_FORMAT_UNSUPPORTED",
        415,
        "This file doesn't match the format you selected.",
      );
    }
  } else {
    asset = entry.assets.find((a) => a.format === opts.format);
    if (!asset) {
      throw new CatalogServiceError(
        "CATALOG_FORMAT_UNSUPPORTED",
        415,
        `No ${opts.format.toUpperCase()} download is available for this book.`,
      );
    }
  }

  if (!asset.downloadUrl) {
    throw new CatalogServiceError(
      "CATALOG_HOST_BLOCKED",
      403,
      "This book doesn't have a valid download link.",
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(asset.downloadUrl);
  } catch {
    throw new CatalogServiceError("CATALOG_HOST_BLOCKED", 403, "This book's download link looks invalid.");
  }

  if (parsedUrl.protocol !== "https:") {
    throw new CatalogServiceError(
      "CATALOG_HOST_BLOCKED",
      403,
      "This download link isn't secure and can't be used.",
    );
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  if (!isAllowedCatalogHost(hostname, { allowArxiv: entry.source === "arxiv" })) {
    throw new CatalogServiceError(
      "CATALOG_HOST_BLOCKED",
      403,
      "This download link isn't from an approved book source.",
    );
  }

  const mode: CatalogDeliveryMode = opts.mode ?? (asset.directCorsAllowed ? "manifest" : "stream");

  if (asset.estimatedSizeBytes !== undefined) {
    if (mode === "stream" && asset.estimatedSizeBytes > CATALOG_LIMITS.streamMaxBytes) {
      if (asset.estimatedSizeBytes <= CATALOG_LIMITS.manifestMaxBytes) {
        throw new CatalogServiceError(
          "CATALOG_FILE_TOO_LARGE",
          413,
          "This book is too large to download directly here. Please try opening it from the source.",
          { hint: "manifest" },
        );
      }
      throw new CatalogServiceError(
        "CATALOG_FILE_TOO_LARGE",
        413,
        "This book file is too large to download.",
      );
    }
    if (mode === "manifest" && asset.estimatedSizeBytes > CATALOG_LIMITS.manifestMaxBytes) {
      throw new CatalogServiceError(
        "CATALOG_FILE_TOO_LARGE",
        413,
        "This book file is too large to download.",
      );
    }
  }

  deps.logger?.info("catalog.download.resolved", {
    source: entry.source,
    format: asset.format,
    mode,
  });

  return {
    entry,
    asset,
    targetUrl: asset.downloadUrl,
    mode,
    suggestedFilename: buildSuggestedFilename(entry.title, asset.format),
    allowedHosts: [hostname],
  };
}

/**
 * Idempotently imports an Open Catalog book into the authenticated user's library.
 */
export async function importCatalogBook(
  deps: CatalogImportDeps,
  ownerId: PublicId,
  input: CatalogImportInput,
): Promise<CatalogImportResult> {
  const now = deps.clock.now();

  const normalizedSha256 = normalizeContentFingerprint(input.sha256) ?? input.sha256.toLowerCase();

  const existingReceipt = await deps.receipts.findByOwnerOperation(ownerId, input.operationId);
  if (existingReceipt !== null) {
    const existingBook = await deps.books.findByPublicId(ownerId, existingReceipt.bookId);
    const catalogMismatch =
      (existingReceipt.catalogId !== undefined && existingReceipt.catalogId !== input.catalogId) ||
      (existingBook?.catalogProvenance?.catalogId !== undefined &&
        existingBook.catalogProvenance.catalogId !== input.catalogId);
    const shaMismatch = existingReceipt.sha256.toLowerCase() !== normalizedSha256;

    if (catalogMismatch || shaMismatch || existingBook === null) {
      throw new CatalogServiceError(
        "CATALOG_IMPORT_CONFLICT",
        409,
        "This import request conflicted with an earlier one. Please try again.",
      );
    }

    return {
      book: existingBook,
      alreadyImported: true,
      replayed: true,
    };
  }

  const alreadyOwned = await deps.bookLookup.findByOwnerAndCatalogId(ownerId, input.catalogId);
  if (alreadyOwned !== null) {
    return {
      book: alreadyOwned,
      alreadyImported: true,
      replayed: false,
    };
  }

  if (deps.books.findByContentFingerprint) {
    const duplicateByHash = await deps.books.findByContentFingerprint(ownerId, normalizedSha256);
    if (duplicateByHash !== null) {
      deps.logger?.info("catalog.import.duplicate_hash", {
        format: input.format,
        storageTarget: input.storageTarget,
      });
      return {
        book: duplicateByHash,
        alreadyImported: true,
        replayed: false,
      };
    }
  }

  if (!isFormatEnabled(input.format)) {
    throw new CatalogServiceError(
      "CATALOG_FORMAT_UNSUPPORTED",
      415,
      `The ${String(input.format).toUpperCase()} format isn't supported for import.`,
    );
  }

  if (input.byteSize > CATALOG_LIMITS.manifestMaxBytes) {
    throw new CatalogServiceError(
      "CATALOG_FILE_TOO_LARGE",
      413,
      "This file is too large to import.",
    );
  }

  const entry = await deps.entries.findByCatalogId(input.catalogId, now);
  if (entry === null) {
    throw new CatalogServiceError("CATALOG_ITEM_NOT_FOUND", 404, "We couldn't find that book.");
  }

  if (!isPublicCatalogLicense(entry.licenseStatus)) {
    throw new CatalogServiceError(
      "CATALOG_RIGHTS_RESTRICTED",
      403,
      "This book can't be imported into your library.",
    );
  }

  const asset = entry.assets.find((a) => a.assetId === input.assetId);
  if (!asset || asset.format !== input.format) {
    throw new CatalogServiceError(
      "CATALOG_ITEM_NOT_FOUND",
      404,
      "We couldn't find this book in the format you selected.",
    );
  }

  const book: BookRecord = {
    publicId: deps.ids.generate(),
    ownerId,
    title: entry.title,
    authors: entry.authors,
    description: entry.description,
    language: entry.languages[0],
    format: input.format,
    originalFileName: input.originalFilename,
    fileSizeBytes: input.byteSize,
    contentFingerprint: normalizedSha256,
    sources: [
      {
        kind: input.storageTarget === "google_drive" ? "google_drive" : "web_upload",
        ...(input.driveFileId !== undefined ? { driveFileId: input.driveFileId } : {}),
        isLectorManaged: input.storageTarget === "google_drive",
        importedAt: now,
      },
    ],
    sourceType: "open_catalog",
    catalogProvenance: {
      catalogId: entry.catalogId,
      source: entry.source,
      externalId: entry.externalId,
      assetId: input.assetId,
      licenseStatus: entry.licenseStatus,
      attributionUrl: entry.attributionUrl,
      originalFilename: input.originalFilename,
      sha256: normalizedSha256,
      importedAt: now.toISOString(),
    },
    status: "want_to_read",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
  };

  const created = await deps.books.create(book);
  await deps.receipts.recordReceipt(
    ownerId,
    input.operationId,
    created.publicId,
    normalizedSha256,
    entry.catalogId,
  );

  deps.logger?.info("catalog.import.ok", {
    source: entry.source,
    format: input.format,
    storageTarget: input.storageTarget,
  });

  return {
    book: created,
    alreadyImported: false,
    replayed: false,
  };
}
