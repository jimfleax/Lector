/**
 * @lector/reader-text — Incremental TXT reader engine.
 *
 * Implements ReaderEngine + SelectableReaderEngine with UTF-8/BOM (+ UTF-16LE/BE)
 * decoding, line-ending normalization, chunked windowing for large files, and
 * char-offset + TextQuoteAnchor round-tripping.
 *
 * Zero node:* imports.
 */
import {
  type ReadableBinarySource,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderEvent,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderSelection,
  type SelectableReaderEngine,
  resolveReaderTheme,
  sanitizeFontFamily,
} from "@lector/reader-core";
import {
  buildTextQuoteAnchor,
  clampOffset,
  decodeTextBytes,
  findTextQuoteOffset,
} from "./encoding.js";

export const DEFAULT_TXT_CHUNK_SIZE = 16_384;
export const DEFAULT_TXT_WINDOW_SIZE = 32_768;

export const TXT_CAPABILITIES: ReaderCapabilities = {
  reflowable: true,
  pagination: false,
  fontAdjustment: true,
  themeAdjustment: true,
  textSelection: true,
  zoom: false,
  toc: false,
};

export interface TxtChunk {
  readonly index: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly text: string;
}

export interface TxtWindow {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly text: string;
  readonly totalLength: number;
}

export interface TxtContainerLike {
  textContent: string | null;
  style?: Record<string, string>;
  setAttribute?(name: string, value: string): void;
}

export interface TxtReaderEngineOptions {
  readonly container?: TxtContainerLike;
  readonly chunkSize?: number;
  readonly windowSize?: number;
}

export function splitIntoChunks(
  text: string,
  chunkSize: number = DEFAULT_TXT_CHUNK_SIZE,
): readonly TxtChunk[] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  if (text.length === 0) {
    return [];
  }
  const chunks: TxtChunk[] = [];
  let index = 0;
  for (let start = 0; start < text.length; start += safeSize) {
    const end = Math.min(text.length, start + safeSize);
    chunks.push({
      index,
      startOffset: start,
      endOffset: end,
      text: text.slice(start, end),
    });
    index += 1;
  }
  return chunks;
}

export function sliceTxtWindow(
  text: string,
  startOffset: number,
  windowSize: number = DEFAULT_TXT_WINDOW_SIZE,
): TxtWindow {
  const safeSize = Math.max(1, Math.floor(windowSize));
  const start = clampOffset(startOffset, text.length);
  const end = Math.min(text.length, start + safeSize);
  return {
    startOffset: start,
    endOffset: end,
    text: text.slice(start, end),
    totalLength: text.length,
  };
}

function themeColors(theme: ReaderPresentationSettings["theme"]): { bg: string; fg: string } {
  const palette = resolveReaderTheme(theme);
  return { bg: palette.canvas, fg: palette.ink };
}

export class TxtReaderEngine implements SelectableReaderEngine {
  readonly format = "txt" as const;
  readonly capabilities: ReaderCapabilities = TXT_CAPABILITIES;

  private readonly container: TxtContainerLike | undefined;
  private readonly chunkSize: number;
  private readonly windowSize: number;
  private readonly listeners = new Set<(event: ReaderEvent) => void>();

  private text: string | null = null;
  private chunks: readonly TxtChunk[] = [];
  private currentStart = 0;
  private currentEnd = 0;
  private currentSelection: ReaderSelection | null = null;
  private presentation: ReaderPresentationSettings = {};

  constructor(options?: TxtReaderEngineOptions) {
    this.container = options?.container;
    this.chunkSize = options?.chunkSize ?? DEFAULT_TXT_CHUNK_SIZE;
    this.windowSize = options?.windowSize ?? DEFAULT_TXT_WINDOW_SIZE;
  }

  async open(source: ReadableBinarySource): Promise<void> {
    try {
      const bytes = await source.readAll();
      const decoded = decodeTextBytes(bytes);
      this.text = decoded.text;
      this.chunks = splitIntoChunks(decoded.text, this.chunkSize);
      this.currentStart = 0;
      this.currentEnd = Math.min(decoded.text.length, 1);
      this.currentSelection = null;

      this.renderWindow(0);
      this.emit({ type: "ready", capabilities: this.capabilities });
      const locator = this.buildLocator(this.currentStart, this.currentEnd);
      if (locator) {
        this.emit({ type: "locationchange", locator });
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit({ type: "error", error });
      throw error;
    }
  }

  async close(): Promise<void> {
    this.text = null;
    this.chunks = [];
    this.currentStart = 0;
    this.currentEnd = 0;
    this.currentSelection = null;
    if (this.container) {
      this.container.textContent = "";
    }
  }

  async goTo(anchor: ReaderAnchor): Promise<void> {
    if (this.text === null) {
      throw new Error("TxtReaderEngine is not open");
    }
    if (anchor.payload.kind !== "txt") {
      throw new Error(`Unsupported anchor kind for TXT engine: ${anchor.payload.kind}`);
    }

    const { startOffset, endOffset, textQuote } = anchor.payload;
    let resolvedStart = startOffset;
    let resolvedEnd = endOffset;

    const outOfRange = startOffset < 0 || startOffset > this.text.length;
    if (textQuote && outOfRange) {
      const found = findTextQuoteOffset(this.text, textQuote);
      if (found) {
        resolvedStart = found.startOffset;
        resolvedEnd = found.endOffset;
      }
    }

    this.currentStart = clampOffset(resolvedStart, this.text.length);
    this.currentEnd = Math.max(this.currentStart, clampOffset(resolvedEnd, this.text.length));

    this.renderWindow(this.currentStart);
    const locator = this.buildLocator(this.currentStart, this.currentEnd);
    if (locator) {
      this.emit({ type: "locationchange", locator });
    }
  }

  async getCurrentLocation(): Promise<ReaderLocator | null> {
    return this.buildLocator(this.currentStart, this.currentEnd);
  }

  async getProgress(): Promise<number | null> {
    if (this.text === null) {
      return null;
    }
    if (this.text.length === 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, this.currentStart / this.text.length));
  }

