import type {
  BookFormat,
  BookRecord,
  CatalogAssetDto,
  CatalogBookDto,
  CatalogImportResponseData,
  CatalogSourceStatus,
} from "@lector/contracts";
import { createLibraryBookMatcher } from "@lector/domain";
import {
  type ImportFileInput,
  ImportValidationError,
  type ValidatedImportResult,
  validateImportFile,
} from "@lector/reader-core";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  PUBLIC_SWR_SCOPE,
  computeSwrSignature,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "../lib/swr-cache.js";
import {
  CatalogApiError,
  type CatalogApiClient,
  type CatalogSearchParams,
  type CatalogSuggestionsParams,
  createCatalogApiClient,
  generateOperationId,
} from "./catalog-api.js";

export const CATALOG_SUGGESTIONS_PREFIX = "catalog:suggestions:";

interface CachedCatalogSuggestions {
  readonly items: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
}

export function buildCatalogSuggestionsKey(filter?: CatalogSuggestionsParams): string {
  return `${CATALOG_SUGGESTIONS_PREFIX}${computeSwrSignature(filter ?? {})}`;
}

const FORMAT_PRIORITY: readonly BookFormat[] = ["epub", "pdf", "txt", "html"];

export interface CatalogFileStore {
  saveFile(publicId: string, file: File): Promise<unknown>;
  saveValidatedBytes?(
    publicId: string,
    bytes: Uint8Array,
    meta: {
      readonly fileName: string;
      readonly contentType?: string | undefined;
      readonly file?: File | undefined;
    },
  ): Promise<unknown>;
}

export interface UseCatalogOptions {
  readonly apiClient?: CatalogApiClient;
  readonly fileStore?: CatalogFileStore;
  readonly validateFn?: (input: ImportFileInput) => Promise<ValidatedImportResult>;
  readonly autoLoadSuggestions?: boolean;
  readonly onImported?: (book: BookRecord, file?: File) => void;
}

export interface RunCatalogImportPipelineOptions {
  readonly book: CatalogBookDto;
  readonly preferredFormat?: BookFormat;
  readonly apiClient: CatalogApiClient;
  readonly fileStore?: CatalogFileStore;
  readonly validateFn?: (input: ImportFileInput) => Promise<ValidatedImportResult>;
  readonly operationId?: string;
  readonly signal?: AbortSignal;
}

export interface UseCatalogResult {
  readonly suggestions: readonly CatalogBookDto[];
  readonly searchResults: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly loadingSuggestions: boolean;
  readonly loadingSearch: boolean;
  readonly hasSearched: boolean;
  readonly importingId: string | null;
  readonly error: string | null;
  readonly suggestionsError: string | null;
  readonly searchError: string | null;
  readonly importError: string | null;
  loadSuggestions(filter?: CatalogSuggestionsParams): Promise<void>;
  search(query: CatalogSearchParams): Promise<void>;
  addToLibrary(book: CatalogBookDto, preferredFormat?: BookFormat): Promise<BookRecord | null>;
  unmarkLibraryBook(libraryBookPublicId: string): void;
}

export function selectBestCatalogAsset(
  assets: readonly CatalogAssetDto[],
  preferredFormat?: BookFormat,
): CatalogAssetDto | null {
  if (assets.length === 0) {
    return null;
  }
  if (preferredFormat) {
    const exact = assets.find((asset) => asset.format === preferredFormat);
    if (exact) {
      return exact;
    }
  }
  for (const format of FORMAT_PRIORITY) {
    const match = assets.find((asset) => asset.format === format);
    if (match) {
      return match;
    }
  }
  return assets[0] ?? null;
}

export function toSafeCatalogErrorMessage(error: unknown): string {
  if (error instanceof CatalogApiError) {
    if (error.status === 429 && error.retryAfterSec !== undefined) {
      return `Too many requests. Please try again in ${error.retryAfterSec} seconds.`;
    }
    return error.message;
  }
  if (error instanceof ImportValidationError) {
    return `This book file couldn’t be added: ${error.message}`;
  }
  if (error instanceof TypeError) {
    return "Offline — check your internet connection and try again.";
  }
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message;
  }
  return "Couldn’t load the catalog right now. Please try again.";
}

