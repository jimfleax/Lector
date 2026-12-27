/**
 * @lector/reader-core — Engine contracts, capabilities, and format-native anchors.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import type { BookFormat } from "@lector/domain";

/** Quote-based fallback anchor for engine-swap resilience (Phase 3+). */
export interface TextQuoteAnchor {
  readonly exact: string;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

export interface EpubAnchorPayload {
  readonly kind: "epub";
  readonly cfi?: string | undefined;
  readonly href?: string | undefined;
  readonly progression?: number | undefined;
  readonly cssSelector?: string | undefined;
  readonly textQuote?: TextQuoteAnchor | undefined;
}

export interface PdfAnchorPayload {
  readonly kind: "pdf";
  readonly page: number;
  readonly rects?: ReadonlyArray<readonly [number, number, number, number]> | undefined;
  readonly textQuote?: TextQuoteAnchor | undefined;
}

export interface TxtAnchorPayload {
  readonly kind: "txt";
  readonly startOffset: number;
  readonly endOffset: number;
  readonly textQuote?: TextQuoteAnchor | undefined;
}

export interface HtmlAnchorPayload {
  readonly kind: "html";
  readonly startOffset: number;
  readonly endOffset: number;
  readonly cssSelector?: string | undefined;
  readonly textQuote?: TextQuoteAnchor | undefined;
}

export type TextAnchorPayload = TxtAnchorPayload | HtmlAnchorPayload;

export type ReaderAnchorPayload =
  EpubAnchorPayload | PdfAnchorPayload | TxtAnchorPayload | HtmlAnchorPayload;

export interface ReaderAnchor {
  readonly format: BookFormat;
  readonly version: number;
  readonly payload: ReaderAnchorPayload;
}

export interface ReadableBinarySource {
  readonly fileName: string;
  readonly byteLength: number;
  readonly contentFingerprint?: string | undefined;
  readonly mimeType?: string | undefined;
  readAll(): Promise<Uint8Array>;
  readSlice?(start: number, end: number): Promise<Uint8Array>;
}

export interface ReaderLocator {
  readonly format: BookFormat;
  readonly engine: string;
  readonly native: ReaderAnchorPayload;
  readonly quote?: TextQuoteAnchor | undefined;
  readonly progression: number;
}

export interface ReaderSelection {
  readonly locator: ReaderLocator;
  readonly text: string;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

export interface TocItem {
  readonly id: string;
  readonly label: string;
  readonly anchor: ReaderAnchor;
  readonly children?: readonly TocItem[] | undefined;
}

export type ReaderTheme = "light" | "dark" | "sepia" | "system";
export type ReaderLayoutMode = "paginated" | "scroll";

export interface ReaderPresentationSettings {
  readonly layout?: ReaderLayoutMode | undefined;
  readonly theme?: ReaderTheme | undefined;
  readonly fontFamily?: string | undefined;
  readonly fontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly margins?: number | undefined;
}

export interface ReaderCapabilities {
  readonly reflowable: boolean;
  readonly pagination: boolean;
  readonly fontAdjustment: boolean;
  readonly themeAdjustment: boolean;
  readonly textSelection: boolean;
  readonly zoom?: boolean | undefined;
  readonly toc?: boolean | undefined;
}

export type ReaderEvent =
  | { readonly type: "ready"; readonly capabilities: ReaderCapabilities }
  | { readonly type: "locationchange"; readonly locator: ReaderLocator }
  | { readonly type: "selectionchange"; readonly selection: ReaderSelection | null }
  | { readonly type: "capabilitieschange"; readonly capabilities: ReaderCapabilities }
  | { readonly type: "error"; readonly error: Error };

/** Minimal core lifecycle contract shared by all reader engines. */
export interface ReaderEngine {
  readonly format: BookFormat;
  readonly capabilities: ReaderCapabilities;
  open(source: ReadableBinarySource): Promise<void>;
  close(): Promise<void>;
  goTo(anchor: ReaderAnchor): Promise<void>;
  getCurrentLocation(): Promise<ReaderLocator | null>;
  getProgress(): Promise<number | null>;
  applyPresentation(settings: ReaderPresentationSettings): Promise<void>;
  subscribe(listener: (event: ReaderEvent) => void): () => void;
}

export interface SelectableReaderEngine extends ReaderEngine {
  getSelection(): Promise<ReaderSelection | null>;
}

export interface NavigableReaderEngine extends ReaderEngine {
  getToc(): Promise<readonly TocItem[]>;
}

export type PdfZoomMode =
  { readonly mode: "fit-width" | "fit-page" } | { readonly mode: "custom"; readonly scale: number };

export interface ZoomableReaderEngine extends ReaderEngine {
  setZoom(zoom: PdfZoomMode): Promise<void>;
}

export interface ReaderDecoration {
  readonly id: string;
  readonly anchor: ReaderAnchor;
  readonly kind: "highlight" | "note" | "search";
  readonly color?: string | undefined;
}

export interface DecoratableReaderEngine extends ReaderEngine {
  applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void>;
}
