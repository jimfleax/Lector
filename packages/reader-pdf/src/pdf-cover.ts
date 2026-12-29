/**
 * PDF page-1 cover thumbnail renderer using local bundled PDF.js worker.
 *
 * Security invariants (ADR 0010):
 * - Local bundled workerSrc required; external http(s)/CDN worker URLs rejected.
 * - Passes `isEvalSupported: false`, `disableAutoFetch: true`, `enableXfa: false`.
 * - Destroys document & loading task cleanly in finally to avoid worker leaks.
 */
import { assertLocalWorkerUrl } from "./pdf-engine.js";

const DEFAULT_MAX_WIDTH = 240;
const DEFAULT_MAX_HEIGHT = 360;
const DEFAULT_QUALITY = 0.82;
const MAX_RENDER_SCALE = 3.0;
const MAX_DPR = 2;

export interface PdfCoverThumbnailOptions {
  readonly workerSrc: string;
  readonly maxWidth?: number | undefined;
  readonly maxHeight?: number | undefined;
  readonly quality?: number | undefined;
}

interface Canvas2dLike {
  fillStyle: string;
  fillRect(x: number, y: number, w: number, h: number): void;
}

interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): Canvas2dLike | null;
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void;
}

function getDocumentLike(): { createElement(tag: "canvas"): CanvasLike } | null {
  const doc = (globalThis as { document?: { createElement?: (tag: string) => unknown } }).document;
  if (!doc || typeof doc.createElement !== "function") {
    return null;
  }
  return doc as { createElement(tag: "canvas"): CanvasLike };
}

function getDevicePixelRatio(): number {
  const win = (globalThis as { window?: { devicePixelRatio?: unknown } }).window;
  const raw = win?.devicePixelRatio;
  return typeof raw === "number" && Number.isFinite(raw) ? Math.max(1, Math.min(MAX_DPR, raw)) : 1;
}

function computeFitDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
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

function canvasToBlob(canvas: CanvasLike, quality: number): Promise<Blob | null> {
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
      quality,
    );
  });
}

export async function renderPdfCoverThumbnail(
  pdfBytes: Uint8Array,
  options: PdfCoverThumbnailOptions,
): Promise<Blob | null> {
  const docLike = getDocumentLike();
  if (!docLike) {
    return null;
  }

  const safeWorkerSrc = assertLocalWorkerUrl(options.workerSrc);
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxHeight = options.maxHeight ?? DEFAULT_MAX_HEIGHT;
  const quality = options.quality ?? DEFAULT_QUALITY;

  const pdfjs = (await import("pdfjs-dist")) as unknown as {
    GlobalWorkerOptions?: { workerSrc: string };
    getDocument(params: Record<string, unknown>): {
      promise: Promise<{
        numPages: number;
        getPage(n: number): Promise<{
          getViewport(params: { scale: number }): { width: number; height: number };
          render(params: Record<string, unknown>): { promise: Promise<void> };
          cleanup?(): void;
        }>;
        destroy(): Promise<void>;
      }>;
      destroy(): Promise<void>;
    };
  };

  if (pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = safeWorkerSrc;
  }

  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);

  const loadingTask = pdfjs.getDocument({
    data: copy,
    isEvalSupported: false,
    disableAutoFetch: true,
    enableXfa: false,
    stopAtErrors: true,
    useSystemFonts: false,
  });

  let pdfDoc: Awaited<typeof loadingTask.promise> | null = null;
  try {
    pdfDoc = await loadingTask.promise;
    if (!pdfDoc || pdfDoc.numPages < 1) {
      return null;
    }

    const page = await pdfDoc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    if (!(baseViewport.width > 0) || !(baseViewport.height > 0)) {
      return null;
    }

    const dpr = getDevicePixelRatio();
    const target = computeFitDimensions(
      baseViewport.width * dpr,
      baseViewport.height * dpr,
      maxWidth * dpr,
      maxHeight * dpr,
    );
    const rawScale = Math.min(
      target.width / baseViewport.width,
      target.height / baseViewport.height,
    );
    const scale = Math.min(MAX_RENDER_SCALE, Math.max(0.05, rawScale));
    const viewport = page.getViewport({ scale });

    const canvas = docLike.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return null;
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    page.cleanup?.();

    return await canvasToBlob(canvas, quality);
  } catch {
    return null;
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy().catch(() => {});
    }
    await loadingTask.destroy().catch(() => {});
  }
}
