import type {
  CreateVocabularyRequest,
  UpdateVocabularyRequest,
  VocabReviewStatus,
  VocabularyEntry,
  VocabularyListQuery,
} from "@lector/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { type VocabularyApiClient, VocabularyApiError } from "./api.js";

export interface VocabularyFilters {
  readonly q: string;
  readonly reviewStatus?: VocabReviewStatus | undefined;
  readonly bookId?: string | undefined;
}

export interface UseVocabularyOptions {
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
      return "This entry was updated elsewhere. Refresh and try again.";
    }
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "NOT_FOUND":
        return "Vocabulary entry was not found.";
      case "VALIDATION_ERROR":
        return "Invalid vocabulary data. Please check your input.";
      default:
        return "Unable to complete the vocabulary request. Please try again.";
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

export function useVocabulary(
  api: VocabularyApiClient,
  options: UseVocabularyOptions = {},
): UseVocabularyResult {
  const {
    autoLoad = false,
    initialQuery = "",
    initialReviewStatus,
    initialBookId,
    limit,
  } = options;

  const [entries, setEntries] = useState<readonly VocabularyEntry[]>([]);
  const [q, setQuery] = useState(initialQuery);
  const [reviewStatus, setReviewStatus] = useState<VocabReviewStatus | undefined>(
    initialReviewStatus,
  );
  const [bookId, setBookId] = useState<string | undefined>(initialBookId);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const hasLoadedRef = useRef(false);
  const lastEntriesSigRef = useRef<string | null>(null);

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
      const isInitialLoad = !hasLoadedRef.current || Object.keys(overrides).length > 0;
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
        hasLoadedRef.current = true;
        const filtered = page.items.filter((entry) => entry.deletedAt == null);
        const nextSig = JSON.stringify({ items: filtered, nextCursor: page.nextCursor });
        if (nextSig !== lastEntriesSigRef.current) {
          lastEntriesSigRef.current = nextSig;
          setEntries(filtered);
          setNextCursor(page.nextCursor);
        }
      } catch (error) {
        recordError(error);
      } finally {
        if (isInitialLoad) {
          setLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    },
    [api, bookId, limit, q, recordError, reviewStatus],
  );

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refresh();
  }, [autoLoad, refresh]);

  const loadMore = useCallback(async () => {
    if (nextCursor === null) {
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    setConflict(false);
    try {
      const page = await api.listVocabulary(
        buildVocabularyListQuery(
          { q, reviewStatus, bookId },
          limit !== undefined ? { cursor: nextCursor, limit } : { cursor: nextCursor },
        ),
      );
      setEntries((prev) => mergeUniqueEntries(prev, page.items));
      setNextCursor(page.nextCursor);
    } catch (error) {
      recordError(error);
    } finally {
      setLoading(false);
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
        return created;
      } catch (error) {
        recordError(error);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, recordError],
  );

  const updateEntry = useCallback(
    async (entryId: string, input: UpdateVocabularyRequest): Promise<VocabularyEntry | null> => {
      setBusy(true);
      setErrorMessage(null);
      setConflict(false);
      try {
        const updated = await api.updateVocabularyEntry(entryId, input);
        setEntries((prev) => upsertEntry(prev, updated));
        return updated;
      } catch (error) {
        recordError(error);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, recordError],
  );

  const deleteEntry = useCallback(
    async (entryId: string): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      setConflict(false);
      try {
        const tombstone = await api.deleteVocabularyEntry(entryId);
        setEntries((prev) => applyTombstoneRemoval(prev, tombstone.publicId));
        return true;
      } catch (error) {
        recordError(error);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [api, recordError],
  );

  return {
    entries,
    q,
    reviewStatus,
    bookId,
    nextCursor,
    loading,
    refreshing,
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
