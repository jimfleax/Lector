import {
  type ExportArchiveBuilderPort,
  type ExportFileEntry,
  ValidationError,
} from "@lector/application";
import { EXPORT_LIMITS } from "@lector/domain";
import { type Zippable, strToU8, zipSync } from "fflate";

export interface FflateZipAdapterOptions {
  readonly maxArchiveBytes?: number | undefined;
  readonly compressionLevel?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | undefined;
}

function normalizeZipPath(rawPath: string): string {
  const normalized = rawPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (normalized.length === 0 || normalized.split("/").includes("..")) {
    throw new ValidationError(`Invalid export entry path: ${rawPath}`);
  }
  return normalized;
}

/**
 * Implements `ExportArchiveBuilderPort` using `fflate.zipSync`.
 * Rejects unsafe entry paths and archives exceeding `maxArchiveBytes` (default: 50 MiB).
 */
export function createFflateZipAdapter(
  options: FflateZipAdapterOptions = {},
): ExportArchiveBuilderPort {
  const maxArchiveBytes = options.maxArchiveBytes ?? EXPORT_LIMITS.maxArchiveBytes;
  const compressionLevel = options.compressionLevel ?? 6;

  return {
    buildZip(files: readonly ExportFileEntry[]): Uint8Array {
      const entries: Zippable = {};
      for (const file of files) {
        const entryPath = normalizeZipPath(file.path);
        const bytes = typeof file.content === "string" ? strToU8(file.content) : file.content;
        entries[entryPath] = [bytes, { level: compressionLevel }];
      }

      const zipped = zipSync(entries);
      if (zipped.byteLength > maxArchiveBytes) {
        throw new ValidationError(
          `Export archive exceeds maximum size limit (${maxArchiveBytes} bytes)`,
        );
      }

      return zipped;
    },
  };
}
