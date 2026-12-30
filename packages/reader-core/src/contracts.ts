/**
 * @lector/reader-core — Engine contracts, capabilities, and format-native anchors.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import type { BookFormat } from "@lector/domain";
import type { BookMetricsIndex, PositionMetrics } from "./reading-metrics.js";

/** Quote-based fallback anchor for engine-swap resilience (Phase 3+). */
export interface TextQuoteAnchor {
  readonly exact: string;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

/**
 * Normalized PDF page-space rectangle `[x1, y1, x2, y2]` relative to the
 * page's unrotated cropBox bottom-left origin in `[0, 1] x [0, 1]`.
 *
 * Matches `packages/reader-pdf/src/coordinates.ts` (`NormalizedRect`).
 * Use `pdfRectTupleToBox` / `pdfRectBoxToTuple` when converting to or from
 * `{ x, y, width, height }` wire boxes.
 */
export type NormalizedPdfRect = readonly [x1: number, y1: number, x2: number, y2: number];

/** Box representation of a normalized PDF rectangle (`[0, 1]` bounds). */
export interface PdfAnchorRectBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface EpubAnchorPayload {
  readonly kind: "epub";
  readonly cfi?: string | undefined;
  readonly href?: string | undefined;
  readonly progression?: number | undefined;
  readonly cssSelector?: string | undefined;
  readonly textQuote?: TextQuoteAnchor | undefined;
  readonly contentFingerprint?: string | undefined;
}

export interface PdfAnchorPayload {
  readonly kind: "pdf";
  readonly page: number;
  /** Corner-coordinate normalized rects `[x1, y1, x2, y2]` in unrotated cropBox `[0, 1]` space. */
  readonly rects?: ReadonlyArray<NormalizedPdfRect> | undefined;
  readonly textQuote?: TextQuoteAnchor | undefined;
  readonly contentFingerprint?: string | undefined;
}

export interface TxtAnchorPayload {
  readonly kind: "txt";
  readonly startOffset: number;
  readonly endOffset: number;
  readonly textQuote?: TextQuoteAnchor | undefined;
  readonly contentFingerprint?: string | undefined;
}

export interface HtmlAnchorPayload {
  readonly kind: "html";
  readonly startOffset: number;
  readonly endOffset: number;
  readonly cssSelector?: string | undefined;
  readonly textQuote?: TextQuoteAnchor | undefined;
  readonly contentFingerprint?: string | undefined;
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

export interface SelectionViewportRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export interface ReaderSelection {
  readonly locator: ReaderLocator;
  readonly text: string;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly rect?: SelectionViewportRect | undefined;
}

export interface TocItem {
  readonly id: string;
  readonly label: string;
  readonly anchor: ReaderAnchor;
  readonly children?: readonly TocItem[] | undefined;
}

export type ReaderTheme =
  | "warm-paper"
  | "crisp-daylight"
  | "sepia-paper"
  | "soft-sage"
  | "matte-charcoal"
  | "night-amber"
  | "light"
  | "dark"
  | "sepia"
  | "system";
export type ReaderLayoutMode = "paginated" | "scroll";
export type ReaderColumnCount = 1 | 2;

export interface ReaderPresentationSettings {
  readonly layout?: ReaderLayoutMode | undefined;
  readonly columnCount?: ReaderColumnCount | undefined;
  readonly theme?: ReaderTheme | undefined;
  readonly fontFamily?: string | undefined;
  readonly fontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly margins?: number | undefined;
  readonly measureCh?: number | undefined;
  readonly letterSpacing?: number | undefined;
  readonly textAlign?: "left" | "justify" | undefined;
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

export interface ReaderDecorationClick {
  readonly decorationId: string;
  readonly rect?: SelectionViewportRect | undefined;
}

export type ReaderReferenceKind = "footnote" | "endnote" | "citation" | "backlink" | "reference";

export interface ReaderReferencePreview {
  readonly id: string;
  readonly label: string;
  readonly snippet: string;
  readonly targetHref?: string | undefined;
  readonly targetAnchor?: ReaderAnchor | undefined;
  readonly kind?: ReaderReferenceKind | undefined;
  readonly rect?: SelectionViewportRect | undefined;
}

export type ReaderEvent =
  | { readonly type: "ready"; readonly capabilities: ReaderCapabilities }
  | { readonly type: "locationchange"; readonly locator: ReaderLocator }
  | { readonly type: "selectionchange"; readonly selection: ReaderSelection | null }
  | {
      readonly type: "decorationclick";
      readonly decorationId: string;
      readonly rect?: SelectionViewportRect | undefined;
    }
  | {
      readonly type: "referenceclick";
      readonly reference: ReaderReferencePreview;
    }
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

export type DecorationAnchorState = "resolved" | "reanchored" | "unresolved";

export interface ReaderDecoration {
  readonly id: string;
  readonly anchor: ReaderAnchor;
  readonly kind: "highlight" | "note" | "search";
  readonly color?: string | undefined;
  readonly anchorState?: DecorationAnchorState | undefined;
}

export interface DecoratableReaderEngine extends ReaderEngine {
  applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void>;
}

/** Optional capability for engines that expose reflow-invariant location & word metrics. */
export interface MetricsCapableReaderEngine extends ReaderEngine {
  getMetricsIndex(): BookMetricsIndex | null;
  getPositionMetrics?(locator: ReaderLocator): PositionMetrics | null;
}

/** Platform-safe handle to the currently rendered readable prose for TTS. */
export type ReadableReaderContent =
  | {
      readonly kind: "dom";
      readonly doc: unknown;
      readonly root: unknown;
      /** Exact visible DOM Range reported by paginated engines (e.g. foliate-js `relocate` detail.range). */
      readonly visibleStartRange?: unknown;
      /** True when rendered in a horizontally paginated iframe where `scrollIntoView()` breaks pagination. */
      readonly isPaginated?: boolean | undefined;
    }
  | {
      readonly kind: "text";
      readonly text: string;
    };

/** Optional capability exposing current page/chapter readable text for TTS. */
export interface ReadableContentReaderEngine extends ReaderEngine {
  getReadableContent(): Promise<ReadableReaderContent | null>;
  revealReadableRange?(range: unknown): Promise<void>;
}
