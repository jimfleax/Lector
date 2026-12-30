import type { BookRecord, BookSource } from "@lector/contracts";
import { BookOpen, Cloud, CloudDownload, CloudUpload, Copy, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  useContextMenu,
} from "@/components/ui/context-menu.js";
import { Reveal, StaggerItem, StaggerList } from "@/components/ui/motion-primitives.js";
import { Separator } from "@/components/ui/separator.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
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

function getStatusBadgeVariant(statusValue: string): BadgeProps["variant"] {
  if (statusValue === "connected") return "success";
  if (statusValue === "revocation_pending") return "warning";
  if (statusValue === "error") return "destructive";
  return "neutral";
}

function getStatusBadgeLabel(statusValue: string): string {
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

  const { openContextMenu } = useContextMenu();
  const uploadInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [pendingDeleteFileId, setPendingDeleteFileId] = useState<string | null>(
    initialPendingDeleteFileId,
  );
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);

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

  const progress = drive.downloadProgress;
  const progressFraction =
    progress?.fraction !== null && progress?.fraction !== undefined
      ? Math.max(0, Math.min(1, progress.fraction))
      : null;
  const progressPercentNumber =
    progressFraction !== null ? Math.round(progressFraction * 100) : null;
  const progressPercent = progressPercentNumber !== null ? `${progressPercentNumber}%` : null;

  const handleConnect = () => {
    if (onConnect) {
      onConnect();
      return;
    }
    void drive.beginConnect().then((res) => {
      if (res && typeof window !== "undefined") {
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

  const handleDownloadBook = (book: BookRecord) => {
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
  };

  const handleConfirmDelete = (driveFileId: string) => {
    if (!confirmDeleteChecked) {
      return;
    }
    void drive.deleteManagedFile(driveFileId, { confirmed: true }).then((result) => {
      if (result) {
        setPendingDeleteFileId(null);
        setConfirmDeleteChecked(false);
      }
    });
  };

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
          <Badge variant={getStatusBadgeVariant(statusValue)}>
            {getStatusBadgeLabel(statusValue)}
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
          {onBackUpLocalBooks && books.some((b) => !findDriveSource(b)) && (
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
                  const driveFileId = driveSource?.driveFileId;
                  const isLectorManaged = driveSource?.isLectorManaged === true;
                  const driveIconLabel = isLectorManaged
                    ? "Saved in Google Drive by Lector"
                    : "Linked from Google Drive";
                  const isConfirmingDelete =
                    isLectorManaged &&
                    driveFileId !== undefined &&
                    pendingDeleteFileId === driveFileId;
                  const rowMenuItems: ContextMenuItemDef[] = [];
                  if (onOpenBook) {
                    rowMenuItems.push({
                      kind: "action",
                      id: `drive-open-${book.publicId}`,
                      label: "Open",
                      icon: <BookOpen className="size-4" strokeWidth={1.75} />,
                      onSelect: () => onOpenBook(book),
                    });
                  }
                  if (driveSource) {
                    rowMenuItems.push({
                      kind: "action",
                      id: `drive-download-${book.publicId}`,
                      label: "Download for offline",
                      icon: <CloudDownload className="size-4" strokeWidth={1.75} />,
                      disabled: actionsDisabled,
                      onSelect: () => handleDownloadBook(book),
                    });
                  }
                  rowMenuItems.push({
                    kind: "action",
                    id: `drive-upload-${book.publicId}`,
                    label: "Back up to Drive",
                    icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
                    disabled: actionsDisabled,
                    onSelect: () => uploadInputRefs.current[book.publicId]?.click(),
                  });
                  if (driveFileId) {
                    rowMenuItems.push({
                      kind: "action",
                      id: `drive-copy-id-${book.publicId}`,
                      label: "Copy Google Drive file ID",
                      icon: <Copy className="size-4" strokeWidth={1.75} />,
                      onSelect: () => {
                        void copyTextToClipboard(driveFileId);
                      },
                    });
                  }
                  if (isLectorManaged && driveFileId && !isConfirmingDelete) {
                    rowMenuItems.push(
                      { kind: "separator", id: `drive-sep-${book.publicId}` },
                      {
                        kind: "action",
                        id: `drive-delete-${book.publicId}`,
                        label: "Delete Drive file",
                        icon: <Trash2 className="size-4" strokeWidth={1.75} />,
                        destructive: true,
                        disabled: actionsDisabled,
                        onSelect: () => {
                          setPendingDeleteFileId(driveFileId);
                          setConfirmDeleteChecked(false);
                        },
                      },
                    );
                  }

                  return (
                    <li
                      key={book.publicId}
                      onContextMenu={(event) =>
                        openContextMenu(event, { items: rowMenuItems, label: book.title })
                      }
                    >
                      <StaggerItem className="flex flex-col gap-2.5 rounded-[14px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-3 sm:px-3.5 sm:py-3.5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 flex-col gap-1">
                            <span
                              data-selectable="true"
                              className="select-text font-serif text-[1.1875rem] leading-snug font-normal text-[var(--foreground)]"
                            >
                              {book.title}
                            </span>
                            <div className="flex items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                              <Badge variant="neutral" className="bg-[var(--background)]/75">
                                {book.format.toUpperCase()}
                              </Badge>
                              {driveSource && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      role="img"
                                      aria-label={driveIconLabel}
                                      className="inline-flex items-center"
                                    >
                                      <Cloud
                                        className={
                                          isLectorManaged
                                            ? "size-3.5 shrink-0 text-[var(--ns-accent)]"
                                            : "size-3.5 shrink-0 text-[var(--muted-foreground)]"
                                        }
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">{driveIconLabel}</TooltipContent>
                                </Tooltip>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {onOpenBook && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => onOpenBook(book)}
                              >
                                Open
                              </Button>
                            )}

                            {driveSource && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={actionsDisabled}
                                title={disabledActionHint}
                                onClick={() => handleDownloadBook(book)}
                              >
                                Download for offline
                              </Button>
                            )}

                            <label
                              title={disabledActionHint}
                              aria-disabled={actionsDisabled || undefined}
                              className={`inline-flex h-8 shrink-0 items-center justify-center rounded-[12px] bg-[var(--background)] px-3 font-sans text-[0.8125rem] font-medium whitespace-nowrap text-[var(--foreground)] transition-colors duration-150 max-sm:h-auto max-sm:min-h-9 max-sm:py-1.5 max-sm:text-center max-sm:whitespace-normal pointer-coarse:h-auto pointer-coarse:min-h-10 pointer-coarse:py-2 pointer-coarse:text-center pointer-coarse:whitespace-normal focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)] ${
                                actionsDisabled
                                  ? "cursor-default opacity-50"
                                  : "cursor-pointer hover:bg-[var(--surface-hover)]"
                              }`}
                            >
                              Upload local book to Drive
                              <input
                                ref={(el) => {
                                  uploadInputRefs.current[book.publicId] = el;
                                }}
                                type="file"
                                accept=".epub,.pdf,.txt,.html,.htm"
                                disabled={actionsDisabled}
                                className="sr-only"
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  event.target.value = "";
                                  if (file) {
                                    void drive.uploadBook(book.publicId, file, file.name);
                                  }
                                }}
                              />
                            </label>

                            {isLectorManaged && driveFileId && !isConfirmingDelete && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={actionsDisabled}
                                title={disabledActionHint}
                                className="text-[var(--destructive)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
                                onClick={() => {
                                  setPendingDeleteFileId(driveFileId);
                                  setConfirmDeleteChecked(false);
                                }}
                              >
                                Delete Drive file
                              </Button>
                            )}
                          </div>
                        </div>

                        {isConfirmingDelete && driveFileId && (
                          <fieldset
                            aria-label={`Confirm deletion of ${book.title}`}
                            className="m-0 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border-0 bg-[var(--destructive-soft)] px-3.5 py-3"
                          >
                            <div className="flex items-center gap-2 text-[0.8125rem] text-[var(--destructive)]">
                              <Checkbox
                                id={`drive-confirm-delete-${driveFileId}`}
                                checked={confirmDeleteChecked}
                                onCheckedChange={(checked) =>
                                  setConfirmDeleteChecked(checked === true)
                                }
                                className="border-[var(--destructive)]/50 data-[state=checked]:border-[var(--destructive)] data-[state=checked]:bg-[var(--destructive)]"
                              />
                              <label
                                htmlFor={`drive-confirm-delete-${driveFileId}`}
                                className="cursor-pointer"
                              >
                                Yes, permanently delete this copy from my Google Drive
                              </label>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                disabled={actionsDisabled || !confirmDeleteChecked}
                                onClick={() => handleConfirmDelete(driveFileId)}
                              >
                                Confirm delete
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setPendingDeleteFileId(null);
                                  setConfirmDeleteChecked(false);
                                }}
                              >
                                Cancel
                              </Button>
                            </div>
                          </fieldset>
                        )}
                      </StaggerItem>
                    </li>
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
