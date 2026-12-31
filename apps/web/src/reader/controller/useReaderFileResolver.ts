import type { BookRecord } from "@lector/contracts";
import { useCallback, useMemo, useRef } from "react";
import type { DriveDownloadProgress } from "../../drive/drive-downloader.js";
import type { PersistentFileStore } from "../../library/persistent-file-store.js";
import type { SessionFileStore } from "../../library/session-file-store.js";
import { hasGoogleDriveSource } from "../../lib/book-sources.js";
import { isPersistentFileStore } from "../../library/useBookTransfers.js";

export type ResolveBookFileOutcome =
  | { readonly kind: "resolved"; readonly file: File }
  | { readonly kind: "waiting_for_drive" }
  | { readonly kind: "missing_file" }
  | { readonly kind: "download_error"; readonly message: string }
  | { readonly kind: "stale" };

export interface ResolveBookFileParams {
  readonly book: BookRecord;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly driveConnected: boolean;
  readonly driveLoading: boolean;
  readonly onDownloadFromDrive?:
    | ((
        book: BookRecord,
        signal: AbortSignal,
        onProgress: (progress: DriveDownloadProgress) => void,
      ) => Promise<File | null>)
    | undefined;
  readonly isCurrent: () => boolean;
  readonly onStatusChange: (status: "loading" | "downloading") => void;
  readonly onDownloadProgress: (progress: DriveDownloadProgress | null) => void;
}

export interface UseReaderFileResolverResult {
  readonly downloadAbortRef: React.MutableRefObject<AbortController | null>;
  readonly hasResolvedLocalFileRef: React.MutableRefObject<boolean>;
  readonly cancelDownload: () => void;
  readonly abortDownload: () => void;
  readonly resolveFile: (params: ResolveBookFileParams) => Promise<ResolveBookFileOutcome>;
}

export function useReaderFileResolver(): UseReaderFileResolverResult {
  const downloadAbortRef = useRef<AbortController | null>(null);
  const hasResolvedLocalFileRef = useRef(false);

  const cancelDownload = useCallback(() => {
    downloadAbortRef.current?.abort();
  }, []);

  const abortDownload = useCallback(() => {
    downloadAbortRef.current?.abort();
    downloadAbortRef.current = null;
  }, []);

  const resolveFile = useCallback(
    async (params: ResolveBookFileParams): Promise<ResolveBookFileOutcome> => {
      const {
        book,
        fileStore,
        driveConnected,
        driveLoading,
        onDownloadFromDrive,
        isCurrent,
        onStatusChange,
        onDownloadProgress,
      } = params;

      // 1. Check in-memory session cache first.
      let resolvedFile: File | null = fileStore.get(book.publicId) ?? null;

      // 2. Check OPFS persistent storage next (survives reloads).
      if (!resolvedFile && isPersistentFileStore(fileStore)) {
        onStatusChange("loading");
        resolvedFile = (await fileStore.getFileAsync(book.publicId).catch(() => undefined)) ?? null;
      }

      if (!isCurrent()) {
        return { kind: "stale" };
      }

      // 3. Wait for Google Drive connection if still loading asynchronously.
      if (!resolvedFile && hasGoogleDriveSource(book) && onDownloadFromDrive && driveLoading) {
        hasResolvedLocalFileRef.current = false;
        return { kind: "waiting_for_drive" };
      }

      // 4. Auto-download from Google Drive when missing locally.
      if (!resolvedFile && driveConnected && hasGoogleDriveSource(book) && onDownloadFromDrive) {
        const controller = new AbortController();
        downloadAbortRef.current = controller;
        onStatusChange("downloading");
        onDownloadProgress({
          loadedBytes: 0,
          totalBytes: book.fileSizeBytes ?? null,
          fraction: 0,
        });
        try {
          resolvedFile = await onDownloadFromDrive(book, controller.signal, (progress) => {
            if (!controller.signal.aborted && isCurrent()) {
              onDownloadProgress(progress);
            }
          });
        } catch (err) {
          if (!isCurrent()) {
            return { kind: "stale" };
          }
          onDownloadProgress(null);
          if (controller.signal.aborted) {
            return { kind: "missing_file" };
          }
          return {
            kind: "download_error",
            message:
              err instanceof Error && err.message
                ? err.message
                : "Couldn't download this book from Google Drive. Check your connection and try again.",
          };
        } finally {
          if (downloadAbortRef.current === controller) {
            downloadAbortRef.current = null;
          }
          if (isCurrent()) {
            onDownloadProgress(null);
          }
        }
        if (!isCurrent()) {
          return { kind: "stale" };
        }
        if (controller.signal.aborted) {
          return { kind: "missing_file" };
        }
      }

      if (!resolvedFile) {
        hasResolvedLocalFileRef.current = false;
        return { kind: "missing_file" };
      }

      hasResolvedLocalFileRef.current = true;
      return { kind: "resolved", file: resolvedFile };
    },
    [],
  );

  return useMemo(
    () => ({
      downloadAbortRef,
      hasResolvedLocalFileRef,
      cancelDownload,
      abortDownload,
      resolveFile,
    }),
    [abortDownload, cancelDownload, resolveFile],
  );
}