const CATALOG_SOURCE_LABELS: Readonly<Record<string, string>> = {
  gutenberg: "Project Gutenberg",
  openlibrary_ia: "Open Library",
  openlibrary: "Open Library",
  standard_ebooks: "Standard Ebooks",
};

function formatCatalogSourceLabel(source: string): string {
  return (
    CATALOG_SOURCE_LABELS[source] ??
    source.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())
  );
}

export function formatCatalogSourcesStatus(
  statuses: readonly CatalogSourceStatus[],
): string | null {
  const degraded = statuses.filter(
    (item) => item.status !== "ok" && item.status !== "cached" && item.status !== "skipped",
  );
  if (degraded.length === 0) {
    return null;
  }
  const labels = degraded.map((item) => {
    const sourceLabel = formatCatalogSourceLabel(item.source);
    if (item.status === "timeout") {
      return `${sourceLabel} took too long to respond`;
    }
    if (item.status === "rate_limited") {
      return item.retryAfterSec !== undefined
        ? `${sourceLabel} is temporarily busy (try again in ${item.retryAfterSec}s)`
        : `${sourceLabel} is temporarily busy`;
    }
    return `${sourceLabel} is unavailable right now`;
  });
  return `${labels.join(", ")} — showing books from other sources`;
}

export async function runCatalogImportPipeline(
  options: RunCatalogImportPipelineOptions,
): Promise<CatalogImportResponseData & { readonly savedFile?: File }> {
  const asset = selectBestCatalogAsset(options.book.assets, options.preferredFormat);
  if (!asset) {
    throw new Error(
      "This book isn’t available to download right now. Try another title or format.",
    );
  }

  const validate = options.validateFn ?? validateImportFile;
  const operationId = options.operationId ?? generateOperationId();
  const downloaded = await options.apiClient.downloadCatalogItemStream(
    options.book.catalogId,
    asset.format,
    asset.assetId,
    options.signal,
  );

  // Validate bytes BEFORE registering with the backend or storing in OPFS.
  const validated = await validate({
    fileName: downloaded.filename,
    bytes: downloaded.bytes,
    mimeType: downloaded.contentType,
  });

  const imported = await options.apiClient.importCatalogBook(options.book.catalogId, {
    operationId,
    assetId: asset.assetId,
    format: validated.format,
    originalFilename: validated.fileName,
    sha256: validated.contentFingerprint,
    byteSize: validated.byteLength,
    storageTarget: "local_only",
  });

  let savedFile: File | undefined;
  if (options.fileStore) {
    const copy = new Uint8Array(downloaded.bytes.byteLength);
    copy.set(downloaded.bytes);
    savedFile = new File([copy.buffer], validated.fileName, {
      type: downloaded.contentType || asset.mimeType,
    });
    // Key OPFS entry by canonical book.publicId (not operationId) so reader lookup hits immediately.
    if (options.fileStore.saveValidatedBytes) {
      await options.fileStore.saveValidatedBytes(imported.book.publicId, downloaded.bytes, {
        fileName: validated.fileName,
        contentType: downloaded.contentType || asset.mimeType,
        file: savedFile,
      });
    } else {
      await options.fileStore.saveFile(imported.book.publicId, savedFile);
    }
  }

  return savedFile ? { ...imported, savedFile } : imported;
}

export interface ReconcileCatalogBooksOptions {
  readonly libraryComplete?: boolean | undefined;
}

/**
 * Reconciles catalog book DTOs against the locally available library books using
 * the shared `@lector/domain` matcher. Only clears a pre-existing `alreadyInLibrary`
 * flag when `libraryComplete` is true (avoiding false negatives for paginated libraries).
 */
