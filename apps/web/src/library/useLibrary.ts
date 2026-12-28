import type { BookRecord, Collection, CreateBookRequest } from "@lector/contracts";
import {
  ImportValidationError,
  type ValidatedImportResult,
  validateImportFile,
} from "@lector/reader-core";
import { useCallback, useEffect, useState } from "react";
import { type LibraryApiClient, LibraryApiError } from "./api.js";
import type { SessionFileStore } from "./session-file-store.js";

export function toSafeImportErrorMessage(error: unknown): string {
  if (error instanceof ImportValidationError) {
    switch (error.code) {
      case "EMPTY_FILE":
        return "This file is empty. Please choose a valid ebook file.";
      case "UNSUPPORTED_FORMAT":
        return "Unsupported file format. Choose an EPUB, PDF, TXT, or HTML file.";
      case "FILE_TOO_LARGE":
        return "This file exceeds the allowed size limit.";
      case "INVALID_MAGIC_BYTES":
        return "File content does not match its format extension.";
      case "CORRUPT_ARCHIVE":
        return "This EPUB archive appears corrupted or unreadable.";
      case "CORRUPT_PDF":
        return "This PDF appears corrupted or incomplete.";
      case "INVALID_TEXT_ENCODING":
        return "This text file contains invalid encoding or binary data.";
      case "UNSAFE_ARCHIVE_PATH":
      case "DUPLICATE_ARCHIVE_PATH":
      case "ZIP_PATH_TOO_DEEP":
        return "This EPUB archive contains unsafe internal paths and was rejected.";
      case "ZIP_TOO_MANY_ENTRIES":
      case "ZIP_ENTRY_TOO_LARGE":
      case "ZIP_TOTAL_TOO_LARGE":
      case "ZIP_BOMB_RATIO":
        return "This EPUB archive exceeds safety limits and was rejected.";
      case "UNSAFE_XML_ENTITY":
        return "This EPUB contains disallowed XML declarations and was rejected.";
      case "DRM_PROTECTED":
        return "DRM-protected or encrypted books cannot be imported in Lector.";
    }
  }
  if (error instanceof LibraryApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "NOT_FOUND":
        return "The requested item was not found.";
      case "VALIDATION_ERROR":
        return "Invalid book or collection data. Please check your input.";
      default:
        return "Unable to complete the library request. Please try again.";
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
  return {
    title: deriveTitleFromFileName(validated.fileName),
    authors: [],
    format: validated.format,
    originalFileName: validated.fileName.slice(0, 255),
    fileSizeBytes: validated.byteLength,
    contentFingerprint: validated.contentFingerprint,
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

export async function validateBrowserFile(file: File): Promise<ValidatedImportResult> {
  // Pass ByteInput explicitly: Node 22's File exposes a `.bytes()` method, which
  // would otherwise trigger `"bytes" in input` inside validateImportFile.
  const buffer = await file.arrayBuffer();
  return validateImportFile({
    fileName: file.name,
    bytes: new Uint8Array(buffer),
    ...(file.type ? { mimeType: file.type } : {}),
  });
}

export async function runBookImportPipeline(
  file: File,
  api: LibraryApiClient,
  fileStore: SessionFileStore,
  validateFn: (input: File) => Promise<ValidatedImportResult> = validateBrowserFile,
): Promise<ImportBookPipelineResult> {
  const validated = await validateFn(file);
  const payload = buildCreateBookPayload(validated);
  const book = await api.createBook(payload);
  fileStore.set(book.publicId, file);
  return { book, validated };
}

export interface UseLibraryOptions {
  readonly api: LibraryApiClient;
  readonly fileStore: SessionFileStore;
  readonly autoLoad?: boolean;
}

export interface UseLibraryResult {
  readonly books: readonly BookRecord[];
  readonly hasMoreBooks: boolean;
  readonly collections: readonly Collection[];
  readonly activeCollectionId: string | null;
  readonly activeBook: BookRecord | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  setActiveCollectionId(collectionId: string | null): void;
  setActiveBook(book: BookRecord | null): void;
  clearError(): void;
  refresh(collectionId?: string | null): Promise<void>;
  importFile(file: File): Promise<BookRecord | null>;
  deleteBook(bookId: string): Promise<void>;
  createCollection(name: string): Promise<Collection | null>;
  attachFileForBook(bookId: string, file: File): Promise<boolean>;
  hasSessionFile(bookId: string): boolean;
}

export function useLibrary(options: UseLibraryOptions): UseLibraryResult {
  const { api, fileStore, autoLoad = true } = options;

  const [books, setBooks] = useState<readonly BookRecord[]>([]);
  const [hasMoreBooks, setHasMoreBooks] = useState(false);
  const [collections, setCollections] = useState<readonly Collection[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const refresh = useCallback(
    async (overrideCollectionId?: string | null) => {
      const targetCollectionId =
        overrideCollectionId !== undefined ? overrideCollectionId : activeCollectionId;
      setLoading(true);
      setErrorMessage(null);
      try {
        const [booksPage, collectionsPage] = await Promise.all([
          api.listBooks(
            targetCollectionId ? { collectionId: targetCollectionId, limit: 100 } : { limit: 100 },
          ),
          api.listCollections(),
        ]);
        setBooks(booksPage.items);
        setHasMoreBooks(booksPage.nextCursor !== null);
        setCollections(collectionsPage.items);
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      } finally {
        setLoading(false);
      }
    },
    [activeCollectionId, api],
  );

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refresh();
  }, [autoLoad, refresh]);

  const importFile = useCallback(
    async (file: File): Promise<BookRecord | null> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        const { book } = await runBookImportPipeline(file, api, fileStore);
        setBooks((prev) => [book, ...prev.filter((item) => item.publicId !== book.publicId)]);
        return book;
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, fileStore],
  );

  const deleteBook = useCallback(
    async (bookId: string): Promise<void> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        await api.deleteBook(bookId);
        fileStore.delete(bookId);
        setBooks((prev) => prev.filter((item) => item.publicId !== bookId));
        setActiveBook((prev) => (prev?.publicId === bookId ? null : prev));
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [api, fileStore],
  );

  const createCollection = useCallback(
    async (name: string): Promise<Collection | null> => {
      const trimmed = name.trim();
      if (!trimmed) {
        setErrorMessage("Collection name is required.");
        return null;
      }
      setBusy(true);
      setErrorMessage(null);
      try {
        const created = await api.createCollection({ name: trimmed });
        setCollections((prev) => [...prev, created]);
        return created;
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api],
  );

  const attachFileForBook = useCallback(
    async (bookId: string, file: File): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        const validated = await validateBrowserFile(file);
        const target = books.find((b) => b.publicId === bookId);
        if (target && target.format !== validated.format) {
          setErrorMessage(
            `Selected file format (${validated.format.toUpperCase()}) does not match book format (${target.format.toUpperCase()}).`,
          );
          return false;
        }
        fileStore.set(bookId, file);
        return true;
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [books, fileStore],
  );

  const hasSessionFile = useCallback((bookId: string) => fileStore.has(bookId), [fileStore]);

  return {
    books,
    hasMoreBooks,
    collections,
    activeCollectionId,
    activeBook,
    loading,
    busy,
    errorMessage,
    setActiveCollectionId,
    setActiveBook,
    clearError,
    refresh,
    importFile,
    deleteBook,
    createCollection,
    attachFileForBook,
    hasSessionFile,
  };
}