  async getSelection(): Promise<ReaderSelection | null> {
    return this.currentSelection;
  }

  setSelection(startOffset: number, endOffset: number): ReaderSelection | null {
    if (this.text === null) {
      this.currentSelection = null;
      return null;
    }
    const start = clampOffset(startOffset, this.text.length);
    const end = Math.max(start, clampOffset(endOffset, this.text.length));
    if (start === end) {
      this.currentSelection = null;
      this.emit({ type: "selectionchange", selection: null });
      return null;
    }
    const quote = buildTextQuoteAnchor(this.text, start, end);
    const locator = this.buildLocator(start, end);
    if (!locator) {
      return null;
    }
    const selection: ReaderSelection = {
      locator,
      text: quote.exact,
      ...(quote.prefix !== undefined ? { prefix: quote.prefix } : {}),
      ...(quote.suffix !== undefined ? { suffix: quote.suffix } : {}),
    };
    this.currentSelection = selection;
    this.emit({ type: "selectionchange", selection });
    return selection;
  }

  async applyPresentation(settings: ReaderPresentationSettings): Promise<void> {
    this.presentation = { ...this.presentation, ...settings };
    if (!this.container?.style) {
      return;
    }
    const colors = themeColors(this.presentation.theme);
    this.container.style.backgroundColor = colors.bg;
    this.container.style.color = colors.fg;
    const safeFont = sanitizeFontFamily(this.presentation.fontFamily);
    if (safeFont !== undefined) {
      this.container.style.fontFamily = `"${safeFont}"`;
    }
    if (this.presentation.fontSize !== undefined) {
      this.container.style.fontSize = `${this.presentation.fontSize}px`;
    }
    if (this.presentation.lineHeight !== undefined) {
      this.container.style.lineHeight = String(this.presentation.lineHeight);
    }
    if (this.presentation.margins !== undefined) {
      if (this.presentation.columnCount === 2) {
        const inlinePad = Math.round(this.presentation.margins * 0.75);
        this.container.style.padding = `${this.presentation.margins}px ${inlinePad}px`;
      } else {
        this.container.style.padding = `${this.presentation.margins}px`;
      }
    }
    if (this.presentation.measureCh !== undefined) {
      const widthCh =
        this.presentation.columnCount === 2
          ? this.presentation.measureCh * 2
          : this.presentation.measureCh;
      this.container.style.maxWidth = `${widthCh}ch`;
      this.container.style.marginInline = "auto";
    }
    if (this.presentation.columnCount === 2) {
      const margins = this.presentation.margins ?? 24;
      const gapPx = Math.max(24, Math.min(72, 24 + Math.round(margins * 0.4)));
      this.container.style.columnCount = "2";
      this.container.style.columnGap = `${gapPx}px`;
    } else {
      this.container.style.columnCount = "";
      this.container.style.columnGap = "";
    }
    if (this.presentation.letterSpacing !== undefined) {
      this.container.style.letterSpacing = `${this.presentation.letterSpacing}em`;
    }
    if (this.presentation.textAlign === "left" || this.presentation.textAlign === "justify") {
      this.container.style.textAlign = this.presentation.textAlign;
    }
  }

  getChunkWindow(startOffset: number, windowSize?: number): TxtWindow {
    if (this.text === null) {
      return { startOffset: 0, endOffset: 0, text: "", totalLength: 0 };
    }
    return sliceTxtWindow(this.text, startOffset, windowSize ?? this.windowSize);
  }

  getChunkCount(): number {
    return this.chunks.length;
  }

  getFullTextLength(): number {
    return this.text?.length ?? 0;
  }

  subscribe(listener: (event: ReaderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private renderWindow(startOffset: number): void {
    if (!this.container || this.text === null) {
      return;
    }
    const win = sliceTxtWindow(this.text, startOffset, this.windowSize);
    this.container.textContent = win.text;
    this.container.setAttribute?.("data-window-start", String(win.startOffset));
    this.container.setAttribute?.("data-window-end", String(win.endOffset));
  }

  private buildLocator(startOffset: number, endOffset: number): ReaderLocator | null {
    if (this.text === null) {
      return null;
    }
    const safeStart = clampOffset(startOffset, this.text.length);
    const safeEnd = Math.max(safeStart, clampOffset(endOffset, this.text.length));
    const quote =
      safeEnd > safeStart ? buildTextQuoteAnchor(this.text, safeStart, safeEnd) : undefined;
    const progression =
      this.text.length === 0 ? 0 : Math.max(0, Math.min(1, safeStart / this.text.length));

    return {
      format: "txt",
      engine: "reader-text-txt",
      native: {
        kind: "txt",
        startOffset: safeStart,
        endOffset: safeEnd,
        ...(quote ? { textQuote: quote } : {}),
      },
      ...(quote ? { quote } : {}),
      progression,
    };
  }

  private emit(event: ReaderEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
