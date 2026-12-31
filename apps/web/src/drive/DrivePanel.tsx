import type { BookRecord, BookSource } from "@lector/contracts";
import { useCallback, useMemo, useRef, useState } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Reveal, StaggerList } from "@/components/ui/motion-primitives.js";
import { Separator } from "@/components/ui/separator.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { DriveBookRow, type DriveRowUploadState } from "./DriveBookRow.js";
import {
  REVOCATION_PENDING_MESSAGE,
  type UseDriveState,
  formatDriveStatusMessage,
} from "./useDrive.js";

export interface DrivePanelProps {
  readonly drive: UseDriveState;
  readonly books: readonly BookRecord[];
  readonly driveLoading?: boolean;
  readonly onOpenBook?: (book: BookRecord) => void;
  readonly onBookImported?: (book: BookRecord) => void;
  readonly onBookDownloaded?: (book: BookRecord) => void;
  readonly onBackUpLocalBooks?: () => void;
  readonly onConnect?: () => void;
  readonly initialPendingDeleteFileId?: string | null;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function findDriveSource(book: BookRecord): BookSource | undefined {
  return book.sources.find((s) => s.kind === "google_drive" && typeof s.driveFileId === "string");
}

function resolveBookFileName(book: BookRecord): string {
  if (book.originalFileName && book.originalFileName.trim().length > 0) {
    return book.originalFileName;
  }
  const safeTitle = book.title.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "book";
  return `${safeTitle}.${book.format}`;
}

function isSafeRedirectUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function getStatusBadgeVariant(statusValue: string, isChecking: boolean): BadgeProps["variant"] {
  if (isChecking) return "neutral";
  if (statusValue === "connected") return "success";
  if (statusValue === "revocation_pending") return "warning";
  if (statusValue === "error") return "destructive";
  return "neutral";
}

function getStatusBadgeLabel(statusValue: string, isChecking: boolean): string {
  if (isChecking) return "Checking…";
  if (statusValue === "connected") return "Connected";
  if (statusValue === "revocation_pending") return "Removing access";
  if (statusValue === "error") return "Needs attention";
  return "Not connected";
}

export function DrivePanel(props: DrivePanelProps) {
  const {
    drive,
    books,
    driveLoading = false,
    onOpenBook,
    onBookImported,
    onBookDownloaded,
    onBackUpLocalBooks,
    onConnect,
    initialPendingDeleteFileId = null,
  } = props;

  const uploadInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const [pendingDeleteFileId, setPendingDeleteFileId] = useState<string | null>(
    initialPendingDeleteFileId,
  );
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
  const [rowUploadStates, setRowUploadStates] = useState<
    Readonly<Record<string, DriveRowUploadState>>
  >({});

  const statusValue = drive.status?.status ?? "disconnected";
  const isConfigured = drive.isConfigured !== false;
  const isCheckingDrive = driveLoading || (drive.isLoading && drive.status === null);
  const isConnected =
    isConfigured &&
    !isCheckingDrive &&
    statusValue === "connected" &&
    Boolean(drive.status?.hasRequiredScope);
  const isRevocationPending =
    statusValue === "revocation_pending" || Boolean(drive.status?.revocationPending);
  const actionsDisabled = !isConnected || drive.isBusy || drive.isLoading || isCheckingDrive;
  const connectDisabled = !isConfigured || drive.isBusy || drive.isLoading || isCheckingDrive;
  const pickerDisabled = actionsDisabled || !drive.pickerConfigured;
  const disabledActionHint = isCheckingDrive
    ? "Connecting to Google Drive…"
    : !isConfigured
      ? "Google Drive isn't available right now"
      : !isConnected
        ? "Connect Google Drive first to use this."
        : undefined;

  const hasLocalBooksToBackup = useMemo(() => books.some((b) => !findDriveSource(b)), [books]);

  const progress = drive.downloadProgress;
  const progressFraction =
    progress?.fraction !== null && progress?.fraction !== undefined
      ? Math.max(0, Math.min(1, progress.fraction))
      : null;
  const progressPercentNumber =
    progressFraction !== null ? Math.round(progressFraction * 100) : null;
  const progressPercent = progressPercentNumber !== null ? `${progressPercentNumber}%` : null;

  const registerUploadInput = useCallback((bookId: string, el: HTMLInputElement | null) => {
    if (el) {
      uploadInputRefs.current.set(bookId, el);
    } else {
      uploadInputRefs.current.delete(bookId);
    }
  }, []);

  const handleTriggerUploadPicker = useCallback((bookId: string) => {
    uploadInputRefs.current.get(bookId)?.click();
  }, []);

  const handleConnect = () => {
    if (onConnect) {
      onConnect();
      return;
    }
    void drive.beginConnect().then((res) => {
      if (res && typeof window !== "undefined" && isSafeRedirectUrl(res.authorizationUrl)) {
        window.location.assign(res.authorizationUrl);
      }
    });
  };

  const handlePickFile = () => {
    void drive.importFromPicker().then((book) => {
      if (book) {
        onBookImported?.(book);
      }
    });
  };

  const handleDownloadBook = useCallback(
    (book: BookRecord) => {
      void drive
        .downloadBook({
          bookId: book.publicId,
          fileName: resolveBookFileName(book),
          ...(book.contentFingerprint !== undefined
            ? { expectedSha256: book.contentFingerprint }
            : {}),
        })
        .then((result) => {
          if (result) {
            onBookDownloaded?.(book);
          }
        });
    },
    [drive, onBookDownloaded],
  );

  const handleUploadFile = useCallback(
    (book: BookRecord, file: File) => {
      const bookId = book.publicId;
      let lastProgressAt = 0;
      let lastPercent = -1;
      setRowUploadStates((prev) => ({
        ...prev,
        [bookId]: { status: "uploading", percent: 0 },
      }));
      void drive
        .uploadBook(bookId, file, file.name, {
          onProgress: (p) => {
            const percent = p.fraction !== null ? Math.round(p.fraction * 100) : null;
            const now = Date.now();
            if (
              percent !== 100 &&
              now - lastProgressAt < 120 &&
              (percent === null || percent === lastPercent)
            ) {
              return;
            }
            lastProgressAt = now;
            if (percent !== null) {
              lastPercent = percent;
            }
            setRowUploadStates((prev) => ({
              ...prev,
              [bookId]: { status: "uploading", percent },
            }));
          },
        })
        .then((result) => {
          if (result) {
            setRowUploadStates((prev) => ({
              ...prev,
              [bookId]: { status: "completed", percent: 100 },
            }));
          } else {
            setRowUploadStates((prev) => ({
              ...prev,
              [bookId]: {
                status: "failed",
                percent: null,
                error: "Couldn't upload this file to Google Drive. Please try again.",
              },
            }));
          }
        });
    },
    [drive],
  );

  const handleRequestDelete = useCallback((driveFileId: string) => {
    setPendingDeleteFileId(driveFileId);
    setConfirmDeleteChecked(false);
  }, []);

  const handleCancelDelete = useCallback(() => {
    setPendingDeleteFileId(null);
    setConfirmDeleteChecked(false);
  }, []);

  const handleConfirmDelete = useCallback(
    (driveFileId: string) => {
      if (!confirmDeleteChecked) {
        return;
      }
      void drive.deleteManagedFile(driveFileId, { confirmed: true }).then((result) => {
        if (result) {
          setPendingDeleteFileId(null);
          setConfirmDeleteChecked(false);
        }
      });
    },
    [confirmDeleteChecked, drive],
  );

  return (
    <section
      aria-label="Google Drive"
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 font-sans text-[var(--foreground)] sm:gap-8"
    >
      <Reveal className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 font-serif text-[clamp(1.5rem,2.6vw,2.25rem)] leading-tight font-normal tracking-[-0.015em] text-[var(--foreground)]">
            Google Drive
          </h2>
          <Badge variant={getStatusBadgeVariant(statusValue, isCheckingDrive)}>
            {getStatusBadgeLabel(statusValue, isCheckingDrive)}
          </Badge>
        </div>
        <p className="m-0 max-w-[65ch] text-[0.9375rem] leading-relaxed text-[var(--muted-foreground)]">
          {formatDriveStatusMessage(drive.status)}
        </p>
      </Reveal>

      <Reveal
        delay={0.05}
        className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
      >
        {(drive.status && drive.status.scopes.length > 0) ||
        drive.status?.folderId ||
        drive.status?.booksFolderId ? (
          <div className="flex flex-col gap-1.5 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
            {drive.status && drive.status.scopes.length > 0 && (
              <p className="m-0">
                Access: Only Lector&apos;s folder and files you choose to share.
              </p>
            )}
            {(drive.status?.folderId || drive.status?.booksFolderId) && (
              <p className="m-0">Your Lector folder is ready in Google Drive.</p>
            )}
          </div>
        ) : null}

        {isRevocationPending && (
          <div
            role="status"
            className="flex flex-col gap-3 rounded-[14px] bg-[var(--warning-soft)] px-4 py-3.5 text-[0.875rem] text-[var(--warning)] sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="m-0 leading-relaxed">
              {drive.revocationPendingMessage ?? REVOCATION_PENDING_MESSAGE}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={drive.isBusy || drive.isLoading}
              onClick={() => void drive.retryRevoke()}
            >
              Try removing access again
            </Button>
          </div>
        )}

        {isCheckingDrive && (
          <p
            role="status"
            className="m-0 rounded-[14px] bg-[var(--background)] px-4 py-3 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
          >
            Checking your Google Drive connection… Cloud features will be ready in a moment. Books
            on this device still work normally.
          </p>
        )}

        {!isCheckingDrive && !isConfigured && (
          <p
            role="status"
            className="m-0 rounded-[14px] bg-[var(--background)] px-4 py-3 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
          >
            {drive.error ??
              "Google Drive isn't available right now. You can keep reading books on this device."}
          </p>
        )}

        {isConfigured && !isCheckingDrive && drive.error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 text-[0.875rem] text-[var(--destructive)]"
          >
            <p className="m-0">{drive.error}</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={drive.isBusy || drive.isLoading}
              onClick={() => void drive.refreshStatus()}
            >
              Retry connection
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={drive.isBusy || drive.isLoading}
            onClick={() => void drive.refreshStatus()}
          >
            Check connection
          </Button>

          {!isConnected && !isRevocationPending && (
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={connectDisabled}
              title={!isConfigured ? "Google Drive isn't available right now" : undefined}
              onClick={handleConnect}
            >
              Connect Google Drive
            </Button>
          )}

          {(isConnected || isRevocationPending) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={drive.isBusy || drive.isLoading}
              onClick={() => void drive.disconnect()}
            >
              Disconnect
            </Button>
          )}

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={actionsDisabled}
            title={disabledActionHint}
            onClick={() => void drive.ensureFolder()}
          >
            Set up Lector folder
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={pickerDisabled}
            title={
              disabledActionHint ??
              (!drive.pickerConfigured
                ? "Choosing files from Google Drive isn't set up yet"
                : undefined)
            }
            onClick={handlePickFile}
          >
            Choose from Google Drive
          </Button>
        </div>

        {disabledActionHint && (
          <p className="m-0 hidden text-[0.75rem] leading-relaxed text-[var(--muted-foreground)] hover-none:block">
            {disabledActionHint}
          </p>
        )}

        {!isCheckingDrive && !isConnected && isConfigured && (
          <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
            Connect Google Drive to set up your folder, import books, download for offline reading,
            and back up files. Books on this device still open normally.
          </p>
        )}

        {!drive.pickerConfigured && (
          <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
            Choosing files directly from Google Drive isn&apos;t available right now.
          </p>
        )}

        {progress && (
          <div
            role="status"
            className="flex flex-col gap-2.5 rounded-[14px] bg-[var(--background)] px-4 py-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.8125rem] font-medium text-[var(--foreground)] tabular-nums">
                Downloading: {formatBytes(progress.loadedBytes)}
                {progress.totalBytes !== null ? ` / ${formatBytes(progress.totalBytes)}` : ""}
                {progressPercent ? ` (${progressPercent})` : ""}
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={drive.cancelDownload}>
                Cancel download
              </Button>
            </div>
            {progressPercentNumber !== null && (
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--dot-inactive)]"
              >
                <div
                  className="h-full rounded-full bg-[var(--ns-accent)] transition-[width] duration-200"
                  style={{ width: `${progressPercentNumber}%` }}
                />
              </div>
            )}
          </div>
        )}
      </Reveal>

