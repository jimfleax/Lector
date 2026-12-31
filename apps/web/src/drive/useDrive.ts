import type {
  BookRecord,
  DriveConnectBeginRequest,
  DriveConnectBeginResponseData,
  DriveConnectCompleteRequest,
  DriveDeleteFileResponseData,
  DriveDisconnectResponseData,
  DriveFolderEnsureData,
  DriveImportRequest,
  DriveStatusData,
  DriveUploadResponseData,
} from "@lector/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import { type DriveApiClient, DriveApiError, type DriveUploadProgress } from "./api.js";
import { readDriveAccessHint, writeDriveAccessHint } from "./drive-access-hint.js";
import {
  DriveDownloadError,
  type DriveDownloadProgress,
  type DriveDownloadResult,
  downloadDriveBook,
} from "./drive-downloader.js";
import { type DrivePickerLoader, DrivePickerError } from "./picker-loader.js";

export const REVOCATION_PENDING_MESSAGE =
  "Google Drive is disconnected here, but we couldn't finish removing access with Google. Try again when you're back online.";

export function formatDriveStatusMessage(status: DriveStatusData | null): string {
  if (!status) {
    return "We haven't checked your Google Drive connection yet.";
  }
  if (status.status === "revocation_pending" || status.revocationPending) {
    return REVOCATION_PENDING_MESSAGE;
  }
  switch (status.status) {
    case "connected":
      return "Google Drive is connected.";
    case "disconnected":
      return "Google Drive isn't connected.";
    case "error":
      return "We couldn't reach your Google Drive connection. Please reconnect.";
  }
}

export const DRIVE_UNAVAILABLE_MESSAGE =
  "Google Drive isn't available right now. You can keep reading books on this device.";

const DOWNLOAD_PROGRESS_THROTTLE_MS = 120;

function isConfigUnavailableError(err: unknown): boolean {
  return err instanceof DriveApiError && err.code === "CONFIG_UNAVAILABLE";
}

export function toSafeDriveErrorMessage(error: unknown): string {
  if (error instanceof DrivePickerError) {
    switch (error.code) {
      case "PICKER_NOT_CONFIGURED":
        return "Choosing files directly from Google Drive isn't set up right now.";
      case "PICKER_LOAD_FAILED":
        return "Couldn't open the Google Drive file chooser right now. Please try again.";
      case "PICKER_INVALID_SELECTION":
        return "We couldn't read the details of that Google Drive file. Please try choosing it again.";
    }
  }
  if (error instanceof DriveDownloadError) {
    switch (error.code) {
      case "DOWNLOAD_CANCELLED":
        return "Download cancelled. Your existing copy on this device was kept.";
      case "DOWNLOAD_TOO_LARGE":
        return "This book is too large to download. Try a smaller file.";
      case "LENGTH_MISMATCH":
      case "HASH_MISMATCH":
      case "VALIDATION_FAILED":
        return "The downloaded file couldn't be verified, so we kept your previous copy. Please try again.";
    }
  }
  if (error instanceof DriveApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "You were signed out. Please sign in again.";
      case "DRIVE_NOT_CONNECTED":
        return "Connect Google Drive first to do this.";
      case "DRIVE_REVOCATION_PENDING":
        return REVOCATION_PENDING_MESSAGE;
      case "DRIVE_FILE_NOT_MANAGED":
        return "Only books that Lector saved to Google Drive can be deleted here.";
      case "CONFIG_UNAVAILABLE":
        return DRIVE_UNAVAILABLE_MESSAGE;
      default:
        return "Couldn't finish that Google Drive action. Please try again.";
    }
  }
  if (error instanceof TypeError) {
    return "Couldn't reach Google Drive right now. Books on this device still work normally.";
  }
  return "Something went wrong with Google Drive. Please try again.";
}

export interface UseDriveOptions {
  readonly driveApi: DriveApiClient;
  readonly accountId?: string | null;
  readonly fileStore?: PersistentFileStore;
  readonly pickerLoader?: DrivePickerLoader;
  readonly autoLoad?: boolean;
}

