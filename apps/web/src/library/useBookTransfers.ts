import type { BookRecord, DriveUploadResponseData } from "@lector/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type DriveApiClient, DriveApiError, type DriveUploadProgress } from "../drive/api.js";
import type { PersistentFileStore } from "./persistent-file-store.js";
import type { SessionFileStore } from "./session-file-store.js";

export type BookTransferStatus = "in_progress" | "completed" | "failed" | "cancelled";

export interface BookTransferState {
  readonly bookId: string;
  readonly kind: "upload" | "download";
  readonly status: BookTransferStatus;
  readonly loadedBytes: number;
  readonly totalBytes: number | null;
  readonly fraction: number | null;
  readonly errorMessage: string | null;
}

export function isPersistentFileStore(
  store: SessionFileStore | PersistentFileStore,
): store is PersistentFileStore {
  return (
    "saveFile" in store &&
    "getFileAsync" in store &&
    "clearCachedFile" in store &&
    "getStorageQuota" in store
  );
}

export function hasGoogleDriveSource(book: Pick<BookRecord, "sources">): boolean {
  return book.sources.some(
    (source) => source.kind === "google_drive" && typeof source.driveFileId === "string",
  );
}

export function toSafeUploadErrorMessage(error: unknown): string {
  if (error instanceof DriveApiError) {
    if (error.status === 413) {
      return "This book is too large for automatic Google Drive backup — it’s saved on this device.";
    }
    if (error.code === "DRIVE_NOT_CONNECTED") {
      return "Google Drive is disconnected. Reconnect it to back up this book.";
    }
    if (error.code === "UNAUTHENTICATED") {
      return "Your session expired. Sign in again to back up this book.";
    }
    if (error.code === "CONFIG_UNAVAILABLE") {
      return "Google Drive isn’t available right now — your book is saved on this device.";
    }
    return "Couldn’t back up to Google Drive — saved on this device.";
  }
  if (error instanceof TypeError) {
    return "Couldn’t connect to Google Drive — saved on this device.";
  }
  return "Couldn’t back up to Google Drive — saved on this device.";
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "AbortError"
  );
}

const MAX_CONCURRENT_BACKUPS = 2;
const PROGRESS_THROTTLE_MS = 120;

export interface UseBookTransfersOptions {
  readonly driveApi: Pick<DriveApiClient, "uploadBook">;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly driveConnected: boolean;
  readonly accountId?: string | null | undefined;
  readonly onUploadComplete?: (result: DriveUploadResponseData) => void;
}

export interface UseBookTransfersResult {
  readonly transfersByBookId: Readonly<Record<string, BookTransferState>>;
  readonly activeTransferIds: ReadonlySet<string>;
  readonly uploadingCount: number;
  startUpload(bookId: string, file: File): Promise<DriveUploadResponseData | null>;
  retryUpload(bookId: string): Promise<DriveUploadResponseData | null>;
  backUpLocalBooks(books: readonly BookRecord[]): Promise<void>;
  cancel(bookId: string): void;
  dismiss(bookId: string): void;
}

