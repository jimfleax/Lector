import type { BookRecord } from "@lector/contracts";
import { type ChangeEvent, memo, useId } from "react";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { Progress } from "@/components/ui/progress.js";
import type { DriveDownloadProgress } from "../drive/drive-downloader.js";
import { hasGoogleDriveSource } from "../library/useBookTransfers.js";
import { SplashLoadingBar } from "../SplashScreen.js";
import type { ReaderStatus } from "./useReaderController.js";

export interface ReaderMissingFilePanelProps {
  readonly book: BookRecord;
  readonly status: ReaderStatus;
  readonly downloadProgress: DriveDownloadProgress | null;
  readonly driveConnected: boolean;
  readonly driveError: string | null;
  readonly onRetryDrive?: (() => void) | undefined;
  readonly onConnectDrive?: (() => void) | undefined;
  readonly onRetryDownload: () => void;
  readonly onCancelDownload: () => void;
  readonly onReselectFile: (event: ChangeEvent<HTMLInputElement>) => void;
}

export const ReaderMissingFilePanel = memo(function ReaderMissingFilePanel({
  book,
  status,
  downloadProgress,
  driveConnected,
  driveError,
  onRetryDrive,
  onConnectDrive,
  onRetryDownload,
  onCancelDownload,
  onReselectFile,
}: ReaderMissingFilePanelProps) {
  const inputId = useId();
  const hasDrive = hasGoogleDriveSource(book);

  if (status === "waiting_for_drive") {
    return (
      <section
        aria-label="Connecting to Google Drive"
        className="mx-auto my-auto flex w-full max-w-lg flex-col items-center gap-4 rounded-[16px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-4 text-center text-[var(--reader-ink)] sm:rounded-[20px] sm:p-8"
      >
        <SplashLoadingBar label="Connecting to Google Drive to load this book…" />
      </section>
    );
  }

  if (status === "downloading") {
    const hasFraction =
      downloadProgress?.fraction !== null && downloadProgress?.fraction !== undefined;
    const percent = hasFraction ? Math.round((downloadProgress.fraction ?? 0) * 100) : 15;
    return (
      <section
        aria-label="Downloading book from Google Drive"
        className="mx-auto my-auto flex w-full max-w-lg flex-col gap-4 rounded-[16px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-4 text-[var(--reader-ink)] sm:rounded-[20px] sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--reader-ink)]">
            Downloading book from Google Drive…
          </p>
          {hasFraction && (
            <span className="font-sans text-[0.8125rem] tabular-nums text-[var(--reader-muted)]">
              {percent}%
            </span>
          )}
        </div>
        <Progress
          aria-label="Cloud download progress"
          value={percent}
          max={100}
          className="bg-[var(--reader-border)]"
          indicatorClassName="bg-[var(--reader-accent)]"
        />
        <div>
          <Button variant="secondary" size="sm" onClick={onCancelDownload}>
            Cancel download
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Re-select local book file"
      className="mx-auto my-auto flex w-full max-w-lg flex-col gap-4 rounded-[16px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-4 text-[var(--reader-ink)] sm:rounded-[20px] sm:p-8"
    >
      <p className="m-0 font-sans text-[0.9375rem] leading-relaxed text-[var(--reader-ink)]">
        {status === "download_error"
          ? "We couldn't download this book from Google Drive right now. You can retry the download or re-select the local file."
          : hasDrive && driveError && !driveConnected
            ? "We couldn't connect to Google Drive to load this book. Retry connecting or re-select the local file."
            : hasDrive && !driveConnected
              ? "This book is backed up in Google Drive. Connect Google Drive to download it automatically, or re-select the local file."
              : "This book file is not stored on this device. Re-select the local "}
        {status !== "download_error" && !(hasDrive && !driveConnected) && (
          <>
            <strong className="font-semibold">{book.format.toUpperCase()}</strong> file to continue
            reading.
          </>
        )}
      </p>
      {(status === "download_error" ||
        (hasDrive && !driveConnected && (onRetryDrive || onConnectDrive))) && (
        <div className="flex flex-wrap items-center gap-2">
          {status === "download_error" && (
            <Button variant="default" size="sm" onClick={onRetryDownload}>
              Retry download
            </Button>
          )}
          {hasDrive && !driveConnected && driveError && onRetryDrive && (
            <Button variant="default" size="sm" onClick={onRetryDrive}>
              Retry Drive connection
            </Button>
          )}
          {hasDrive && !driveConnected && onConnectDrive && (
            <Button variant="secondary" size="sm" onClick={onConnectDrive}>
              Connect Google Drive
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <label
          htmlFor={inputId}
          className="font-sans text-[0.8125rem] font-medium text-[var(--reader-muted)]"
        >
          Choose local file
        </label>
        <Input
          id={inputId}
          type="file"
          accept={book.format === "html" ? ".html,.htm" : `.${book.format}`}
          onChange={onReselectFile}
          className="h-auto border-[var(--reader-border)] bg-[var(--reader-canvas)] py-2.5 text-[var(--reader-ink)] file:mr-3 file:rounded-[8px] file:bg-[var(--reader-surface)] file:px-3 file:py-1 file:text-[var(--reader-ink)]"
        />
      </div>
    </section>
  );
});
