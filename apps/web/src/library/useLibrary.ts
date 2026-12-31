import type { BookRecord, Collection, CreateBookRequest } from "@lector/contracts";
import {
  ImportValidationError,
  type ValidatedImportResult,
  validateImportFile,
} from "@lector/reader-core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeSwrSignature,
  invalidateSwrCache,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "../lib/swr-cache.js";
import { type LibraryApiClient, LibraryApiError } from "./api.js";
import type { PersistentFileStore } from "./persistent-file-store.js";
import type { SessionFileStore } from "./session-file-store.js";
import { isPersistentFileStore } from "./useBookTransfers.js";

export class DuplicateImportError extends Error {
  readonly existingBook?: BookRecord | undefined;

  constructor(existingBook?: BookRecord) {
    super(
      existingBook
        ? `This file is already in your library as "${existingBook.title}".`
        : "This file is already in your library.",
    );
    this.name = "DuplicateImportError";
    this.existingBook = existingBook;
  }
}

export function buildFingerprintIndex(
  books: readonly BookRecord[],
): ReadonlyMap<string, BookRecord> {
  const index = new Map<string, BookRecord>();
  for (const book of books) {
    if (book.contentFingerprint !== undefined) {
      index.set(book.contentFingerprint.toLowerCase(), book);
    }
  }
  return index;
}

export function toSafeImportErrorMessage(error: unknown): string {
  if (error instanceof DuplicateImportError) {
    return error.message;
  }
  if (error instanceof ImportValidationError) {
    switch (error.code) {
      case "EMPTY_FILE":
        return "This file is empty. Please choose another book file.";
      case "UNSUPPORTED_FORMAT":
        return "This file type isn’t supported. Choose an EPUB, PDF, TXT, or HTML file.";
      case "FILE_TOO_LARGE":
        return "This file is too large to import. Try a smaller file.";
      case "INVALID_MAGIC_BYTES":
        return "This file doesn’t look like a valid ebook. Check the file and try again.";
      case "CORRUPT_ARCHIVE":
        return "This EPUB file appears damaged or unreadable. Try downloading it again.";
      case "CORRUPT_PDF":
        return "This PDF appears damaged or incomplete. Try downloading it again.";
      case "INVALID_TEXT_ENCODING":
        return "This text file couldn’t be read. Try saving it as plain text (UTF-8) and importing again.";
      case "UNSAFE_ARCHIVE_PATH":
      case "DUPLICATE_ARCHIVE_PATH":
      case "ZIP_PATH_TOO_DEEP":
        return "This EPUB file couldn’t be imported for safety reasons.";
      case "ZIP_TOO_MANY_ENTRIES":
      case "ZIP_ENTRY_TOO_LARGE":
      case "ZIP_TOTAL_TOO_LARGE":
      case "ZIP_BOMB_RATIO":
        return "This EPUB file is too large or complex to import safely.";
      case "UNSAFE_XML_ENTITY":
        return "This EPUB file contains unsafe content and couldn’t be imported.";
      case "DRM_PROTECTED":
        return "DRM-protected or encrypted books cannot be imported in Lector.";
    }
  }
  if (error instanceof LibraryApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Your session couldn’t be verified. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "NOT_FOUND":
        return "We couldn’t find that item. Try refreshing your library.";
      case "VALIDATION_ERROR":
        return "Some book or collection details aren’t valid. Please check and try again.";
      case "CONFLICT":
        return "This book is already in your library.";
      default:
        return "Couldn’t update your library right now. Please try again.";
    }
  }
  return "Something went wrong. Please try again.";
}

export function deriveTitleFromFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, "");
  const cleaned = withoutExt.replace(/[_-]+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 500) : "Untitled Book";
}

export function buildCreateBookPayload(validated: ValidatedImportResult): CreateBookRequest {
  const extractedTitle = validated.metadata?.title?.trim();
  const title =
    extractedTitle && extractedTitle.length > 0
      ? extractedTitle.slice(0, 500)
      : deriveTitleFromFileName(validated.fileName);
  const authors = validated.metadata?.authors ? [...validated.metadata.authors] : [];
  const language = validated.metadata?.language?.trim();
  const description = validated.metadata?.description?.trim();

  return {
    title,
    authors,
    ...(language && language.length >= 2 ? { language: language.slice(0, 35) } : {}),
    ...(description && description.length > 0 ? { description: description.slice(0, 10000) } : {}),
    format: validated.format,
    originalFileName: validated.fileName.slice(0, 255),
    fileSizeBytes: validated.byteLength,
    contentFingerprint: validated.contentFingerprint.toLowerCase(),
    sources: [
      {
        kind: "web_upload",
        importedAt: new Date().toISOString(),
      },
    ],
    status: "want_to_read",
  };
}

