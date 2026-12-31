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
  type BookMetricsIndex,
  type DecoratableReaderEngine,
  type MetricsCapableReaderEngine,
  type PositionMetrics,
  type ReadableBinarySource,
  type ReadableContentReaderEngine,
  type ReadableReaderContent,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderDecoration,
  type ReaderEvent,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderSelection,
  type SelectableReaderEngine,
  type SelectionViewportRect,
  DEFAULT_SELECTION_CONTEXT_CHARS,
  applyHighlightMarksToRoot,
  buildBookMetricsIndex,
  calculateLocationFromByteOffset,
  computeUtf8ByteLength,
  computeUtf8ByteOffset,
  countWords,
  extractSurroundingContext,
  getEffectiveColumnCount,
  normalizeViewportRect,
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
  scrollTop?: number;
  readonly scrollHeight?: number;
  readonly clientHeight?: number;
  readonly childNodes?: ArrayLike<unknown>;
  setAttribute?(name: string, value: string): void;
  getAttribute?(name: string): string | null;
  addEventListener?(type: string, listener: (event?: unknown) => void): void;
  removeEventListener?(type: string, listener: (event?: unknown) => void): void;
  contains?(node: unknown): boolean;
  ownerDocument?: {
    getSelection?(): {
      readonly isCollapsed?: boolean | undefined;
      readonly rangeCount?: number | undefined;
      readonly anchorNode?: unknown;
      getRangeAt?(index: number): {
        readonly startContainer?: unknown;
        readonly startOffset?: number | undefined;
        readonly endContainer?: unknown;
        readonly endOffset?: number | undefined;
        getBoundingClientRect?(): {
          readonly top: number;
          readonly left: number;
          readonly width: number;
          readonly height: number;
        };
      };
      toString(): string;
    } | null;
  };
}

interface DomNodeLike {
  readonly nodeType?: number;
  readonly textContent?: string | null;
  readonly childNodes?: ArrayLike<unknown>;
}

function isLowSurrogate(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) {
    return false;
  }
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
}

function resolveDomPointOffset(
  root: unknown,
  targetNode: unknown,
  targetOffset: number,
): number | null {
  let cursor = 0;

  const visit = (node: unknown): number | null => {
    if (!node || typeof node !== "object") {
      return null;
    }
    const n = node as DomNodeLike;
    if (n === targetNode) {
      if (n.nodeType === 3) {
        const len = n.textContent?.length ?? 0;
        return cursor + Math.max(0, Math.min(len, targetOffset));
      }
      const children = n.childNodes;
      if (children) {
        const limit = Math.max(0, Math.min(children.length, targetOffset));
        for (let i = 0; i < limit; i += 1) {
          cursor += ((children[i] as DomNodeLike | undefined)?.textContent ?? "").length;
        }
      }
      return cursor;
    }
    if (n.nodeType === 3) {
      cursor += n.textContent?.length ?? 0;
      return null;
    }
    const children = n.childNodes;
    if (!children) {
      return null;
    }
    for (let i = 0; i < children.length; i += 1) {
      const found = visit(children[i]);
      if (found !== null) {
        return found;
      }
    }
    return null;
  };

  return visit(root);
}

function computeRangeOffsetsInRoot(
  root: unknown,
  range: {
    readonly startContainer?: unknown;
    readonly startOffset?: number | undefined;
    readonly endContainer?: unknown;
    readonly endOffset?: number | undefined;
  },
): { readonly start: number; readonly end: number } | null {
  if (!range.startContainer || !range.endContainer) {
    return null;
  }
  const start = resolveDomPointOffset(root, range.startContainer, range.startOffset ?? 0);
  const end = resolveDomPointOffset(root, range.endContainer, range.endOffset ?? 0);
  if (start === null || end === null) {
    return null;
  }
  return start <= end ? { start, end } : { start: end, end: start };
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
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + safeSize);
    if (end < text.length && isLowSurrogate(text, end)) {
      end = end - 1 > start ? end - 1 : end + 1;
    }
    chunks.push({
      index,
      startOffset: start,
      endOffset: end,
      text: text.slice(start, end),
    });
    start = end;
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
  let start = clampOffset(startOffset, text.length);
  if (start > 0 && isLowSurrogate(text, start)) {
    start -= 1;
  }
  let end = Math.min(text.length, start + safeSize);
  if (end < text.length && isLowSurrogate(text, end)) {
    end = end - 1 > start ? end - 1 : end + 1;
  }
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

