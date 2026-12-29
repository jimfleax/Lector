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
      return "This annotation was modified elsewhere. Refresh to load the latest version and try again.";
    }
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "NOT_FOUND":
        return "The requested annotation was not found.";
      case "VALIDATION_ERROR":
        return "Invalid annotation data. Please check your input.";
      default:
        return "Unable to complete the annotation request. Please try again.";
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

export function useAnnotations(
  api: AnnotationsApiClient,
  options: UseAnnotationsOptions = {},
): UseAnnotationsResult {
  const { bookId, autoLoad = false, initialFilters } = options;

  const [items, setItems] = useState<readonly AnnotationRecord[]>([]);
  const [filters, setFiltersState] = useState<AnnotationFilters>(() => ({
    ...initialFilters,
    ...(bookId !== undefined ? { bookId } : {}),
  }));
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const nextCursorRef = useRef(nextCursor);
  nextCursorRef.current = nextCursor;

  const hasLoadedAnnotationsRef = useRef(false);
  const lastAnnotationsSigRef = useRef<string | null>(null);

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
      if (overrideFilters !== undefined) {
        setFiltersState(overrideFilters);
        filtersRef.current = overrideFilters;
      }
      const isInitialLoad = overrideFilters !== undefined || !hasLoadedAnnotationsRef.current;
      if (isInitialLoad) {
        setLoading(true);
        setErrorMessage(null);
      } else {
        setRefreshing(true);
        setErrorMessage(null);
      }
      const result = await performFetchAnnotations(api, targetFilters);
      if (result.ok) {
        hasLoadedAnnotationsRef.current = true;
        const nextSig = JSON.stringify({
          items: result.items,
          nextCursor: result.nextCursor,
        });
        if (nextSig !== lastAnnotationsSigRef.current) {
          lastAnnotationsSigRef.current = nextSig;
          setItems(result.items);
          setNextCursor(result.nextCursor);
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
    [api],
  );

  const loadMore = useCallback(async (): Promise<void> => {
    const cursor = nextCursorRef.current;
    if (cursor === null || cursor === "") {
      return;
    }
    setLoadingMore(true);
    setErrorMessage(null);
    const result = await performFetchAnnotations(api, filtersRef.current, cursor);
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
      return result.item;
    },
    [api],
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
      return result.item;
    },
    [api],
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
      return true;
    },
    [api],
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