export interface UseDriveState {
  readonly status: DriveStatusData | null;
  readonly isLoading: boolean;
  readonly isBusy: boolean;
  readonly error: string | null;
  readonly revocationPendingMessage: string | null;
  readonly downloadProgress: DriveDownloadProgress | null;
  readonly pickerConfigured: boolean;
  readonly isConfigured?: boolean;
  readonly hasStoredDriveAccess?: boolean;
  refreshStatus(): Promise<DriveStatusData | null>;
  beginConnect(
    input?: Omit<DriveConnectBeginRequest, "mode">,
  ): Promise<DriveConnectBeginResponseData | null>;
  completeConnect(
    input: Omit<DriveConnectCompleteRequest, "mode">,
  ): Promise<DriveStatusData | null>;
  ensureFolder(): Promise<DriveFolderEnsureData | null>;
  importFile(input: DriveImportRequest): Promise<BookRecord | null>;
  importFromPicker(options?: { readonly accessToken?: string }): Promise<BookRecord | null>;
  downloadBook(input: {
    readonly bookId: string;
    readonly fileName: string;
    readonly expectedSha256?: string;
  }): Promise<DriveDownloadResult | null>;
  cancelDownload(): void;
  uploadBook(
    bookId: string,
    file: File | Blob,
    fileName?: string,
    options?: {
      readonly signal?: AbortSignal;
      readonly onProgress?: (progress: DriveUploadProgress) => void;
    },
  ): Promise<DriveUploadResponseData | null>;
  disconnect(): Promise<DriveDisconnectResponseData | null>;
  retryRevoke(): Promise<DriveDisconnectResponseData | null>;
  deleteManagedFile(
    driveFileId: string,
    options: { readonly confirmed: boolean },
  ): Promise<DriveDeleteFileResponseData | null>;
  clearError(): void;
}