export function useBookTransfers(options: UseBookTransfersOptions): UseBookTransfersResult {
  const { driveApi, fileStore, driveConnected, accountId = null, onUploadComplete } = options;

  const [transfersByBookId, setTransfersByBookId] = useState<
    Readonly<Record<string, BookTransferState>>
  >({});
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const pendingFilesRef = useRef<Map<string, File>>(new Map());
  const onUploadCompleteRef = useRef(onUploadComplete);
  const prevAccountIdRef = useRef<string | null>(accountId);

  useEffect(() => {
    onUploadCompleteRef.current = onUploadComplete;
  }, [onUploadComplete]);

  useEffect(() => {
    if (prevAccountIdRef.current !== accountId) {
      prevAccountIdRef.current = accountId;
      for (const controller of controllersRef.current.values()) {
        controller.abort();
      }
      controllersRef.current.clear();
      pendingFilesRef.current.clear();
      setTransfersByBookId({});
    }
  }, [accountId]);

  useEffect(() => {
    return () => {
      for (const controller of controllersRef.current.values()) {
        controller.abort();
      }
      controllersRef.current.clear();
      pendingFilesRef.current.clear();
    };
  }, []);

  const startUpload = useCallback(
    async (bookId: string, file: File): Promise<DriveUploadResponseData | null> => {
      if (!driveConnected) {
        return null;
      }
      // Cancel any prior upload for the same book.
      controllersRef.current.get(bookId)?.abort();
      const controller = new AbortController();
      controllersRef.current.set(bookId, controller);
      pendingFilesRef.current.set(bookId, file);

      setTransfersByBookId((prev) => ({
        ...prev,
        [bookId]: {
          bookId,
          kind: "upload",
          status: "in_progress",
          loadedBytes: 0,
          totalBytes: file.size > 0 ? file.size : null,
          fraction: 0,
          errorMessage: null,
        },
      }));

      let lastProgressAt = 0;
      let lastPercent = -1;
      const handleProgress = (progress: DriveUploadProgress) => {
        if (controller.signal.aborted) {
          return;
        }
        const now = Date.now();
        const percent = progress.fraction !== null ? Math.round(progress.fraction * 100) : null;
        const isTerminal = percent === 100;
        if (
          !isTerminal &&
          now - lastProgressAt < PROGRESS_THROTTLE_MS &&
          (percent === null || percent === lastPercent)
        ) {
          return;
        }
        lastProgressAt = now;
        if (percent !== null) {
          lastPercent = percent;
        }
        setTransfersByBookId((prev) => ({
          ...prev,
          [bookId]: {
            bookId,
            kind: "upload",
            status: "in_progress",
            loadedBytes: progress.loadedBytes,
            totalBytes: progress.totalBytes,
            fraction: progress.fraction,
            errorMessage: null,
          },
        }));
      };

      try {
        const result = await driveApi.uploadBook(bookId, file, {
          fileName: file.name,
          signal: controller.signal,
          onProgress: handleProgress,
        });
        if (controller.signal.aborted) {
          return null;
        }
        pendingFilesRef.current.delete(bookId);
        setTransfersByBookId((prev) => ({
          ...prev,
          [bookId]: {
            bookId,
            kind: "upload",
            status: "completed",
            loadedBytes: file.size,
            totalBytes: file.size > 0 ? file.size : null,
            fraction: 1,
            errorMessage: null,
          },
        }));
        onUploadCompleteRef.current?.(result);
        return result;
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) {
          setTransfersByBookId((prev) => ({
            ...prev,
            [bookId]: {
              bookId,
              kind: "upload",
              status: "cancelled",
              loadedBytes: prev[bookId]?.loadedBytes ?? 0,
              totalBytes: file.size > 0 ? file.size : null,
              fraction: prev[bookId]?.fraction ?? null,
              errorMessage: "Google Drive backup cancelled — saved on this device.",
            },
          }));
          return null;
        }
        setTransfersByBookId((prev) => ({
          ...prev,
          [bookId]: {
            bookId,
            kind: "upload",
            status: "failed",
            loadedBytes: prev[bookId]?.loadedBytes ?? 0,
            totalBytes: file.size > 0 ? file.size : null,
            fraction: prev[bookId]?.fraction ?? null,
            errorMessage: toSafeUploadErrorMessage(err),
          },
        }));
        return null;
      } finally {
        if (controllersRef.current.get(bookId) === controller) {
          controllersRef.current.delete(bookId);
        }
      }
    },
    [driveApi, driveConnected],
  );

  const retryUpload = useCallback(
    async (bookId: string): Promise<DriveUploadResponseData | null> => {
      let file = pendingFilesRef.current.get(bookId) ?? fileStore.get(bookId);
      if (!file && isPersistentFileStore(fileStore)) {
        file = await fileStore.getFileAsync(bookId);
      }
      if (!file) {
        setTransfersByBookId((prev) => ({
          ...prev,
          [bookId]: {
            bookId,
            kind: "upload",
            status: "failed",
            loadedBytes: 0,
            totalBytes: null,
            fraction: null,
            errorMessage:
              "This book file isn’t on this device anymore. Choose the file again to back it up.",
          },
        }));
        return null;
      }
      return startUpload(bookId, file);
    },
    [fileStore, startUpload],
  );

  const backUpLocalBooks = useCallback(
    async (books: readonly BookRecord[]) => {
      if (!driveConnected) {
        return;
      }
      const candidates = books.filter(
        (book) => !hasGoogleDriveSource(book) && !controllersRef.current.has(book.publicId),
      );
      let cursor = 0;
      const runWorker = async () => {
        while (cursor < candidates.length) {
          const book = candidates[cursor];
          cursor += 1;
          if (!book) break;
          let file = fileStore.get(book.publicId);
          if (!file && isPersistentFileStore(fileStore)) {
            file = await fileStore.getFileAsync(book.publicId, { cacheInMemory: false });
          }
          if (!file) {
            continue;
          }
          await startUpload(book.publicId, file);
        }
      };
      const workerCount = Math.min(MAX_CONCURRENT_BACKUPS, candidates.length);
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    },
    [driveConnected, fileStore, startUpload],
  );

  const cancel = useCallback((bookId: string) => {
    controllersRef.current.get(bookId)?.abort();
  }, []);

  const dismiss = useCallback((bookId: string) => {
    pendingFilesRef.current.delete(bookId);
    setTransfersByBookId((prev) => {
      if (!(bookId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[bookId];
      return next;
    });
  }, []);

  const activeTransferIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [bookId, state] of Object.entries(transfersByBookId)) {
      if (state.status === "in_progress") {
        ids.add(bookId);
      }
    }
    return ids;
  }, [transfersByBookId]);

  const uploadingCount = activeTransferIds.size;

  return {
    transfersByBookId,
    activeTransferIds,
    uploadingCount,
    startUpload,
    retryUpload,
    backUpLocalBooks,
    cancel,
    dismiss,
  };
}