export interface ImportBookPipelineResult {
  readonly book: BookRecord;
  readonly validated: ValidatedImportResult;
}

export interface RunBookImportPipelineOptions {
  readonly existingBooks?: readonly BookRecord[] | undefined;
  readonly fingerprintIndex?: ReadonlyMap<string, BookRecord> | undefined;
}

export async function validateBrowserFile(
  file: File,
): Promise<{ readonly validated: ValidatedImportResult; readonly bytes: Uint8Array }> {
  // Pass ByteInput explicitly: Node 22's File exposes a `.bytes()` method, which
  // would otherwise trigger `"bytes" in input` inside validateImportFile.
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const validated = await validateImportFile({
    fileName: file.name,
    bytes,
    ...(file.type ? { mimeType: file.type } : {}),
  });
  return { validated, bytes };
}

export interface RunBookImportPipelineInternalOptions extends RunBookImportPipelineOptions {
  readonly preValidatedBytes?: Uint8Array | undefined;
}

export async function runBookImportPipeline(
  file: File,
  api: LibraryApiClient,
  fileStore: SessionFileStore | PersistentFileStore,
  validateFn?: (input: File) => Promise<ValidatedImportResult>,
  options: RunBookImportPipelineInternalOptions = {},
): Promise<ImportBookPipelineResult> {
  let validated: ValidatedImportResult;
  let preValidatedBytes = options.preValidatedBytes;
  if (validateFn) {
    validated = await validateFn(file);
  } else {
    const result = await validateBrowserFile(file);
    validated = result.validated;
    preValidatedBytes = result.bytes;
  }
  const normalizedFingerprint = validated.contentFingerprint.toLowerCase();
  const index =
    options.fingerprintIndex ??
    (options.existingBooks ? buildFingerprintIndex(options.existingBooks) : undefined);
  const existing = index?.get(normalizedFingerprint);
  if (existing !== undefined) {
    throw new DuplicateImportError(existing);
  }

  const payload = buildCreateBookPayload(validated);
  const book = await api.createBook(payload);
  if (isPersistentFileStore(fileStore)) {
    if (preValidatedBytes && fileStore.saveValidatedBytes) {
      await fileStore.saveValidatedBytes(book.publicId, preValidatedBytes, {
        fileName: file.name,
        ...(file.type ? { contentType: file.type } : {}),
        file,
      });
    } else {
      await fileStore.saveFile(book.publicId, file);
    }
  } else {
    fileStore.set(book.publicId, file);
  }
  return { book, validated };
}

export interface UseLibraryOptions {
  readonly api: LibraryApiClient;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly accountId?: string | null | undefined;
  readonly autoLoad?: boolean;
  /** Called right after a verified book record is created and stored locally (e.g. auto-Drive upload). */
  readonly onBookImported?: (book: BookRecord, file: File) => void;
  /** Called after a book record and its local cached binary are deleted. */
  readonly onBookDeleted?: (bookId: string) => void;
  /** Called after any local OPFS metadata change (save, delete, attach). */
  readonly onLocalStorageChanged?: () => void;
}

export interface UseLibraryResult {
  readonly books: readonly BookRecord[];
  readonly hasMoreBooks: boolean;
  readonly collections: readonly Collection[];
  readonly activeCollectionId: string | null;
  readonly activeBook: BookRecord | null;
  readonly loading: boolean;
  readonly refreshing?: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  setActiveCollectionId(collectionId: string | null): void;
  setActiveBook(book: BookRecord | null): void;
  upsertBook(book: BookRecord): void;
  clearError(): void;
  refresh(collectionId?: string | null, options?: { readonly silent?: boolean }): Promise<void>;
  importFile(file: File): Promise<BookRecord | null>;
  deleteBook(bookId: string): Promise<void>;
  createCollection(name: string): Promise<Collection | null>;
  attachFileForBook(bookId: string, file: File): Promise<boolean>;
  hasSessionFile(bookId: string): boolean;
}

