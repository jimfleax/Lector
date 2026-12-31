import { DRIVE_MAX_BINARY_BYTES } from "@lector/contracts";
import { type BinaryMetaRecord, computeSha256Hex } from "@lector/platform-web";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import type { DriveApiClient } from "./api.js";

export type DriveDownloadErrorCode =
  | "DOWNLOAD_CANCELLED"
  | "DOWNLOAD_TOO_LARGE"
  | "LENGTH_MISMATCH"
  | "HASH_MISMATCH"
  | "VALIDATION_FAILED";

export class DriveDownloadError extends Error {
  readonly code: DriveDownloadErrorCode;

  constructor(code: DriveDownloadErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DriveDownloadError";
    this.code = code;
  }
}

export interface DriveDownloadProgress {
  readonly loadedBytes: number;
  readonly totalBytes: number | null;
  readonly fraction: number | null;
}

export interface DownloadDriveBookOptions {
  readonly driveApi: Pick<DriveApiClient, "createDownloadTicket" | "downloadByTicket">;
  readonly fileStore: PersistentFileStore;
  readonly bookId: string;
  readonly fileName: string;
  readonly expectedSha256?: string;
  readonly signal?: AbortSignal;
  readonly maxBytes?: number;
  readonly onProgress?: (progress: DriveDownloadProgress) => void;
}

export interface DriveDownloadResult {
  readonly bookId: string;
  readonly driveFileId: string;
  readonly fileName: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly meta: BinaryMetaRecord;
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new DriveDownloadError("DOWNLOAD_CANCELLED", "Download was cancelled", {
      cause: signal.reason,
    });
  }
}

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function downloadDriveBook(
  options: DownloadDriveBookOptions,
): Promise<DriveDownloadResult> {
  const maxBytes = options.maxBytes ?? DRIVE_MAX_BINARY_BYTES;
  const { signal, onProgress } = options;

  assertNotAborted(signal);

  const ticket = await options.driveApi.createDownloadTicket(options.bookId);
  if (ticket.expectedSizeBytes !== undefined && ticket.expectedSizeBytes > maxBytes) {
    throw new DriveDownloadError(
      "DOWNLOAD_TOO_LARGE",
      `This book is too large to download (max ${Math.round(maxBytes / (1024 * 1024))} MB).`,
    );
  }

  assertNotAborted(signal);

  const streamResult = await options.driveApi.downloadByTicket(ticket.downloadPath, {
    ...(signal !== undefined ? { signal } : {}),
  });

  const expectedTotal = ticket.expectedSizeBytes ?? streamResult.contentLength ?? null;
  if (streamResult.contentLength !== undefined && streamResult.contentLength > maxBytes) {
    throw new DriveDownloadError(
      "DOWNLOAD_TOO_LARGE",
      `This book is too large to download (max ${Math.round(maxBytes / (1024 * 1024))} MB).`,
    );
  }

  const reader = streamResult.stream.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;
  let lastProgressAt = 0;
  let lastPercent = -1;
  const PROGRESS_THROTTLE_MS = 120;

  try {
    for (;;) {
      assertNotAborted(signal);
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      loadedBytes += value.byteLength;
      if (loadedBytes > maxBytes) {
        await reader.cancel("Download exceeded max allowed bytes").catch(() => {});
        throw new DriveDownloadError(
          "DOWNLOAD_TOO_LARGE",
          `This book is too large to download (max ${Math.round(maxBytes / (1024 * 1024))} MB).`,
        );
      }
      chunks.push(value);
      if (onProgress) {
        const fraction =
          expectedTotal !== null && expectedTotal > 0
            ? Math.min(1, loadedBytes / expectedTotal)
            : null;
        const percent = fraction !== null ? Math.round(fraction * 100) : null;
        const now = Date.now();
        const isTerminal = expectedTotal !== null && loadedBytes >= expectedTotal;
        if (
          isTerminal ||
          now - lastProgressAt >= PROGRESS_THROTTLE_MS ||
          (percent !== null && percent !== lastPercent)
        ) {
          lastProgressAt = now;
          if (percent !== null) {
            lastPercent = percent;
          }
          onProgress({
            loadedBytes,
            totalBytes: expectedTotal,
            fraction,
          });
        }
      }
    }
  } catch (err) {
    if (err instanceof DriveDownloadError) {
      throw err;
    }
    if (signal?.aborted) {
      throw new DriveDownloadError("DOWNLOAD_CANCELLED", "Download was cancelled", { cause: err });
    }
    throw err;
  } finally {
    reader.releaseLock();
  }

  assertNotAborted(signal);

  if (ticket.expectedSizeBytes !== undefined && loadedBytes !== ticket.expectedSizeBytes) {
    throw new DriveDownloadError(
      "LENGTH_MISMATCH",
      "The download was incomplete. Please try again.",
    );
  }
  if (streamResult.contentLength !== undefined && loadedBytes !== streamResult.contentLength) {
    throw new DriveDownloadError(
      "LENGTH_MISMATCH",
      "The download was incomplete. Please try again.",
    );
  }

  const bytes = concatChunks(chunks, loadedBytes);
  const sha256 = await computeSha256Hex(bytes);

  if (
    options.expectedSha256 !== undefined &&
    sha256.toLowerCase() !== options.expectedSha256.toLowerCase()
  ) {
    throw new DriveDownloadError(
      "HASH_MISMATCH",
      "The downloaded file couldn't be verified. Please try again.",
    );
  }

  assertNotAborted(signal);

  const contentType = ticket.contentType ?? streamResult.contentType ?? "application/octet-stream";
  const fileBuffer = new Uint8Array(bytes.byteLength);
  fileBuffer.set(bytes);
  const file = new File([fileBuffer.buffer], options.fileName, { type: contentType });

  let meta: BinaryMetaRecord;
  try {
    // PersistentFileStore.saveFile validates via validateImportFile and runs
    // OpfsBinaryStore.saveBinary (temp -> validate -> atomic promote -> commit meta -> clean temp).
    meta = await options.fileStore.saveFile(options.bookId, file);
  } catch (err) {
    throw new DriveDownloadError(
      "VALIDATION_FAILED",
      err instanceof Error
        ? err.message
        : "The downloaded file couldn't be opened or verified. Please try again.",
      { cause: err },
    );
  }

  return {
    bookId: options.bookId,
    driveFileId: ticket.driveFileId,
    fileName: options.fileName,
    byteLength: bytes.byteLength,
    sha256,
    meta,
  };
}