      <Reveal
        delay={0.08}
        className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h3 className="m-0 font-sans text-[0.875rem] font-medium text-[var(--muted-foreground)]">
              Drive books
            </h3>
            {books.length > 0 && (
              <span className="text-[0.8125rem] text-[var(--muted-foreground)] tabular-nums">
                {books.length}
              </span>
            )}
          </div>
          {onBackUpLocalBooks && hasLocalBooksToBackup && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={actionsDisabled}
              title={disabledActionHint}
              onClick={onBackUpLocalBooks}
            >
              Back up local books to Drive
            </Button>
          )}
        </div>

        <Separator />

        {books.length > 0 && disabledActionHint && (
          <p className="m-0 hidden text-[0.75rem] leading-relaxed text-[var(--muted-foreground)] hover-none:block">
            {disabledActionHint}
          </p>
        )}

        {books.length === 0 ? (
          <p className="m-0 py-2 text-[0.9375rem] text-[var(--muted-foreground)]">
            No books available yet.
          </p>
        ) : (
          <TooltipProvider delayDuration={200}>
            <StaggerList>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {books.map((book) => {
                  const driveSource = findDriveSource(book);
                  const isLectorManaged = driveSource?.isLectorManaged === true;
                  const driveFileId = driveSource?.driveFileId;
                  const isConfirmingDelete =
                    isLectorManaged &&
                    driveFileId !== undefined &&
                    pendingDeleteFileId === driveFileId;
                  return (
                    <DriveBookRow
                      key={book.publicId}
                      book={book}
                      driveSource={driveSource}
                      actionsDisabled={actionsDisabled}
                      disabledActionHint={disabledActionHint}
                      isConfirmingDelete={isConfirmingDelete}
                      confirmDeleteChecked={confirmDeleteChecked}
                      uploadState={rowUploadStates[book.publicId]}
                      registerUploadInput={registerUploadInput}
                      onOpenBook={onOpenBook}
                      onDownloadBook={handleDownloadBook}
                      onUploadFile={handleUploadFile}
                      onTriggerUploadPicker={handleTriggerUploadPicker}
                      onRequestDelete={handleRequestDelete}
                      onConfirmDeleteCheckedChange={setConfirmDeleteChecked}
                      onConfirmDelete={handleConfirmDelete}
                      onCancelDelete={handleCancelDelete}
                    />
                  );
                })}
              </ul>
            </StaggerList>
          </TooltipProvider>
        )}
      </Reveal>
    </section>
  );
}