interface CachedBooksPayload {
  readonly items: readonly BookRecord[];
  readonly nextCursor: string | null;
}

function normalizeCacheScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function booksCacheKey(collectionId: string | null): string {
  return `books:${collectionId ?? "all"}`;
}

const COLLECTIONS_CACHE_KEY = "collections:all";

export function useLibrary(options: UseLibraryOptions): UseLibraryResult {
  const {
    api,
    fileStore,
    accountId,
    autoLoad = true,
    onBookImported,
    onBookDeleted,
    onLocalStorageChanged,
  } = options;

  const cacheScope = normalizeCacheScope(accountId);

  const initialCachedBooks =
    cacheScope !== null ? readSwrCache<CachedBooksPayload>(cacheScope, booksCacheKey(null)) : null;
  const initialCachedCollections =
    cacheScope !== null
      ? readSwrCache<readonly Collection[]>(cacheScope, COLLECTIONS_CACHE_KEY)
      : null;

  const [books, setBooks] = useState<readonly BookRecord[]>(
    () => initialCachedBooks?.data.items ?? [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    () => initialCachedBooks?.data.nextCursor ?? null,
  );
  const hasMoreBooks = nextCursor !== null;
  const [collections, setCollections] = useState<readonly Collection[]>(
    () => initialCachedCollections?.data ?? [],
  );
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlightFingerprintsRef = useRef<Set<string>>(new Set());

  const fingerprintIndex = useMemo(() => buildFingerprintIndex(books), [books]);
  const hasLoadedRef = useRef(initialCachedBooks !== null || initialCachedCollections !== null);
  const lastBooksSignatureRef = useRef<string | null>(initialCachedBooks?.sig ?? null);
  const lastCollectionsSignatureRef = useRef<string | null>(initialCachedCollections?.sig ?? null);
  const refreshRequestIdRef = useRef(0);
  const nextCursorRef = useRef<string | null>(initialCachedBooks?.data.nextCursor ?? null);

  useEffect(() => {
    nextCursorRef.current = nextCursor;
  }, [nextCursor]);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    const cachedBooks = readSwrCache<CachedBooksPayload>(
      cacheScope,
      booksCacheKey(activeCollectionId),
    );
    if (cachedBooks) {
      hasLoadedRef.current = true;
      if (cachedBooks.sig !== lastBooksSignatureRef.current) {
        lastBooksSignatureRef.current = cachedBooks.sig;
        setBooks(cachedBooks.data.items);
        setNextCursor(cachedBooks.data.nextCursor);
        nextCursorRef.current = cachedBooks.data.nextCursor;
      }
    }
    const cachedCollections = readSwrCache<readonly Collection[]>(
      cacheScope,
      COLLECTIONS_CACHE_KEY,
    );
    if (cachedCollections) {
      hasLoadedRef.current = true;
      if (cachedCollections.sig !== lastCollectionsSignatureRef.current) {
        lastCollectionsSignatureRef.current = cachedCollections.sig;
        setCollections(cachedCollections.data);
      }
    }
  }, [activeCollectionId, cacheScope]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const refresh = useCallback(
    async (
      overrideCollectionId?: string | null,
      refreshOptions?: { readonly silent?: boolean },
    ) => {
      const requestId = ++refreshRequestIdRef.current;
      const targetCollectionId =
        overrideCollectionId !== undefined ? overrideCollectionId : activeCollectionId;
      const isSilent = refreshOptions?.silent === true;
      const isInitialLoad = !hasLoadedRef.current && !isSilent;
      if (isInitialLoad) {
        setLoading(true);
        setErrorMessage(null);
      } else if (!isSilent) {
        setRefreshing(true);
        setErrorMessage(null);
      }
      try {
        const [booksPage, collectionsPage] = await Promise.all([
          api.listBooks(
            targetCollectionId ? { collectionId: targetCollectionId, limit: 100 } : { limit: 100 },
          ),
          api.listCollections(),
        ]);
        if (requestId !== refreshRequestIdRef.current) {
          return;
        }
        hasLoadedRef.current = true;
        const booksPayload: CachedBooksPayload = {
          items: booksPage.items,
          nextCursor: booksPage.nextCursor,
        };
        const nextBooksSig = computeSwrSignature(booksPayload);
        if (nextBooksSig !== lastBooksSignatureRef.current) {
          lastBooksSignatureRef.current = nextBooksSig;
          setBooks(booksPage.items);
          setNextCursor(booksPage.nextCursor);
          nextCursorRef.current = booksPage.nextCursor;
        }
        if (cacheScope !== null) {
          writeSwrCache(cacheScope, booksCacheKey(targetCollectionId), booksPayload, {
            sig: nextBooksSig,
          });
        }
        const nextCollectionsSig = computeSwrSignature(collectionsPage.items);
        if (nextCollectionsSig !== lastCollectionsSignatureRef.current) {
          lastCollectionsSignatureRef.current = nextCollectionsSig;
          setCollections(collectionsPage.items);
        }
        if (cacheScope !== null) {
          writeSwrCache(cacheScope, COLLECTIONS_CACHE_KEY, collectionsPage.items, {
            sig: nextCollectionsSig,
          });
        }
        if (!isSilent) {
          setErrorMessage(null);
        }
      } catch (error) {
        if (requestId !== refreshRequestIdRef.current) {
          return;
        }
        if (!isSilent) {
          setErrorMessage(toSafeImportErrorMessage(error));
        }
      } finally {
        if (requestId === refreshRequestIdRef.current) {
          if (isInitialLoad) {
            setLoading(false);
          } else if (!isSilent) {
            setRefreshing(false);
          }
        }
      }
    },
    [activeCollectionId, api, cacheScope],
  );

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refresh(undefined, hasLoadedRef.current ? { silent: true } : undefined);
  }, [autoLoad, refresh]);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    const unsubBooks = subscribeSwrInvalidation(cacheScope, "books:", () => {
      void refresh(undefined, { silent: true });
    });
    const unsubCollections = subscribeSwrInvalidation(cacheScope, "collections:", () => {
      void refresh(undefined, { silent: true });
    });
    return () => {
      unsubBooks();
      unsubCollections();
    };
  }, [cacheScope, refresh]);

  const upsertBook = useCallback(
    (book: BookRecord) => {
      lastBooksSignatureRef.current = null;
      setBooks((prev) => {
        const exists = prev.some((item) => item.publicId === book.publicId);
        const next = exists
          ? prev.map((item) => (item.publicId === book.publicId ? book : item))
          : [book, ...prev];
        if (cacheScope !== null) {
          writeSwrCache(
            cacheScope,
            booksCacheKey(activeCollectionId),
            { items: next, nextCursor: nextCursorRef.current },
            { broadcast: true },
          );
        }
        return next;
      });
      setActiveBook((prev) => (prev?.publicId === book.publicId ? book : prev));
    },
    [activeCollectionId, cacheScope],
  );

  const importFile = useCallback(
    async (file: File): Promise<BookRecord | null> => {
      setBusy(true);
      setErrorMessage(null);
      let lockedFingerprint: string | null = null;
      try {
        const { validated, bytes } = await validateBrowserFile(file);
        const normalizedFingerprint = validated.contentFingerprint.toLowerCase();
        const existing = fingerprintIndex.get(normalizedFingerprint);
        if (existing !== undefined) {
          throw new DuplicateImportError(existing);
        }
        if (inFlightFingerprintsRef.current.has(normalizedFingerprint)) {
          throw new DuplicateImportError();
        }
        inFlightFingerprintsRef.current.add(normalizedFingerprint);
        lockedFingerprint = normalizedFingerprint;

        const { book } = await runBookImportPipeline(file, api, fileStore, async () => validated, {
          fingerprintIndex,
          preValidatedBytes: bytes,
        });
        lastBooksSignatureRef.current = null;
        setBooks((prev) => {
          const next = [book, ...prev.filter((item) => item.publicId !== book.publicId)];
          if (cacheScope !== null) {
            writeSwrCache(
              cacheScope,
              booksCacheKey(activeCollectionId),
              { items: next, nextCursor: nextCursorRef.current },
              { broadcast: true },
            );
          }
          return next;
        });
        onLocalStorageChanged?.();
        onBookImported?.(book, file);
        return book;
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
        return null;
      } finally {
        if (lockedFingerprint !== null) {
          inFlightFingerprintsRef.current.delete(lockedFingerprint);
        }
        setBusy(false);
      }
    },
    [
      activeCollectionId,
      api,
      cacheScope,
      fileStore,
      fingerprintIndex,
      onBookImported,
      onLocalStorageChanged,
    ],
  );

  const deleteBook = useCallback(
    async (bookId: string): Promise<void> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        await api.deleteBook(bookId);
        if (isPersistentFileStore(fileStore)) {
          await fileStore.clearCachedFile(bookId);
        } else {
          fileStore.delete(bookId);
        }
        onLocalStorageChanged?.();
        onBookDeleted?.(bookId);
        lastBooksSignatureRef.current = null;
        setBooks((prev) => prev.filter((item) => item.publicId !== bookId));
        setActiveBook((prev) => (prev?.publicId === bookId ? null : prev));
        if (activeCollectionId !== null) {
          setCollections((prev) =>
            prev.map((col) =>
              col.publicId === activeCollectionId
                ? { ...col, bookCount: Math.max(0, (col.bookCount ?? 0) - 1) }
                : col,
            ),
          );
        }
        if (cacheScope !== null) {
          invalidateSwrCache(cacheScope, "books:");
          invalidateSwrCache(cacheScope, "collections:");
          invalidateSwrCache(cacheScope, "activity:");
          invalidateSwrCache(cacheScope, "annotations:");
          invalidateSwrCache(cacheScope, "vocabulary:");
        }
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [activeCollectionId, api, cacheScope, fileStore, onBookDeleted, onLocalStorageChanged],
  );

  const createCollection = useCallback(
    async (name: string): Promise<Collection | null> => {
      const trimmed = name.trim();
      if (!trimmed) {
        setErrorMessage("Enter a name for your collection.");
        return null;
      }
      setBusy(true);
      setErrorMessage(null);
      try {
        const created = await api.createCollection({ name: trimmed });
        lastCollectionsSignatureRef.current = null;
        setCollections((prev) => {
          const next = [...prev, created];
          if (cacheScope !== null) {
            writeSwrCache(cacheScope, COLLECTIONS_CACHE_KEY, next, { broadcast: true });
          }
          return next;
        });
        return created;
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, cacheScope],
  );

  const attachFileForBook = useCallback(
    async (bookId: string, file: File): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        const { validated, bytes } = await validateBrowserFile(file);
        const target = books.find((b) => b.publicId === bookId);
        if (target && target.format !== validated.format) {
          setErrorMessage(
            `Please choose a ${target.format.toUpperCase()} file — this file is ${validated.format.toUpperCase()}.`,
          );
          return false;
        }
        const normalizedFingerprint = validated.contentFingerprint.toLowerCase();
        if (
          target?.contentFingerprint !== undefined &&
          target.contentFingerprint.toLowerCase() !== normalizedFingerprint
        ) {
          setErrorMessage(
            "This file doesn’t match the original book. Please choose the exact file you imported.",
          );
          return false;
        }
        const duplicate = fingerprintIndex.get(normalizedFingerprint);
        if (duplicate !== undefined && duplicate.publicId !== bookId) {
          setErrorMessage(new DuplicateImportError(duplicate).message);
          return false;
        }
        if (isPersistentFileStore(fileStore)) {
          if (fileStore.saveValidatedBytes) {
            await fileStore.saveValidatedBytes(bookId, bytes, {
              fileName: file.name,
              ...(file.type ? { contentType: file.type } : {}),
              file,
            });
          } else {
            await fileStore.saveFile(bookId, file);
          }
        } else {
          fileStore.set(bookId, file);
        }
        onLocalStorageChanged?.();
        if (target) {
          onBookImported?.(target, file);
        }
        return true;
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [books, fileStore, fingerprintIndex, onBookImported, onLocalStorageChanged],
  );

  const hasSessionFile = useCallback((bookId: string) => fileStore.has(bookId), [fileStore]);

  return {
    books,
    hasMoreBooks,
    collections,
    activeCollectionId,
    activeBook,
    loading,
    refreshing,
    busy,
    errorMessage,
    setActiveCollectionId,
    setActiveBook,
    upsertBook,
    clearError,
    refresh,
    importFile,
    deleteBook,
    createCollection,
    attachFileForBook,
    hasSessionFile,
  };
}
