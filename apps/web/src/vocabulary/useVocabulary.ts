import type {
  CreateVocabularyRequest,
  UpdateVocabularyRequest,
  VocabReviewStatus,
  VocabularyEntry,
  VocabularyListQuery,
} from "@lector/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeSwrSignature,
  invalidateSwrCache,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "../lib/swr-cache.js";
import { type VocabularyApiClient, VocabularyApiError } from "./api.js";

export interface VocabularyFilters {
  readonly q: string;
  readonly reviewStatus?: VocabReviewStatus | undefined;
  readonly bookId?: string | undefined;
}

export interface UseVocabularyOptions {
  readonly accountId?: string | null | undefined;
  /** Defaults to false so callers opt in to fetching on mount. */
  readonly autoLoad?: boolean;
  readonly initialQuery?: string;
  readonly initialReviewStatus?: VocabReviewStatus | undefined;
  readonly initialBookId?: string | undefined;
  readonly limit?: number;
}

export interface UseVocabularyResult {
  readonly entries: readonly VocabularyEntry[];
  readonly q: string;
  readonly reviewStatus?: VocabReviewStatus | undefined;
  readonly bookId?: string | undefined;
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly refreshing?: boolean;
  readonly loadingMore?: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly conflict: boolean;
  setQuery(q: string): void;
  setReviewStatus(status: VocabReviewStatus | undefined): void;
  setBookId(bookId: string | undefined): void;
  clearError(): void;
  refresh(overrides?: Partial<VocabularyFilters>): Promise<void>;
  loadMore(): Promise<void>;
  createEntry(input: CreateVocabularyRequest): Promise<VocabularyEntry | null>;
  updateEntry(entryId: string, input: UpdateVocabularyRequest): Promise<VocabularyEntry | null>;
  deleteEntry(entryId: string): Promise<boolean>;
}

export function isVocabularyConflictError(error: unknown): boolean {
  if (!(error instanceof VocabularyApiError)) {
    return false;
  }
  return error.status === 409 || error.code === "CONFLICT" || error.code === "REVISION_CONFLICT";
}

export function toSafeVocabularyErrorMessage(error: unknown): string {
  if (error instanceof VocabularyApiError) {
    if (isVocabularyConflictError(error)) {
      return "This word changed on another device. Refresh to see the latest version, then try again.";
    }
    switch (error.code) {
      case "CSRF_REJECTED":
        return "That request expired for your safety. Refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "You've been signed out. Please sign in again to continue.";
      case "NOT_FOUND":
        return "We couldn't find that saved word. It may have been deleted.";
      case "VALIDATION_ERROR":
        return "Please check your word and note, then try again.";
      default:
        return "Couldn't update your vocabulary right now. Please try again in a moment.";
    }
  }
  return "Something went wrong. Please try again.";
}

export function buildVocabularyListQuery(
  filters: VocabularyFilters,
  pagination: { readonly cursor?: string; readonly limit?: number } = {},
): Partial<VocabularyListQuery> {
  const query: Partial<VocabularyListQuery> = {};
  const trimmedQ = filters.q.trim();
  if (trimmedQ !== "") {
    query.q = trimmedQ;
  }
  if (filters.reviewStatus !== undefined) {
    query.reviewStatus = filters.reviewStatus;
  }
  if (filters.bookId !== undefined && filters.bookId !== "") {
    query.bookId = filters.bookId;
  }
  if (pagination.cursor !== undefined && pagination.cursor !== "") {
    query.cursor = pagination.cursor;
  }
  if (pagination.limit !== undefined) {
    query.limit = pagination.limit;
  }
  return query;
}

export function applyTombstoneRemoval(
  entries: readonly VocabularyEntry[],
  deletedId: string,
): readonly VocabularyEntry[] {
  return entries.filter((entry) => entry.publicId !== deletedId);
}

export function upsertEntry(
  entries: readonly VocabularyEntry[],
  next: VocabularyEntry,
): readonly VocabularyEntry[] {
  if (next.deletedAt !== undefined && next.deletedAt !== null) {
    return applyTombstoneRemoval(entries, next.publicId);
  }
  const index = entries.findIndex((entry) => entry.publicId === next.publicId);
  if (index === -1) {
    return [next, ...entries];
  }
  return entries.map((entry, idx) => (idx === index ? next : entry));
}

