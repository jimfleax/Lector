import type {
  AnchorState,
  AnnotationListQuery,
  AnnotationRecord,
  AnnotationType,
  CreateAnnotationRequest,
  TombstoneDeleteData,
  UpdateAnnotationRequest,
} from "@lector/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeSwrSignature,
  invalidateSwrCache,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "../lib/swr-cache.js";
import { type AnnotationsApiClient, AnnotationsApiError } from "./api.js";

export interface AnnotationFilters {
  readonly bookId?: string | undefined;
  readonly type?: AnnotationType | undefined;
  readonly q?: string | undefined;
  readonly anchorState?: AnchorState | undefined;
  readonly includeDeleted?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface UseAnnotationsOptions {
  readonly accountId?: string | null | undefined;
  readonly bookId?: string | undefined;
  readonly autoLoad?: boolean | undefined;
  readonly initialFilters?: Partial<AnnotationFilters> | undefined;
}

export interface UseAnnotationsResult {
  readonly items: readonly AnnotationRecord[];
  readonly filters: AnnotationFilters;
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly refreshing?: boolean;
  readonly loadingMore: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  setFilters(next: AnnotationFilters | ((prev: AnnotationFilters) => AnnotationFilters)): void;
  clearError(): void;
  load(overrideFilters?: AnnotationFilters): Promise<void>;
  loadMore(): Promise<void>;
  createAnnotation(input: CreateAnnotationRequest): Promise<AnnotationRecord | null>;
  updateAnnotation(
    annotationId: string,
    input: UpdateAnnotationRequest,
  ): Promise<AnnotationRecord | null>;
  deleteAnnotation(annotationId: string): Promise<boolean>;
}

export function toSafeAnnotationErrorMessage(error: unknown): string {
  if (error instanceof AnnotationsApiError) {
    if (error.status === 409 || error.code === "CONFLICT") {
      return "This note changed on another device. Refresh to see the latest version, then try again.";
    }
    switch (error.code) {
      case "CSRF_REJECTED":
        return "That request expired for your safety. Refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "You've been signed out. Please sign in again to continue.";
      case "NOT_FOUND":
        return "We couldn't find that highlight or note. It may have been deleted.";
      case "VALIDATION_ERROR":
        return "Please check your highlight or note and try again.";
      default:
        return "Couldn't save your change right now. Please try again in a moment.";
    }
  }
  return "Something went wrong. Please try again.";
}

export function buildAnnotationListQuery(
  filters: AnnotationFilters,
  cursor?: string,
): Partial<AnnotationListQuery> {
  const query: Partial<AnnotationListQuery> = {};
  if (filters.bookId !== undefined && filters.bookId !== "") {
    query.bookId = filters.bookId;
  }
  if (filters.type !== undefined) {
    query.type = filters.type;
  }
  const trimmedQ = filters.q?.trim();
  if (trimmedQ !== undefined && trimmedQ !== "") {
    query.q = trimmedQ;
  }
  if (filters.anchorState !== undefined) {
    query.anchorState = filters.anchorState;
  }
  if (filters.includeDeleted === true) {
    query.includeDeleted = true;
  }
  if (filters.limit !== undefined) {
    query.limit = filters.limit;
  }
  if (cursor !== undefined && cursor !== "") {
    query.cursor = cursor;
  }
  return query;
}

export function removeTombstonedAnnotation(
  items: readonly AnnotationRecord[],
  tombstone: TombstoneDeleteData,
  includeDeleted: boolean,
): readonly AnnotationRecord[] {
  if (includeDeleted) {
    return items.map((item) =>
      item.publicId === tombstone.publicId
        ? { ...item, deletedAt: tombstone.deletedAt, revision: tombstone.revision }
        : item,
    );
  }
  return items.filter((item) => item.publicId !== tombstone.publicId);
}

export type FetchAnnotationsResult =
  | {
      readonly ok: true;
      readonly items: readonly AnnotationRecord[];
      readonly nextCursor: string | null;
    }
  | { readonly ok: false; readonly errorMessage: string };

export async function performFetchAnnotations(
  api: AnnotationsApiClient,
  filters: AnnotationFilters,
  cursor?: string,
): Promise<FetchAnnotationsResult> {
  try {
    const query = buildAnnotationListQuery(filters, cursor);
    if (query.bookId !== undefined) {
      const { bookId, ...bookQuery } = query;
      const page = await api.listBookAnnotations(bookId, bookQuery);
      return { ok: true, items: page.items, nextCursor: page.nextCursor };
    }
    const page = await api.listAnnotations(query);
    return { ok: true, items: page.items, nextCursor: page.nextCursor };
  } catch (error) {
    return { ok: false, errorMessage: toSafeAnnotationErrorMessage(error) };
  }
}

export type MutateAnnotationResult =
  | { readonly ok: true; readonly item: AnnotationRecord }
  | { readonly ok: false; readonly errorMessage: string };

export async function performCreateAnnotation(
  api: AnnotationsApiClient,
  input: CreateAnnotationRequest,
): Promise<MutateAnnotationResult> {
  try {
    const item = await api.createAnnotation(input);
    return { ok: true, item };
  } catch (error) {
    return { ok: false, errorMessage: toSafeAnnotationErrorMessage(error) };
  }
}

export async function performUpdateAnnotation(
  api: AnnotationsApiClient,
  annotationId: string,
  input: UpdateAnnotationRequest,
): Promise<MutateAnnotationResult> {
  try {
    const item = await api.updateAnnotation(annotationId, input);
    return { ok: true, item };
  } catch (error) {
    return { ok: false, errorMessage: toSafeAnnotationErrorMessage(error) };
  }
}

export type DeleteAnnotationResult =
  | { readonly ok: true; readonly tombstone: TombstoneDeleteData }
  | { readonly ok: false; readonly errorMessage: string };

export async function performDeleteAnnotation(
  api: AnnotationsApiClient,
  annotationId: string,
): Promise<DeleteAnnotationResult> {
  try {
    const tombstone = await api.deleteAnnotation(annotationId);
    return { ok: true, tombstone };
  } catch (error) {
    return { ok: false, errorMessage: toSafeAnnotationErrorMessage(error) };
  }
}

interface CachedAnnotationsPayload {
  readonly items: readonly AnnotationRecord[];
  readonly nextCursor: string | null;
}

function normalizeCacheScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function annotationsCacheKey(filters: AnnotationFilters): string {
  return `annotations:${computeSwrSignature(buildAnnotationListQuery(filters))}`;
}

export function useAnnotations(
  api: AnnotationsApiClient,
  options: UseAnnotationsOptions = {},
): UseAnnotationsResult {
  const { accountId, bookId, autoLoad = false, initialFilters } = options;
  const cacheScope = normalizeCacheScope(accountId);

  const initialFilterState: AnnotationFilters = {
    ...initialFilters,
    ...(bookId !== undefined ? { bookId } : {}),
  };
  const initialCached =
    cacheScope !== null
      ? readSwrCache<CachedAnnotationsPayload>(cacheScope, annotationsCacheKey(initialFilterState))
      : null;

  const [items, setItems] = useState<readonly AnnotationRecord[]>(
    () => initialCached?.data.items ?? [],
  );
  const [filters, setFiltersState] = useState<AnnotationFilters>(initialFilterState);
  const [nextCursor, setNextCursor] = useState<string | null>(
    () => initialCached?.data.nextCursor ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const itemsRef = useRef(items);
  itemsRef.current = items;

  const nextCursorRef = useRef(nextCursor);
  nextCursorRef.current = nextCursor;

  const hasLoadedAnnotationsRef = useRef(initialCached !== null);
  const lastAnnotationsSigRef = useRef<string | null>(initialCached?.sig ?? null);
  const requestGenRef = useRef(0);
  const selfInvalidatingRef = useRef(false);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    const cached = readSwrCache<CachedAnnotationsPayload>(
      cacheScope,
      annotationsCacheKey(filtersRef.current),
    );
    if (cached) {
      hasLoadedAnnotationsRef.current = true;
      if (cached.sig !== lastAnnotationsSigRef.current) {
        lastAnnotationsSigRef.current = cached.sig;
        setItems(cached.data.items);
        setNextCursor(cached.data.nextCursor);
      }
    }
  }, [cacheScope]);

