import type { BookFormat } from "@lector/domain";
import type { ReadableBinarySource, ReaderEngine } from "@lector/reader-core";
import { FoliateEpubEngine, type FoliateEpubEngineOptions } from "@lector/reader-epub";
import { PdfReaderEngine, type PdfReaderEngineOptions } from "@lector/reader-pdf";
import {
  HtmlReaderEngine,
  type HtmlReaderEngineOptions,
  TxtReaderEngine,
  type TxtReaderEngineOptions,
} from "@lector/reader-text";
// NOTE: `pdfjs-dist` is a direct dependency of `@lector/reader-pdf` (not `@lector/web`).
// Import the local worker asset via Vite `?url` so zero external CDN URLs are ever used.
import defaultPdfWorkerUrl from "../../../../packages/reader-pdf/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url";

export { defaultPdfWorkerUrl };

export interface CreateEngineForFormatOptions {
  readonly pdfWorkerSrc?: string;
  readonly pdfOptions?: Omit<PdfReaderEngineOptions, "workerSrc">;
  readonly txtOptions?: TxtReaderEngineOptions;
  readonly htmlOptions?: HtmlReaderEngineOptions;
  readonly epubOptions?: FoliateEpubEngineOptions;
}

export function createEngineForFormat(
  format: BookFormat,
  options: CreateEngineForFormatOptions = {},
): ReaderEngine {
  switch (format) {
    case "txt":
      return new TxtReaderEngine(options.txtOptions);
    case "html":
      return new HtmlReaderEngine(options.htmlOptions);
    case "pdf":
      return new PdfReaderEngine({
        workerSrc: options.pdfWorkerSrc ?? defaultPdfWorkerUrl,
        ...options.pdfOptions,
      });
    case "epub":
      return new FoliateEpubEngine(options.epubOptions);
  }
}

export async function createEngineForFormatAsync(
  format: BookFormat,
  options: CreateEngineForFormatOptions = {},
): Promise<ReaderEngine> {
  switch (format) {
    case "txt": {
      const { TxtReaderEngine: DynamicTxtEngine } = await import("@lector/reader-text");
      return new DynamicTxtEngine(options.txtOptions);
    }
    case "html": {
      const { HtmlReaderEngine: DynamicHtmlEngine } = await import("@lector/reader-text");
      return new DynamicHtmlEngine(options.htmlOptions);
    }
    case "pdf": {
      const { PdfReaderEngine: DynamicPdfEngine } = await import("@lector/reader-pdf");
      return new DynamicPdfEngine({
        workerSrc: options.pdfWorkerSrc ?? defaultPdfWorkerUrl,
        ...options.pdfOptions,
      });
    }
    case "epub": {
      const { FoliateEpubEngine: DynamicEpubEngine } = await import("@lector/reader-epub");
      return new DynamicEpubEngine(options.epubOptions);
    }
  }
}

export function createReadableBinarySourceFromFile(
  file: File,
  contentFingerprint?: string,
): ReadableBinarySource {
  return {
    fileName: file.name,
    byteLength: file.size,
    ...(contentFingerprint !== undefined ? { contentFingerprint } : {}),
    ...(file.type ? { mimeType: file.type } : {}),
    async readAll(): Promise<Uint8Array> {
      const buffer = await file.arrayBuffer();
      return new Uint8Array(buffer);
    },
    async readSlice(start: number, end: number): Promise<Uint8Array> {
      const buffer = await file.slice(start, end).arrayBuffer();
      return new Uint8Array(buffer);
    },
  };
}
