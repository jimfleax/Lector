import type { BookFormat } from "@lector/domain";
import { extractEmbeddedCover } from "@lector/reader-core";

export const THUMBNAIL_MAX_WIDTH = 240;
export const THUMBNAIL_MAX_HEIGHT = 360;
const THUMBNAIL_QUALITY = 0.82;

export function computeThumbnailDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth = THUMBNAIL_MAX_WIDTH,
  maxHeight = THUMBNAIL_MAX_HEIGHT,
): { readonly width: number; readonly height: number } {
  if (!(srcWidth > 0) || !(srcHeight > 0)) {
    return { width: maxWidth, height: maxHeight };
  }
  const scale = Math.min(1, maxWidth / srcWidth, maxHeight / srcHeight);
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

function canvasToThumbnailBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.size > 0) {
          resolve(webpBlob);
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            resolve(jpegBlob && jpegBlob.size > 0 ? jpegBlob : null);
          },
          "image/jpeg",
          0.85,
        );
      },
      "image/webp",
      THUMBNAIL_QUALITY,
    );
  });
}

async function downscaleRasterBlob(blob: Blob): Promise<Blob> {
  if (blob.type === "image/svg+xml") {
    return blob;
  }
  if (typeof globalThis.createImageBitmap !== "function" || typeof document === "undefined") {
    return blob;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await globalThis.createImageBitmap(blob);
    const target = computeThumbnailDimensions(bitmap.width, bitmap.height);
    // Avoid re-encoding images that are already small and lightweight.
    if (bitmap.width <= target.width && bitmap.height <= target.height && blob.size <= 64 * 1024) {
      return blob;
    }

    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return blob;
    }
    ctx.drawImage(bitmap, 0, 0, target.width, target.height);
    const encoded = await canvasToThumbnailBlob(canvas);
    if (!encoded) {
      return blob;
    }
    return encoded.size < blob.size || bitmap.width > target.width || bitmap.height > target.height
      ? encoded
      : blob;
  } catch {
    return blob;
  } finally {
    bitmap?.close();
  }
}

/**
 * Extracts a lightweight cover thumbnail Blob from a local ebook file.
 * Returns `null` when the book format carries no cover art or extraction fails.
 */
export async function extractBookCoverThumbnail(
  format: BookFormat,
  file: File,
  options?: { readonly pdfWorkerSrc?: string },
): Promise<Blob | null> {
  if (format === "txt") {
    return null;
  }

  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (format === "pdf") {
      const [{ renderPdfCoverThumbnail }, workerMod] = await Promise.all([
        import("@lector/reader-pdf"),
        options?.pdfWorkerSrc !== undefined
          ? Promise.resolve({ default: options.pdfWorkerSrc })
          : import(
              "../../../../packages/reader-pdf/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url"
            ),
      ]);
      return await renderPdfCoverThumbnail(bytes, {
        workerSrc: options?.pdfWorkerSrc ?? workerMod.default,
        maxWidth: THUMBNAIL_MAX_WIDTH,
        maxHeight: THUMBNAIL_MAX_HEIGHT,
        quality: THUMBNAIL_QUALITY,
      });
    }

    const extracted = extractEmbeddedCover(format, bytes);
    if (!extracted) {
      return null;
    }
    const copy = new Uint8Array(extracted.bytes.byteLength);
    copy.set(extracted.bytes);
    const rawBlob = new Blob([copy.buffer], { type: extracted.mimeType });
    return await downscaleRasterBlob(rawBlob);
  } catch {
    return null;
  }
}