export function reconcileCatalogBooksWithLibrary(
  items: readonly CatalogBookDto[],
  libraryBooks: readonly BookRecord[],
  options: ReconcileCatalogBooksOptions = {},
): readonly CatalogBookDto[] {
  if (items.length === 0) {
    return items;
  }
  const libraryComplete = options.libraryComplete === true;
  if (libraryBooks.length === 0 && !libraryComplete) {
    return items;
  }

  const matcher = createLibraryBookMatcher(libraryBooks);
  let changed = false;

  const next = items.map((item) => {
    const matched = matcher.match(item);
    if (matched !== null) {
      if (item.alreadyInLibrary === true && item.libraryBookPublicId === matched.publicId) {
        return item;
      }
      changed = true;
      return {
        ...item,
        alreadyInLibrary: true,
        libraryBookPublicId: matched.publicId,
      };
    }

    if (
      libraryComplete &&
      (item.alreadyInLibrary === true || item.libraryBookPublicId !== undefined)
    ) {
      changed = true;
      const { libraryBookPublicId: _removed, ...rest } = item;
      return {
        ...rest,
        alreadyInLibrary: false,
      };
    }

    return item;
  });

  return changed ? next : items;
}

function markBookInLibrary(
  items: readonly CatalogBookDto[],
  catalogId: string,
  libraryBookPublicId: string,
): CatalogBookDto[] {
  return items.map((item) =>
    item.catalogId === catalogId ? { ...item, alreadyInLibrary: true, libraryBookPublicId } : item,
  );
}

function unmarkBookInLibrary(
  items: readonly CatalogBookDto[],
  libraryBookPublicId: string,
): CatalogBookDto[] {
  let changed = false;
  const next = items.map((item) => {
    if (item.libraryBookPublicId !== libraryBookPublicId) {
      return item;
    }
    changed = true;
    const { libraryBookPublicId: _removed, ...rest } = item;
    return {
      ...rest,
      alreadyInLibrary: false,
    };
  });
  return changed ? next : (items as CatalogBookDto[]);
}

