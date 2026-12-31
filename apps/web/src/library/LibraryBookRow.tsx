import type { BookRecord } from "@lector/contracts";
import { BookOpen, Cloud, CloudUpload, Copy, Trash2, X } from "lucide-react";
import { memo } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { type ContextMenuItemDef, useContextMenu } from "../components/ui/context-menu.js";
import { StaggerItem } from "../components/ui/motion-primitives.js";
import { Progress } from "../components/ui/progress.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip.js";
import { BookPoster } from "../components/BookPoster.js";
import { DottedProgressBar } from "../components/DottedProgressBar.js";
import type { ShelfLengthScale } from "../home/home-helpers.js";
import { hasGoogleDriveSource } from "../lib/book-sources.js";
import type { BookTransferState } from "./useBookTransfers.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

function getStatusBadgeVariant(status: BookRecord["status"]): "accent" | "success" | "neutral" {
  if (status === "reading") {
    return "accent";
  }
  if (status === "finished") {
    return "success";
  }
  return "neutral";
}

export interface LibraryBookRowProps {
  readonly book: BookRecord;
  readonly coverUrl: string | null;
  readonly hasLocalFile: boolean;
  readonly progress: number | null;
  readonly shelfScale: ShelfLengthScale | null;
  readonly transfer: BookTransferState | undefined;
  readonly driveConnected: boolean;
  readonly busy: boolean;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onRequestDelete: (book: BookRecord) => void;
  readonly onRetryUpload?: ((bookId: string) => void) | undefined;
  readonly onCancelTransfer?: ((bookId: string) => void) | undefined;
  readonly onUploadBook?: ((book: BookRecord) => void) | undefined;
  readonly onBackUpLocalBooks?: (() => void) | undefined;
}