  const setFilters = useCallback(
    (next: AnnotationFilters | ((prev: AnnotationFilters) => AnnotationFilters)) => {
      setFiltersState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        filtersRef.current = resolved;
        return resolved;
      });
    },
    [],
  );

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const load = useCallback(
    async (overrideFilters?: AnnotationFilters): Promise<void> => {
      const targetFilters = overrideFilters ?? filtersRef.current;
      const targetKey = annotationsCacheKey(targetFilters);
      if (overrideFilters !== undefined) {
        setFiltersState(overrideFilters);
        filtersRef.current = overrideFilters;
        if (cacheScope !== null) {
          const cached = readSwrCache<CachedAnnotationsPayload>(cacheScope, targetKey);
          if (cached) {
            hasLoadedAnnotationsRef.current = true;
            lastAnnotationsSigRef.current = cached.sig;
            setItems(cached.data.items);
            setNextCursor(cached.data.nextCursor);
          }
        }
      }
      requestGenRef.current += 1;
      const requestGen = requestGenRef.current;
      const hasVisibleItems = hasLoadedAnnotationsRef.current || itemsRef.current.length > 0;
      const isInitialLoad = !hasVisibleItems;
      if (isInitialLoad) {
        setLoading(true);
        setErrorMessage(null);
      } else {
        setRefreshing(true);
        setErrorMessage(null);
      }
      const result = await performFetchAnnotations(api, targetFilters);
      if (requestGen !== requestGenRef.current) {
        return;
      }
      if (result.ok) {
        hasLoadedAnnotationsRef.current = true;
        const payload: CachedAnnotationsPayload = {
          items: result.items,
          nextCursor: result.nextCursor,
        };
        const nextSig = computeSwrSignature(payload);
        if (nextSig !== lastAnnotationsSigRef.current) {
          lastAnnotationsSigRef.current = nextSig;
          setItems(result.items);
          setNextCursor(result.nextCursor);
        }
        if (cacheScope !== null) {
          writeSwrCache(cacheScope, targetKey, payload, { sig: nextSig });
        }
      } else {
        setErrorMessage(result.errorMessage);
      }
      if (isInitialLoad) {
        setLoading(false);
      } else {
        setRefreshing(false);
      }
    },
    [api, cacheScope],
  );

  const loadMore = useCallback(async (): Promise<void> => {
    const cursor = nextCursorRef.current;
    if (cursor === null || cursor === "") {
      return;
    }
    const requestGen = requestGenRef.current;
    setLoadingMore(true);
    setErrorMessage(null);
    const result = await performFetchAnnotations(api, filtersRef.current, cursor);
    if (requestGen !== requestGenRef.current) {
      return;
    }
    if (result.ok) {
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.publicId));
        return [...prev, ...result.items.filter((item) => !seen.has(item.publicId))];
      });
      setNextCursor(result.nextCursor);
    } else {
      setErrorMessage(result.errorMessage);
    }
    setLoadingMore(false);
  }, [api]);

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void load();
  }, [autoLoad, load]);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    return subscribeSwrInvalidation(cacheScope, "annotations:", () => {
      if (selfInvalidatingRef.current) {
        return;
      }
      void load();
    });
  }, [cacheScope, load]);

  const invalidateFromSelf = useCallback(() => {
    if (cacheScope === null) {
      return;
    }
    selfInvalidatingRef.current = true;
    try {
      invalidateSwrCache(cacheScope, "annotations:");
    } finally {
      selfInvalidatingRef.current = false;
    }
  }, [cacheScope]);

  const createAnnotation = useCallback(
    async (input: CreateAnnotationRequest): Promise<AnnotationRecord | null> => {
      setBusy(true);
      setErrorMessage(null);
      const result = await performCreateAnnotation(api, input);
      setBusy(false);
      if (!result.ok) {
        setErrorMessage(result.errorMessage);
        return null;
      }
      setItems((prev) => [
        result.item,
        ...prev.filter((item) => item.publicId !== result.item.publicId),
      ]);
      invalidateFromSelf();
      return result.item;
    },
    [api, invalidateFromSelf],
  );

  const updateAnnotation = useCallback(
    async (
      annotationId: string,
      input: UpdateAnnotationRequest,
    ): Promise<AnnotationRecord | null> => {
      setBusy(true);
      setErrorMessage(null);
      const result = await performUpdateAnnotation(api, annotationId, input);
      setBusy(false);
      if (!result.ok) {
        setErrorMessage(result.errorMessage);
        return null;
      }
      setItems((prev) =>
        prev.map((item) => (item.publicId === result.item.publicId ? result.item : item)),
      );
      invalidateFromSelf();
      return result.item;
    },
    [api, invalidateFromSelf],
  );

  const deleteAnnotation = useCallback(
    async (annotationId: string): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      const result = await performDeleteAnnotation(api, annotationId);
      setBusy(false);
      if (!result.ok) {
        setErrorMessage(result.errorMessage);
        return false;
      }
      const includeDeleted = filtersRef.current.includeDeleted === true;
      setItems((prev) => removeTombstonedAnnotation(prev, result.tombstone, includeDeleted));
      invalidateFromSelf();
      return true;
    },
    [api, invalidateFromSelf],
  );

  return {
    items,
    filters,
    nextCursor,
    loading,
    refreshing,
    loadingMore,
    busy,
    errorMessage,
    setFilters,
    clearError,
    load,
    loadMore,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
  };
}
