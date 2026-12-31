import type { BookRecord, BookSource } from "@lector/contracts";
import { BookOpen, Cloud, CloudDownload, CloudUpload, Copy, Trash2 } from "lucide-react";
import { memo, useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import { type ContextMenuItemDef, useContextMenu } from "@/components/ui/context-menu.js";
import { StaggerItem } from "@/components/ui/motion-primitives.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface DriveRowUploadState {
  readonly status: "uploading" | "completed" | "failed";
  readonly percent: number | null;
  readonly error?: string | undefined;
}

export interface DriveBookRowProps {
  readonly book: BookRecord;
  readonly driveSource: BookSource | undefined;
  readonly actionsDisabled: boolean;
  readonly disabledActionHint: string | undefined;
  readonly isConfirmingDelete: boolean;
  readonly confirmDeleteChecked: boolean;
  readonly uploadState: DriveRowUploadState | undefined;
  readonly registerUploadInput: (bookId: string, el: HTMLInputElement | null) => void;
  readonly onOpenBook?: ((book: BookRecord) => void) | undefined;
  readonly onDownloadBook: (book: BookRecord) => void;
  readonly onUploadFile: (book: BookRecord, file: File) => void;
  readonly onTriggerUploadPicker: (bookId: string) => void;
  readonly onRequestDelete: (driveFileId: string) => void;
  readonly onConfirmDeleteCheckedChange: (checked: boolean) => void;
  readonly onConfirmDelete: (driveFileId: string) => void;
  readonly onCancelDelete: () => void;
}

export const DriveBookRow = memo(function DriveBookRow({
  book,
  driveSource,
  actionsDisabled,
  disabledActionHint,
  isConfirmingDelete,
  confirmDeleteChecked,
  uploadState,
  registerUploadInput,
  onOpenBook,
  onDownloadBook,
  onUploadFile,
  onTriggerUploadPicker,
  onRequestDelete,
  onConfirmDeleteCheckedChange,
  onConfirmDelete,
  onCancelDelete,
}: DriveBookRowProps) {
  const { openContextMenu } = useContextMenu();
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const confirmFieldsetRef = useRef<HTMLFieldSetElement | null>(null);
  const wasConfirmingRef = useRef(isConfirmingDelete);

  useEffect(() => {
    if (isConfirmingDelete && !wasConfirmingRef.current) {
      confirmFieldsetRef.current?.focus();
    } else if (!isConfirmingDelete && wasConfirmingRef.current) {
      deleteTriggerRef.current?.focus();
    }
    wasConfirmingRef.current = isConfirmingDelete;
  }, [isConfirmingDelete]);

  const driveFileId = driveSource?.driveFileId;
  const isLectorManaged = driveSource?.isLectorManaged === true;
  const driveIconLabel = isLectorManaged
    ? "Saved in Google Drive by Lector"
    : "Linked from Google Drive";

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
      onSelect: () => onDownloadBook(book),
    });
  }
  rowMenuItems.push({
    kind: "action",
    id: `drive-upload-${book.publicId}`,
    label: "Back up to Drive",
    icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
    disabled: actionsDisabled,
    onSelect: () => onTriggerUploadPicker(book.publicId),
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
        onSelect: () => onRequestDelete(driveFileId),
      },
    );
  }

  return (
    <li
      onContextMenu={(event) => openContextMenu(event, { items: rowMenuItems, label: book.title })}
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
            <div className="flex flex-wrap items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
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
              {uploadState?.status === "uploading" && (
                <Badge variant="accent">
                  Uploading…{uploadState.percent !== null ? ` ${uploadState.percent}%` : ""}
                </Badge>
              )}
              {uploadState?.status === "completed" && (
                <Badge variant="success">Backed up to Drive</Badge>
              )}
              {uploadState?.status === "failed" && <Badge variant="warning">Upload failed</Badge>}
            </div>
            {uploadState?.status === "uploading" && (
              <div
                aria-hidden="true"
                className="mt-1 h-1.5 w-full max-w-[240px] overflow-hidden rounded-full bg-[var(--dot-inactive)]"
              >
                <div
                  className={
                    uploadState.percent !== null
                      ? "h-full rounded-full bg-[var(--ns-accent)] transition-[width] duration-200"
                      : "h-full w-1/3 animate-pulse rounded-full bg-[var(--ns-accent)]"
                  }
                  style={
                    uploadState.percent !== null ? { width: `${uploadState.percent}%` } : undefined
                  }
                />
              </div>
            )}
            {uploadState?.status === "failed" && uploadState.error && (
              <p role="alert" className="m-0 font-sans text-[0.75rem] text-[var(--destructive)]">
                {uploadState.error}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenBook && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label={`Open ${book.title}`}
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
                aria-label={`Download ${book.title} for offline`}
                onClick={() => onDownloadBook(book)}
              >
                Download for offline
              </Button>
            )}

            <label
              title={disabledActionHint}
              className={`inline-flex h-8 shrink-0 items-center justify-center rounded-[12px] bg-[var(--background)] px-3 font-sans text-[0.8125rem] font-medium whitespace-nowrap text-[var(--foreground)] transition-colors duration-150 max-sm:h-auto max-sm:min-h-9 max-sm:py-1.5 max-sm:text-center max-sm:whitespace-normal pointer-coarse:h-auto pointer-coarse:min-h-10 pointer-coarse:py-2 pointer-coarse:text-center pointer-coarse:whitespace-normal focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)] ${
                actionsDisabled
                  ? "cursor-default opacity-50"
                  : "cursor-pointer hover:bg-[var(--surface-hover)]"
              }`}
            >
              Upload local book to Drive
              <input
                ref={(el) => registerUploadInput(book.publicId, el)}
                type="file"
                accept=".epub,.pdf,.txt,.html,.htm"
                disabled={actionsDisabled}
                aria-label={`Upload local file for ${book.title} to Drive`}
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) {
                    onUploadFile(book, file);
                  }
                }}
              />
            </label>

            {isLectorManaged && driveFileId && !isConfirmingDelete && (
              <Button
                ref={deleteTriggerRef}
                type="button"
                variant="ghost"
                size="sm"
                disabled={actionsDisabled}
                title={disabledActionHint}
                aria-label={`Delete Drive file for ${book.title}`}
                className="text-[var(--destructive)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
                onClick={() => onRequestDelete(driveFileId)}
              >
                Delete Drive file
              </Button>
            )}
          </div>
        </div>

        {isConfirmingDelete && driveFileId && (
          <fieldset
            ref={confirmFieldsetRef}
            tabIndex={-1}
            aria-label={`Confirm deletion of ${book.title}`}
            className="m-0 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border-0 bg-[var(--destructive-soft)] px-3.5 py-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--destructive)]"
          >
            <div className="flex items-center gap-2 text-[0.8125rem] text-[var(--destructive)]">
              <Checkbox
                id={`drive-confirm-delete-${driveFileId}`}
                checked={confirmDeleteChecked}
                onCheckedChange={(checked) => onConfirmDeleteCheckedChange(checked === true)}
                className="border-[var(--destructive)]/50 data-[state=checked]:border-[var(--destructive)] data-[state=checked]:bg-[var(--destructive)]"
              />
              <label htmlFor={`drive-confirm-delete-${driveFileId}`} className="cursor-pointer">
                Yes, permanently delete this copy from my Google Drive
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={actionsDisabled || !confirmDeleteChecked}
                onClick={() => onConfirmDelete(driveFileId)}
              >
                Confirm delete
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onCancelDelete}>
                Cancel
              </Button>
            </div>
          </fieldset>
        )}
      </StaggerItem>
    </li>
  );
});