export function useDrive(options: UseDriveOptions): UseDriveState {
  const { driveApi, accountId = null, fileStore, pickerLoader, autoLoad = false } = options;

  const [status, setStatus] = useState<DriveStatusData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [revocationPendingMessage, setRevocationPendingMessage] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DriveDownloadProgress | null>(null);
  const [isConfigured, setIsConfigured] = useState<boolean>(true);
  const [hasStoredDriveAccess, setHasStoredDriveAccess] = useState<boolean>(
    () => readDriveAccessHint(accountId) === true,
  );

  const downloadAbortRef = useRef<AbortController | null>(null);
  const prevAccountIdRef = useRef<string | null>(accountId);
  const accountEpochRef = useRef(0);
  const statusRevisionRef = useRef(0);

  useEffect(() => {
    if (prevAccountIdRef.current !== accountId) {
      prevAccountIdRef.current = accountId;
      accountEpochRef.current += 1;
      downloadAbortRef.current?.abort();
      setStatus(null);
      setError(null);
      setRevocationPendingMessage(null);
      setIsConfigured(true);
      setIsLoading(false);
      setIsBusy(false);
      setDownloadProgress(null);
    }
    setHasStoredDriveAccess(readDriveAccessHint(accountId) === true);
  }, [accountId]);

  useEffect(() => {
    const startEpoch = accountEpochRef.current;
    return () => {
      if (accountEpochRef.current === startEpoch) {
        accountEpochRef.current += 1;
      }
      downloadAbortRef.current?.abort();
    };
  }, []);

  const ensureDriveReady = useCallback((): boolean => {
    if (!isConfigured) {
      setError(DRIVE_UNAVAILABLE_MESSAGE);
      return false;
    }
    if (status?.status !== "connected" || !status.hasRequiredScope) {
      setError("Connect Google Drive first to do this.");
      return false;
    }
    return true;
  }, [isConfigured, status]);

  const applyStatus = useCallback((next: DriveStatusData, targetAccountId: string | null) => {
    statusRevisionRef.current += 1;
    setIsConfigured(true);
    setStatus(next);
    const hasAccess = next.status === "connected" && Boolean(next.hasRequiredScope);
    setHasStoredDriveAccess(hasAccess);
    writeDriveAccessHint(targetAccountId, hasAccess);
    if (next.status === "revocation_pending" || next.revocationPending) {
      setRevocationPendingMessage(REVOCATION_PENDING_MESSAGE);
    } else {
      setRevocationPendingMessage(null);
    }
  }, []);

  const applyDisconnectResult = useCallback(
    (result: DriveDisconnectResponseData, targetAccountId: string | null) => {
      statusRevisionRef.current += 1;
      if (result.status === "revocation_pending" || result.revocationPending) {
        setRevocationPendingMessage(REVOCATION_PENDING_MESSAGE);
      } else {
        setRevocationPendingMessage(null);
      }
      setHasStoredDriveAccess(false);
      writeDriveAccessHint(targetAccountId, false);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              status: result.status,
              revocationPending: result.revocationPending,
            }
          : null,
      );
    },
    [],
  );

  const runBusyAction = useCallback(
    async <T>(
      action: (epoch: number) => Promise<T>,
      actionOptions: { readonly requireReady?: boolean; readonly trackConfigError?: boolean } = {},
    ): Promise<T | null> => {
      const { requireReady = true, trackConfigError = true } = actionOptions;
      if (requireReady && !ensureDriveReady()) {
        return null;
      }
      const epoch = accountEpochRef.current;
      setIsBusy(true);
      setError(null);
      try {
        return await action(epoch);
      } catch (err) {
        if (epoch !== accountEpochRef.current) {
          return null;
        }
        if (trackConfigError && isConfigUnavailableError(err)) {
          setIsConfigured(false);
        }
        setError(toSafeDriveErrorMessage(err));
        return null;
      } finally {
        if (epoch === accountEpochRef.current) {
          setIsBusy(false);
        }
      }
    },
    [ensureDriveReady],
  );

  const refreshStatus = useCallback(async (): Promise<DriveStatusData | null> => {
    const epoch = accountEpochRef.current;
    const startRevision = statusRevisionRef.current;
    const targetAccountId = accountId;
    setIsLoading(true);
    setError(null);
    try {
      const next = await driveApi.getStatus();
      if (epoch !== accountEpochRef.current || startRevision !== statusRevisionRef.current) {
        return null;
      }
      applyStatus(next, targetAccountId);
      return next;
    } catch (err) {
      if (epoch !== accountEpochRef.current || startRevision !== statusRevisionRef.current) {
        return null;
      }
      if (isConfigUnavailableError(err)) {
        setIsConfigured(false);
      }
      setError(toSafeDriveErrorMessage(err));
      return null;
    } finally {
      if (epoch === accountEpochRef.current) {
        setIsLoading(false);
      }
    }
  }, [accountId, applyStatus, driveApi]);

  useEffect(() => {
    if (autoLoad) {
      void refreshStatus();
    }
  }, [autoLoad, refreshStatus]);

  const beginConnect = useCallback(
    async (
      input: Omit<DriveConnectBeginRequest, "mode"> = {},
    ): Promise<DriveConnectBeginResponseData | null> =>
      runBusyAction(
        async (epoch) => {
          const res = await driveApi.beginConnect(input);
          if (epoch !== accountEpochRef.current) {
            return null;
          }
          setIsConfigured(true);
          return res;
        },
        { requireReady: false },
      ),
    [driveApi, runBusyAction],
  );

  const completeConnect = useCallback(
    async (input: Omit<DriveConnectCompleteRequest, "mode">): Promise<DriveStatusData | null> => {
      const targetAccountId = accountId;
      return runBusyAction(
        async (epoch) => {
          const result = await driveApi.completeConnect(input);
          if (epoch !== accountEpochRef.current) {
            return null;
          }
          applyStatus(result.connection, targetAccountId);
          return result.connection;
        },
        { requireReady: false, trackConfigError: false },
      );
    },
    [accountId, applyStatus, driveApi, runBusyAction],
  );

  const ensureFolder = useCallback(
    async (): Promise<DriveFolderEnsureData | null> =>
      runBusyAction(async (epoch) => {
        const folder = await driveApi.ensureFolder();
        if (epoch !== accountEpochRef.current) {
          return null;
        }
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                folderId: folder.rootFolderId,
                booksFolderId: folder.booksFolderId,
              }
            : prev,
        );
        return folder;
      }),
    [driveApi, runBusyAction],
  );

  const importFile = useCallback(
    async (input: DriveImportRequest): Promise<BookRecord | null> =>
      runBusyAction(async (epoch) => {
        const book = await driveApi.importFile(input);
        return epoch === accountEpochRef.current ? book : null;
      }),
    [driveApi, runBusyAction],
  );

  const importFromPicker = useCallback(
    async (opts: { readonly accessToken?: string } = {}): Promise<BookRecord | null> => {
      if (!ensureDriveReady()) {
        return null;
      }
      if (!pickerLoader) {
        setError("Choosing files directly from Google Drive isn't set up right now.");
        return null;
      }
      return runBusyAction(
        async (epoch) => {
          const selection = await pickerLoader.pickFile(opts);
          if (epoch !== accountEpochRef.current || selection.status === "cancelled") {
            return null;
          }
          const book = await driveApi.importFile({
            driveFileId: selection.file.driveFileId,
            fileName: selection.file.name,
            ...(selection.file.mimeType ? { mimeType: selection.file.mimeType } : {}),
            ...(selection.file.sizeBytes !== undefined
              ? { sizeBytes: selection.file.sizeBytes }
              : {}),
          });
          return epoch === accountEpochRef.current ? book : null;
        },
        { requireReady: false },
      );
    },
    [driveApi, ensureDriveReady, pickerLoader, runBusyAction],
  );

  const cancelDownload = useCallback(() => {
    downloadAbortRef.current?.abort();
  }, []);

  const downloadBook = useCallback(
    async (input: {
      readonly bookId: string;
      readonly fileName: string;
      readonly expectedSha256?: string;
    }): Promise<DriveDownloadResult | null> => {
      if (!ensureDriveReady()) {
        return null;
      }
      if (!fileStore) {
        setError("Offline storage isn't available on this device right now.");
        return null;
      }
      downloadAbortRef.current?.abort();
      const controller = new AbortController();
      downloadAbortRef.current = controller;
      const epoch = accountEpochRef.current;

      setIsBusy(true);
      setError(null);
      setDownloadProgress({ loadedBytes: 0, totalBytes: null, fraction: null });

      let lastProgressAt = 0;
      let lastPercent = -1;

      try {
        const result = await downloadDriveBook({
          driveApi,
          fileStore,
          bookId: input.bookId,
          fileName: input.fileName,
          ...(input.expectedSha256 !== undefined ? { expectedSha256: input.expectedSha256 } : {}),
          signal: controller.signal,
          onProgress: (progress) => {
            if (epoch !== accountEpochRef.current) {
              return;
            }
            const now = Date.now();
            const percent = progress.fraction !== null ? Math.round(progress.fraction * 100) : null;
            if (
              percent !== 100 &&
              now - lastProgressAt < DOWNLOAD_PROGRESS_THROTTLE_MS &&
              (percent === null || percent === lastPercent)
            ) {
              return;
            }
            lastProgressAt = now;
            if (percent !== null) {
              lastPercent = percent;
            }
            setDownloadProgress(progress);
          },
        });
        return epoch === accountEpochRef.current ? result : null;
      } catch (err) {
        if (epoch !== accountEpochRef.current) {
          return null;
        }
        if (isConfigUnavailableError(err)) {
          setIsConfigured(false);
        }
        setError(toSafeDriveErrorMessage(err));
        return null;
      } finally {
        if (downloadAbortRef.current === controller) {
          downloadAbortRef.current = null;
        }
        if (epoch === accountEpochRef.current) {
          setIsBusy(false);
          setDownloadProgress(null);
        }
      }
    },
    [driveApi, ensureDriveReady, fileStore],
  );

  const uploadBook = useCallback(
    async (
      bookId: string,
      file: File | Blob,
      fileName?: string,
      uploadOptions?: {
        readonly signal?: AbortSignal;
        readonly onProgress?: (progress: DriveUploadProgress) => void;
      },
    ): Promise<DriveUploadResponseData | null> =>
      runBusyAction(async (epoch) => {
        const result = await driveApi.uploadBook(bookId, file, {
          ...(fileName !== undefined ? { fileName } : {}),
          ...(uploadOptions?.signal !== undefined ? { signal: uploadOptions.signal } : {}),
          ...(uploadOptions?.onProgress !== undefined
            ? { onProgress: uploadOptions.onProgress }
            : {}),
        });
        return epoch === accountEpochRef.current ? result : null;
      }),
    [driveApi, runBusyAction],
  );

  const disconnect = useCallback(async (): Promise<DriveDisconnectResponseData | null> => {
    const targetAccountId = accountId;
    return runBusyAction(
      async (epoch) => {
        const result = await driveApi.disconnect();
        if (epoch !== accountEpochRef.current) {
          return null;
        }
        applyDisconnectResult(result, targetAccountId);
        return result;
      },
      { requireReady: false, trackConfigError: false },
    );
  }, [accountId, applyDisconnectResult, driveApi, runBusyAction]);

  const retryRevoke = useCallback(async (): Promise<DriveDisconnectResponseData | null> => {
    const targetAccountId = accountId;
    return runBusyAction(
      async (epoch) => {
        const result = await driveApi.retryRevoke();
        if (epoch !== accountEpochRef.current) {
          return null;
        }
        applyDisconnectResult(result, targetAccountId);
        return result;
      },
      { requireReady: false, trackConfigError: false },
    );
  }, [accountId, applyDisconnectResult, driveApi, runBusyAction]);

  const deleteManagedFile = useCallback(
    async (
      driveFileId: string,
      deleteOptions: { readonly confirmed: boolean },
    ): Promise<DriveDeleteFileResponseData | null> => {
      if (!ensureDriveReady()) {
        return null;
      }
      if (!deleteOptions.confirmed) {
        setError("Please check the box to confirm before deleting this copy from Google Drive.");
        return null;
      }
      return runBusyAction(
        async (epoch) => {
          const result = await driveApi.deleteManagedFile(driveFileId, { confirmed: true });
          return epoch === accountEpochRef.current ? result : null;
        },
        { requireReady: false },
      );
    },
    [driveApi, ensureDriveReady, runBusyAction],
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return {
    status,
    isLoading,
    isBusy,
    error,
    revocationPendingMessage,
    downloadProgress,
    pickerConfigured: pickerLoader?.isConfigured() ?? false,
    isConfigured,
    hasStoredDriveAccess,
    refreshStatus,
    beginConnect,
    completeConnect,
    ensureFolder,
    importFile,
    importFromPicker,
    downloadBook,
    cancelDownload,
    uploadBook,
    disconnect,
    retryRevoke,
    deleteManagedFile,
    clearError,
  };
}
