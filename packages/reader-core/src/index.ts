/**
 * @lector/reader-core
 * Shared reader lifecycle, capabilities, and format-native typed anchor envelope.
 */
import type { BookFormat } from "@lector/domain";

export interface EpubAnchorPayload {
  readonly kind: "epub";
  readonly cfi: string;
}

export interface PdfAnchorPayload {
  readonly kind: "pdf";
  readonly page: number;
  readonly rects?: ReadonlyArray<readonly [number, number, number, number]>;
}

export interface TextAnchorPayload {
  readonly kind: "txt" | "html";
  readonly startOffset: number;
  readonly endOffset: number;
}

export type ReaderAnchorPayload =
  | EpubAnchorPayload
  | PdfAnchorPayload
  | TextAnchorPayload;

export interface ReaderAnchor {
  readonly format: BookFormat;
  readonly version: number;
  readonly payload: ReaderAnchorPayload;
}

export interface ReaderCapabilities {
  readonly reflowable: boolean;
  readonly pagination: boolean;
  readonly fontAdjustment: boolean;
  readonly themeAdjustment: boolean;
  readonly textSelection: boolean;
}