export function useCatalog(options: UseCatalogOptions = {}): UseCatalogResult {
  const clientRef = useRef<CatalogApiClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = options.apiClient ?? createCatalogApiClient();
  }
  const apiClient = options.apiClient ?? clientRef.current;

  const initialCacheRef = useRef<CachedCatalogSuggestions | null | undefined>(undefined);
  if (initialCacheRef.current === undefined) {
    initialCacheRef.current =
      readSwrCache<CachedCatalogSuggestions>(PUBLIC_SWR_SCOPE, buildCatalogSuggestionsKey())
        ?.data ?? null;
  }

  const [suggestions, setSuggestions] = useState<readonly CatalogBookDto[]>(
    () => initialCacheRef.current?.items ?? [],
  );
  const [searchResults, setSearchResults] = useState<readonly CatalogBookDto[]>([]);
  const [sourcesStatus, setSourcesStatus] = useState<readonly CatalogSourceStatus[]>(
    () => initialCacheRef.current?.sourcesStatus ?? [],
  );
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const suggestionsReqIdRef = useRef(0);
  const searchReqIdRef = useRef(0);
  const suggestionsAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const onImportedRef = useRef(options.onImported);
  const fileStoreRef = useRef(options.fileStore);
  const validateFnRef = useRef(options.validateFn);

  useEffect(() => {
    onImportedRef.current = options.onImported;
  }, [options.onImported]);

  useEffect(() => {
    fileStoreRef.current = options.fileStore;
  }, [options.fileStore]);

  useEffect(() => {
    validateFnRef.current = options.validateFn;
  }, [options.validateFn]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      suggestionsAbortRef.current?.abort();
      searchAbortRef.current?.abort();
    };
  }, []);

  const loadSuggestions = useCallback(
    async (filter?: CatalogSuggestionsParams) => {
      suggestionsAbortRef.current?.abort();
      const controller = new AbortController();
      suggestionsAbortRef.current = controller;
      const reqId = ++suggestionsReqIdRef.current;

      const cacheKey = buildCatalogSuggestionsKey(filter);
      const cached = readSwrCache<CachedCatalogSuggestions>(PUBLIC_SWR_SCOPE, cacheKey)?.data;
      if (cached) {
        setSuggestions(cached.items);
        setSourcesStatus(cached.sourcesStatus);
      } else {
        setLoadingSuggestions(true);
      }
      setSuggestionsError(null);
      try {
        const res = await apiClient.getSuggestions(filter, controller.signal);
        if (!mountedRef.current || reqId !== suggestionsReqIdRef.current) {
          return;
        }
        setSuggestions(res.data.items);
        setSourcesStatus(res.data.sourcesStatus);
        writeSwrCache<CachedCatalogSuggestions>(PUBLIC_SWR_SCOPE, cacheKey, {
          items: res.data.items,
          sourcesStatus: res.data.sourcesStatus,
        });
      } catch (err) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          reqId !== suggestionsReqIdRef.current
        ) {
          return;
        }
        setSuggestionsError(toSafeCatalogErrorMessage(err));
      } finally {
        if (mountedRef.current && reqId === suggestionsReqIdRef.current) {
          setLoadingSuggestions(false);
        }
        if (suggestionsAbortRef.current === controller) {
          suggestionsAbortRef.current = null;
        }
      }
    },
    [apiClient],
  );

  const search = useCallback(
    async (query: CatalogSearchParams) => {
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const reqId = ++searchReqIdRef.current;

      setHasSearched(true);
      setLoadingSearch(true);
      setSearchError(null);
      try {
        const res = await apiClient.searchCatalog(query, controller.signal);
        if (!mountedRef.current || reqId !== searchReqIdRef.current) {
          return;
        }
        setSearchResults(res.data.items);
        setSourcesStatus(res.data.sourcesStatus);
      } catch (err) {
        if (controller.signal.aborted || !mountedRef.current || reqId !== searchReqIdRef.current) {
          return;
        }
        setSearchError(toSafeCatalogErrorMessage(err));
      } finally {
        if (mountedRef.current && reqId === searchReqIdRef.current) {
          setLoadingSearch(false);
        }
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
        }
      }
    },
    [apiClient],
  );

  const addToLibrary = useCallback(
    async (book: CatalogBookDto, preferredFormat?: BookFormat): Promise<BookRecord | null> => {
      setImportingId(book.catalogId);
      setImportError(null);
      try {
        const fileStore = fileStoreRef.current;
        const validateFn = validateFnRef.current;
        const result = await runCatalogImportPipeline({
          book,
          apiClient,
          ...(preferredFormat !== undefined ? { preferredFormat } : {}),
          ...(fileStore !== undefined ? { fileStore } : {}),
          ...(validateFn !== undefined ? { validateFn } : {}),
        });
        if (mountedRef.current) {
          setSuggestions((prev) => markBookInLibrary(prev, book.catalogId, result.book.publicId));
          setSearchResults((prev) => markBookInLibrary(prev, book.catalogId, result.book.publicId));
        }
        onImportedRef.current?.(result.book, result.savedFile);
        return result.book;
      } catch (err) {
        if (mountedRef.current) {
          setImportError(toSafeCatalogErrorMessage(err));
        }
        return null;
      } finally {
        if (mountedRef.current) {
          setImportingId(null);
        }
      }
    },
    [apiClient],
  );

  const unmarkLibraryBook = useCallback((libraryBookPublicId: string) => {
    setSuggestions((prev) => unmarkBookInLibrary(prev, libraryBookPublicId));
    setSearchResults((prev) => unmarkBookInLibrary(prev, libraryBookPublicId));
  }, []);

  useEffect(() => {
    if (!options.autoLoadSuggestions) {
      return;
    }
    void loadSuggestions();
    return subscribeSwrInvalidation(PUBLIC_SWR_SCOPE, CATALOG_SUGGESTIONS_PREFIX, () => {
      void loadSuggestions();
    });
  }, [options.autoLoadSuggestions, loadSuggestions]);

  const error = importError ?? searchError ?? suggestionsError;

  return {
    suggestions,
    searchResults,
    sourcesStatus,
    loadingSuggestions,
    loadingSearch,
    hasSearched,
    importingId,
    error,
    suggestionsError,
    searchError,
    importError,
    loadSuggestions,
    search,
    addToLibrary,
    unmarkLibraryBook,
  };
}