export class TxtReaderEngine
  implements
    SelectableReaderEngine,
    DecoratableReaderEngine,
    MetricsCapableReaderEngine,
    ReadableContentReaderEngine
{
  readonly format = "txt" as const;
  readonly capabilities: ReaderCapabilities = TXT_CAPABILITIES;

  private readonly container: TxtContainerLike | undefined;
  private readonly chunkSize: number;
  private readonly windowSize: number;
  private readonly listeners = new Set<(event: ReaderEvent) => void>();

  private text: string | null = null;
  private metricsIndex: BookMetricsIndex | null = null;
  private chunkCount = 0;
  private currentStart = 0;
  private currentEnd = 0;
  private currentSelection: ReaderSelection | null = null;
  private decorations: readonly ReaderDecoration[] = [];
  private presentation: ReaderPresentationSettings = {};
  private lastWindowStart = 0;
  private selectionListenerCleanup: (() => void) | null = null;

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
      this.metricsIndex = buildBookMetricsIndex([
        {
          id: "txt-body",
          byteLength: computeUtf8ByteLength(decoded.text),
          wordCount: countWords(decoded.text),
        },
      ]);
      const safeChunkSize = Math.max(1, Math.floor(this.chunkSize));
      this.chunkCount =
        decoded.text.length === 0 ? 0 : Math.ceil(decoded.text.length / safeChunkSize);
      this.currentStart = 0;
      this.currentEnd = Math.min(decoded.text.length, 1);
      this.currentSelection = null;

      this.renderWindow(0);
      this.attachContainerSelectionListeners();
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
    this.selectionListenerCleanup?.();
    this.selectionListenerCleanup = null;
    this.text = null;
    this.metricsIndex = null;
    this.chunkCount = 0;
    this.currentStart = 0;
    this.currentEnd = 0;
    this.currentSelection = null;
    this.decorations = [];
    this.lastWindowStart = 0;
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
    const quoteMismatch =
      textQuote !== undefined &&
      textQuote.exact.length > 0 &&
      this.text.slice(startOffset, startOffset + textQuote.exact.length) !== textQuote.exact;
    if (textQuote && (outOfRange || quoteMismatch)) {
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

  setSelection(
    startOffset: number,
    endOffset: number,
    rect?: SelectionViewportRect,
  ): ReaderSelection | null {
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
    const context = extractSurroundingContext(
      this.text,
      start,
      end,
      DEFAULT_SELECTION_CONTEXT_CHARS,
    );
    const locator = this.buildLocator(start, end);
    if (!locator) {
      return null;
    }
    const prefix = context.prefix ?? quote.prefix;
    const suffix = context.suffix ?? quote.suffix;
    const selection: ReaderSelection = {
      locator,
      text: quote.exact,
      ...(prefix !== undefined ? { prefix } : {}),
      ...(suffix !== undefined ? { suffix } : {}),
      ...(rect !== undefined ? { rect } : {}),
    };
    this.currentSelection = selection;
    this.emit({ type: "selectionchange", selection });
    return selection;
  }

  private attachContainerSelectionListeners(): void {
    this.selectionListenerCleanup?.();
    this.selectionListenerCleanup = null;
    const container = this.container;
    if (!container?.addEventListener) {
      return;
    }
    const readSelection = () => {
      if (this.text === null) {
        return;
      }
      const doc = container.ownerDocument;
      const sel = doc?.getSelection?.();
      if (!sel || sel.isCollapsed || (sel.rangeCount ?? 0) === 0) {
        if (this.currentSelection !== null) {
          this.currentSelection = null;
          this.emit({ type: "selectionchange", selection: null });
        }
        return;
      }
      const range = sel.getRangeAt?.(0);
      if (
        range?.startContainer &&
        typeof container.contains === "function" &&
        !container.contains(range.startContainer)
      ) {
        return;
      }
      const rawText = sel.toString().trim();
      if (rawText === "") {
        return;
      }
      const windowStart = Number(container.getAttribute?.("data-window-start") ?? "0") || 0;
      const walked = range ? computeRangeOffsetsInRoot(container, range) : null;
      let start: number;
      let end: number;
      if (walked && walked.end > walked.start) {
        start = windowStart + walked.start;
        end = windowStart + walked.end;
      } else {
        const localText = container.textContent ?? "";
        const rawIdx = localText.indexOf(rawText);
        start =
          rawIdx >= 0 ? windowStart + rawIdx : windowStart + Math.max(0, range?.startOffset ?? 0);
        end = start + rawText.length;
      }
      const rect = range?.getBoundingClientRect
        ? normalizeViewportRect(range.getBoundingClientRect())
        : undefined;
      this.setSelection(start, end, rect);
    };
    const handleClick = (event?: unknown) => {
      const sel = container.ownerDocument?.getSelection?.();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }
      const target = (
        event as {
          target?: {
            closest?: (selector: string) => {
              getAttribute(name: string): string | null;
              getBoundingClientRect?(): {
                readonly top: number;
                readonly left: number;
                readonly width: number;
                readonly height: number;
              };
            } | null;
          } | null;
        }
      )?.target;
      const mark = target?.closest?.("mark[data-lector-highlight-id]");
      if (!mark) {
        return;
      }
      const decorationId = mark.getAttribute("data-lector-highlight-id");
      if (!decorationId) {
        return;
      }
      const rect = mark.getBoundingClientRect
        ? normalizeViewportRect(mark.getBoundingClientRect())
        : undefined;
      this.emit({
        type: "decorationclick",
        decorationId,
        ...(rect !== undefined ? { rect } : {}),
      });
    };
    const events = ["mouseup", "touchend", "keyup"] as const;
    for (const evt of events) {
      container.addEventListener(evt, readSelection);
    }
    container.addEventListener("click", handleClick);
    this.selectionListenerCleanup = () => {
      for (const evt of events) {
        container.removeEventListener?.(evt, readSelection);
      }
      container.removeEventListener?.("click", handleClick);
    };
  }

  async applyPresentation(settings: ReaderPresentationSettings): Promise<void> {
    this.presentation = { ...this.presentation, ...settings };
    if (!this.container?.style) {
      return;
    }
    const colors = themeColors(this.presentation.theme);
    this.container.style.whiteSpace = "pre-wrap";
    this.container.style.overflowWrap = "break-word";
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
    const effectiveCols =
      this.presentation.layout === "scroll"
        ? 1
        : getEffectiveColumnCount(
            this.presentation.layout,
            this.presentation.columnCount === 2 ? 2 : 1,
          );
    if (this.presentation.margins !== undefined) {
      if (effectiveCols === 2) {
        const inlinePad = Math.round(this.presentation.margins * 0.75);
        this.container.style.padding = `${this.presentation.margins}px ${inlinePad}px`;
      } else {
        this.container.style.padding = `${this.presentation.margins}px`;
      }
    }
    if (this.presentation.measureCh !== undefined) {
      const widthCh =
        effectiveCols === 2 ? this.presentation.measureCh * 2 : this.presentation.measureCh;
      this.container.style.maxWidth = `${widthCh}ch`;
      this.container.style.marginInline = "auto";
    }
    if (effectiveCols === 2) {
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
    this.syncDecorations();
  }

  async applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void> {
    this.decorations = [...decorations];
    this.syncDecorations();
  }

  async getReadableContent(): Promise<ReadableReaderContent | null> {
    if (this.text === null) {
      return null;
    }
    const doc = (this.container as { ownerDocument?: unknown } | null)?.ownerDocument;
    if (this.container && doc && (this.container.textContent ?? "").trim() !== "") {
      return { kind: "dom", doc, root: this.container };
    }
    const text = this.text.slice(this.lastWindowStart).trim();
    if (text === "") {
      return null;
    }
    return { kind: "text", text };
  }

  private syncDecorations(): void {
    if (!this.container || this.text === null) {
      return;
    }
    const palette = resolveReaderTheme(this.presentation.theme);
    applyHighlightMarksToRoot(
      this.container as unknown as Parameters<typeof applyHighlightMarksToRoot>[0],
      this.decorations,
      palette.isDark,
      { offsetWindowStart: this.lastWindowStart },
    );
  }

  getChunkWindow(startOffset: number, windowSize?: number): TxtWindow {
    if (this.text === null) {
      return { startOffset: 0, endOffset: 0, text: "", totalLength: 0 };
    }
    return sliceTxtWindow(this.text, startOffset, windowSize ?? this.windowSize);
  }

  getChunkCount(): number {
    return this.chunkCount;
  }

  getFullTextLength(): number {
    return this.text?.length ?? 0;
  }

  getMetricsIndex(): BookMetricsIndex | null {
    return this.metricsIndex;
  }

  getPositionMetrics(locator: ReaderLocator): PositionMetrics | null {
    if (!this.metricsIndex || this.text === null || locator.native.kind !== "txt") {
      return null;
    }
    const startOffset = clampOffset(locator.native.startOffset, this.text.length);
    const byteOffset = computeUtf8ByteOffset(this.text, startOffset);
    const wordOffset =
      this.text.length <= 500_000
        ? countWords(this.text.slice(0, startOffset))
        : Math.round(
            this.metricsIndex.totalWords *
              (this.text.length > 0 ? startOffset / this.text.length : 0),
          );
    const totalBytes = this.metricsIndex.totalBytes;
    const totalLocations = this.metricsIndex.totalLocations;
    const location = Math.min(totalLocations, calculateLocationFromByteOffset(byteOffset));
    const clampedWords = Math.min(this.metricsIndex.totalWords, wordOffset);
    const remaining = Math.max(0, this.metricsIndex.totalWords - clampedWords);

    return {
      sectionIndex: 0,
      byteOffset,
      totalBytes,
      byteProgression: totalBytes > 0 ? Math.max(0, Math.min(1, byteOffset / totalBytes)) : 0,
      location,
      totalLocations,
      wordOffset: clampedWords,
      bookWordsTotal: this.metricsIndex.totalWords,
      bookWordsRemaining: remaining,
      chapterIndex: 0,
      chapterWordsTotal: this.metricsIndex.totalWords,
      chapterWordsRemaining: remaining,
      hasWordCounts: this.metricsIndex.hasWordCounts,
    };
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
    const prevWindowStart = this.lastWindowStart;
    const prevScrollTop =
      typeof this.container.scrollTop === "number" ? this.container.scrollTop : 0;
    const win = sliceTxtWindow(this.text, startOffset, this.windowSize);
    this.lastWindowStart = win.startOffset;
    if (this.container.style) {
      this.container.style.whiteSpace = "pre-wrap";
      this.container.style.overflowWrap = "break-word";
    }
    this.container.textContent = win.text;
    this.container.setAttribute?.("data-window-start", String(win.startOffset));
    this.container.setAttribute?.("data-window-end", String(win.endOffset));
    this.syncDecorations();
    if (typeof this.container.scrollTop === "number") {
      this.container.scrollTop = win.startOffset === prevWindowStart ? prevScrollTop : 0;
    }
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