export const LibraryBookRow = memo(function LibraryBookRow({
  book,
  coverUrl,
  hasLocalFile,
  progress,
  shelfScale,
  transfer,
  driveConnected,
  busy,
  onOpenBook,
  onRequestDelete,
  onRetryUpload,
  onCancelTransfer,
  onUploadBook,
  onBackUpLocalBooks,
}: LibraryBookRowProps) {
  const { openContextMenu } = useContextMenu();

  const inDrive = hasGoogleDriveSource(book);
  const driveLabel = hasLocalFile ? "In Google Drive" : "In Google Drive (cloud only)";
  const isUploading = transfer?.status === "in_progress" && transfer.kind === "upload";
  const uploadFailed =
    (transfer?.status === "failed" || transfer?.status === "cancelled") &&
    transfer.kind === "upload";
  const uploadPercent =
    transfer?.fraction !== null && transfer?.fraction !== undefined
      ? Math.round(transfer.fraction * 100)
      : null;
  const hasProgress = progress !== null && progress !== undefined;
  const showStatusBadge =
    book.status !== "want_to_read" && !(book.status === "reading" && hasProgress);
  const statusLabel =
    book.status === "want_to_read"
      ? "Want to read"
      : book.status === "reading"
        ? "Reading"
        : book.status === "finished"
          ? "Finished"
          : book.status.replace(/_/g, " ");
  const titleAndAuthor =
    book.authors.length > 0 ? `${book.title} — ${book.authors.join(", ")}` : book.title;

  const rowMenuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: `lib-open-${book.publicId}`,
      label: "Open",
      icon: <BookOpen className="size-4" strokeWidth={1.75} />,
      onSelect: () => onOpenBook(book),
    },
    {
      kind: "action",
      id: `lib-copy-${book.publicId}`,
      label: "Copy title & author",
      icon: <Copy className="size-4" strokeWidth={1.75} />,
      onSelect: () => {
        void copyTextToClipboard(titleAndAuthor);
      },
    },
  ];
  if (uploadFailed && driveConnected && onRetryUpload) {
    rowMenuItems.push({
      kind: "action",
      id: `lib-retry-upload-${book.publicId}`,
      label: "Retry upload",
      icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
      onSelect: () => onRetryUpload(book.publicId),
    });
  } else if (!inDrive && hasLocalFile && driveConnected && !isUploading) {
    if (onUploadBook) {
      rowMenuItems.push({
        kind: "action",
        id: `lib-upload-${book.publicId}`,
        label: "Upload to Drive",
        icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
        disabled: busy,
        onSelect: () => onUploadBook(book),
      });
    } else if (onBackUpLocalBooks) {
      rowMenuItems.push({
        kind: "action",
        id: `lib-upload-all-${book.publicId}`,
        label: "Back up all local books",
        icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
        disabled: busy,
        onSelect: onBackUpLocalBooks,
      });
    }
  }
  if (isUploading && onCancelTransfer) {
    rowMenuItems.push({
      kind: "action",
      id: `lib-cancel-${book.publicId}`,
      label: "Cancel transfer",
      icon: <X className="size-4" strokeWidth={1.75} />,
      onSelect: () => onCancelTransfer(book.publicId),
    });
  }
  rowMenuItems.push(
    { kind: "separator", id: `lib-sep-${book.publicId}` },
    {
      kind: "action",
      id: `lib-delete-${book.publicId}`,
      label: "Delete",
      icon: <Trash2 className="size-4" strokeWidth={1.75} />,
      destructive: true,
      disabled: busy,
      onSelect: () => onRequestDelete(book),
    },
  );

  return (
    <li
      onContextMenu={(event) => openContextMenu(event, { items: rowMenuItems, label: book.title })}
    >
      <StaggerItem className="flex flex-col gap-3 rounded-[14px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-3.5 sm:py-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
          <BookPoster title={book.title} coverUrl={coverUrl} />
          <div className="min-w-0 flex-1">
            <p
              data-selectable="true"
              className="m-0 select-text truncate text-[1.125rem] leading-snug text-[var(--foreground)]"
              style={{ fontFamily: "var(--font-serif)" }}
            >
              {book.title}
            </p>
            {book.authors.length > 0 && (
              <p
                data-selectable="true"
                className="m-0 mt-0.5 select-text truncate font-sans text-[0.8125rem] text-[var(--muted-foreground)]"
              >
                {book.authors.join(", ")}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
              <Badge variant="neutral" className="bg-[var(--background)]/75">
                {book.format.toUpperCase()}
              </Badge>
              {showStatusBadge && (
                <Badge variant={getStatusBadgeVariant(book.status)}>{statusLabel}</Badge>
              )}
              {inDrive && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      role="img"
                      aria-label={driveLabel}
                      className="inline-flex items-center text-[var(--muted-foreground)]"
                    >
                      <Cloud
                        className={
                          hasLocalFile
                            ? "size-3.5 shrink-0 text-[var(--ns-accent)]"
                            : "size-3.5 shrink-0 opacity-75"
                        }
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">{driveLabel}</TooltipContent>
                </Tooltip>
              )}
              {isUploading && (
                <Badge variant="accent">
                  Uploading…
                  {uploadPercent !== null ? ` ${uploadPercent}%` : ""}
                </Badge>
              )}
              {uploadFailed && <Badge variant="warning">Upload failed</Badge>}
              {!hasLocalFile && !inDrive && <Badge variant="warning">File needed to open</Badge>}
            </div>

            {isUploading && (
              <div className="mt-2 flex max-w-[320px] items-center gap-2">
                {uploadPercent !== null ? (
                  <Progress
                    aria-label={`Uploading ${book.title} to Google Drive`}
                    value={uploadPercent}
                    max={100}
                    className="h-1.5 flex-1"
                  />
                ) : (
                  <div
                    role="progressbar"
                    aria-label={`Uploading ${book.title} to Google Drive`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--dot-inactive)]"
                  >
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--ns-accent)]" />
                  </div>
                )}
                {onCancelTransfer && (
                  <button
                    type="button"
                    onClick={() => onCancelTransfer(book.publicId)}
                    className="cursor-pointer border-0 bg-transparent p-0 font-sans text-[0.75rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}

            {uploadFailed && transfer?.errorMessage && (
              <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                <span>{transfer.errorMessage}</span>
                {driveConnected && onRetryUpload && (
                  <button
                    type="button"
                    onClick={() => onRetryUpload(book.publicId)}
                    className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[var(--ns-accent)] underline underline-offset-2"
                  >
                    Retry upload
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 sm:flex-nowrap sm:justify-start sm:gap-4 sm:pl-0">
          {hasProgress && (
            <DottedProgressBar
              title={book.title}
              progress={progress}
              fileSizeBytes={book.fileSizeBytes}
              format={book.format}
              shelfScale={shelfScale}
            />
          )}
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={`Open ${book.title}`}
              onClick={() => onOpenBook(book)}
            >
              Open
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-label={`Delete ${book.title}`}
              onClick={() => onRequestDelete(book)}
              className="text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
            >
              <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>Delete</span>
            </Button>
          </div>
        </div>
      </StaggerItem>
    </li>
  );
});