export function mergeUniqueEntries(
  existing: readonly VocabularyEntry[],
  incoming: readonly VocabularyEntry[],
): readonly VocabularyEntry[] {
  const seen = new Set(existing.map((entry) => entry.publicId));
  const appended: VocabularyEntry[] = [];
  for (const entry of incoming) {
    if (entry.deletedAt !== undefined && entry.deletedAt !== null) {
      continue;
    }
    if (!seen.has(entry.publicId)) {
      seen.add(entry.publicId);
      appended.push(entry);
    }
  }
  return [...existing, ...appended];
}

interface CachedVocabularyPayload {
  readonly items: readonly VocabularyEntry[];
  readonly nextCursor: string | null;
}

function normalizeCacheScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function vocabularyCacheKey(filters: VocabularyFilters, limit?: number): string {
  return `vocabulary:${computeSwrSignature(buildVocabularyListQuery(filters, limit !== undefined ? { limit } : {}))}`;
}

export function useVocabulary(
  api: VocabularyApiClient,
  options: UseVocabularyOptions = {},
): UseVocabularyResult {
  const {
    accountId,
    autoLoad = false,
    initialQuery = "",
    initialReviewStatus,
    initialBookId,
    limit,
  } = options;
  const cacheScope = normalizeCacheScope(accountId);

  const initialCached =
    cacheScope !== null
      ? readSwrCache<CachedVocabularyPayload>(
          cacheScope,
          vocabularyCacheKey(
            { q: initialQuery, reviewStatus: initialReviewStatus, bookId: initialBookId },
            limit,
          ),
        )
      : null;

  const [entries, setEntries] = useState<readonly VocabularyEntry[]>(
    () => initialCached?.data.items ?? [],
  );
  const [q, setQuery] = useState(initialQuery);
  const [reviewStatus, setReviewStatus] = useState<VocabReviewStatus | undefined>(
    initialReviewStatus,
  );
  const [bookId, setBookId] = useState<string | undefined>(initialBookId);
  const [nextCursor, setNextCursor] = useState<string | null>(
    () => initialCached?.data.nextCursor ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const hasLoadedRef = useRef(initialCached !== null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const lastEntriesSigRef = useRef<string | null>(initialCached?.sig ?? null);
  const requestGenRef = useRef(0);
  const selfInvalidatingRef = useRef(false);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    const cached = readSwrCache<CachedVocabularyPayload>(
      cacheScope,
      vocabularyCacheKey({ q, reviewStatus, bookId }, limit),
    );
    if (cached) {
      hasLoadedRef.current = true;
      if (cached.sig !== lastEntriesSigRef.current) {
        lastEntriesSigRef.current = cached.sig;
        setEntries(cached.data.items);
        setNextCursor(cached.data.nextCursor);
      }
    }
  }, [bookId, cacheScope, limit, q, reviewStatus]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
    setConflict(false);
  }, []);

  const recordError = useCallback((error: unknown) => {
    setConflict(isVocabularyConflictError(error));
    setErrorMessage(toSafeVocabularyErrorMessage(error));
  }, []);

  const refresh = useCallback(
    async (overrides: Partial<VocabularyFilters> = {}) => {
      const filters: VocabularyFilters = {
        q: overrides.q !== undefined ? overrides.q : q,
        reviewStatus: "reviewStatus" in overrides ? overrides.reviewStatus : reviewStatus,
        bookId: "bookId" in overrides ? overrides.bookId : bookId,
      };
      const targetKey = vocabularyCacheKey(filters, limit);
      if (Object.keys(overrides).length > 0 && cacheScope !== null) {
        const cached = readSwrCache<CachedVocabularyPayload>(cacheScope, targetKey);
        if (cached) {
          hasLoadedRef.current = true;
          lastEntriesSigRef.current = cached.sig;
          setEntries(cached.data.items);
          setNextCursor(cached.data.nextCursor);
        }
      }
      requestGenRef.current += 1;
      const requestGen = requestGenRef.current;
      const hasVisibleEntries = hasLoadedRef.current || entriesRef.current.length > 0;
      const isInitialLoad = !hasVisibleEntries;
      if (isInitialLoad) {
        setLoading(true);
        setErrorMessage(null);
        setConflict(false);
      } else {
        setRefreshing(true);
        setErrorMessage(null);
        setConflict(false);
      }
      try {
        const page = await api.listVocabulary(
          buildVocabularyListQuery(filters, limit !== undefined ? { limit } : {}),
        );
        if (requestGen !== requestGenRef.current) {
          return;
        }
        hasLoadedRef.current = true;
        const filtered = page.items.filter((entry) => entry.deletedAt == null);
        const payload: CachedVocabularyPayload = { items: filtered, nextCursor: page.nextCursor };
        const nextSig = computeSwrSignature(payload);
        if (nextSig !== lastEntriesSigRef.current) {
          lastEntriesSigRef.current = nextSig;
          setEntries(filtered);
          setNextCursor(page.nextCursor);
        }
        if (cacheScope !== null) {
          writeSwrCache(cacheScope, targetKey, payload, { sig: nextSig });
        }
      } catch (error) {
        if (requestGen !== requestGenRef.current) {
          return;
        }
        recordError(error);
      } finally {
        if (requestGen === requestGenRef.current) {
          if (isInitialLoad) {
            setLoading(false);
          } else {
            setRefreshing(false);
          }
        }
      }
    },
    [api, bookId, cacheScope, limit, q, recordError, reviewStatus],
  );

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refresh();
  }, [autoLoad, refresh]);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    return subscribeSwrInvalidation(cacheScope, "vocabulary:", () => {
      if (selfInvalidatingRef.current) {
        return;
      }
      void refresh();
    });
  }, [cacheScope, refresh]);

  const invalidateFromSelf = useCallback(() => {
    if (cacheScope === null) {
      return;
    }
    selfInvalidatingRef.current = true;
    try {
      invalidateSwrCache(cacheScope, "vocabulary:");
    } finally {
      selfInvalidatingRef.current = false;
    }
  }, [cacheScope]);

  const loadMore = useCallback(async () => {
    if (nextCursor === null) {
      return;
    }
    const requestGen = requestGenRef.current;
    setLoadingMore(true);
    setErrorMessage(null);
    setConflict(false);
    try {
      const page = await api.listVocabulary(
        buildVocabularyListQuery(
          { q, reviewStatus, bookId },
          limit !== undefined ? { cursor: nextCursor, limit } : { cursor: nextCursor },
        ),
      );
      if (requestGen !== requestGenRef.current) {
        return;
      }
      setEntries((prev) => mergeUniqueEntries(prev, page.items));
      setNextCursor(page.nextCursor);
    } catch (error) {
      if (requestGen !== requestGenRef.current) {
        return;
      }
      recordError(error);
    } finally {
      if (requestGen === requestGenRef.current) {
        setLoadingMore(false);
      }
    }
  }, [api, bookId, limit, nextCursor, q, recordError, reviewStatus]);

  const createEntry = useCallback(
    async (input: CreateVocabularyRequest): Promise<VocabularyEntry | null> => {
      setBusy(true);
      setErrorMessage(null);
      setConflict(false);
      try {
        const created = await api.createVocabularyEntry(input);
        setEntries((prev) => upsertEntry(prev, created));
        invalidateFromSelf();
        return created;
      } catch (error) {
        recordError(error);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, invalidateFromSelf, recordError],
  );

  const updateEntry = useCallback(
    async (entryId: string, input: UpdateVocabularyRequest): Promise<VocabularyEntry | null> => {
      setBusy(true);
      setErrorMessage(null);
      setConflict(false);
      try {
        const updated = await api.updateVocabularyEntry(entryId, input);
        setEntries((prev) => upsertEntry(prev, updated));
        invalidateFromSelf();
        return updated;
      } catch (error) {
        recordError(error);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, invalidateFromSelf, recordError],
  );

  const deleteEntry = useCallback(
    async (entryId: string): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      setConflict(false);
      try {
        const tombstone = await api.deleteVocabularyEntry(entryId);
        setEntries((prev) => applyTombstoneRemoval(prev, tombstone.publicId));
        invalidateFromSelf();
        return true;
      } catch (error) {
        recordError(error);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [api, invalidateFromSelf, recordError],
  );

  return {
    entries,
    q,
    reviewStatus,
    bookId,
    nextCursor,
    loading,
    refreshing,
    loadingMore,
    busy,
    errorMessage,
    conflict,
    setQuery,
    setReviewStatus,
    setBookId,
    clearError,
    refresh,
    loadMore,
    createEntry,
    updateEntry,
    deleteEntry,
  };
}
