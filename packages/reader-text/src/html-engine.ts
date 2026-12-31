/**
 * @lector/reader-text — Sandboxed HTML reader engine (ADR 0010).
 *
 * Strictly sanitizes HTML via DOMPurify (or deterministic fallback when headless),
 * renders exclusively inside an empty-sandbox `<iframe sandbox="" srcdoc=...>`
 * with a restrictive CSP meta tag, and gates all link clicks through an allowlist.
 *
 * Zero node:* imports.
 */
import {
  type BookMetricsIndex,
  type MetricsCapableReaderEngine,
  type PositionMetrics,
  type ReadableBinarySource,
  type ReadableContentReaderEngine,
  type ReadableReaderContent,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderEvent,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderReferenceKind,
  type ReaderReferencePreview,
  type ReaderSelection,
  type SelectableReaderEngine,
  type SelectionViewportRect,
  DEFAULT_SELECTION_CONTEXT_CHARS,
  buildBookMetricsIndex,
  calculateLocationFromByteOffset,
  computeUtf8ByteLength,
  computeUtf8ByteOffset,
  countWords,
  extractSurroundingContext,
  getEffectiveColumnCount,
  resolveReaderTheme,
  sanitizeFontFamily,
} from "@lector/reader-core";
import {
  buildTextQuoteAnchor,
  clampOffset,
  decodeTextBytes,
  findTextQuoteOffset,
} from "./encoding.js";
import {
  type SandboxedIframeConfig,
  buildSandboxedIframeConfig,
  extractPlainText,
  isSafeLinkUrl,
  sanitizeHtml,
} from "./sanitize.js";

export const HTML_CAPABILITIES: ReaderCapabilities = {
  reflowable: true,
  pagination: false,
  fontAdjustment: true,
  themeAdjustment: true,
  textSelection: true,
  zoom: false,
  toc: false,
};

export interface HtmlScrollableLike {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface HtmlIframeElementLike {
  setAttribute(name: string, value: string): void;
  addEventListener?(type: string, listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: string, listener: () => void): void;
  contentDocument?: {
    querySelector?(selector: string): { textContent: string | null } | null;
    scrollingElement?: HtmlScrollableLike | null;
    documentElement?: HtmlScrollableLike | null;
    body?: HtmlScrollableLike | null;
  } | null;
  contentWindow?: {
    scrollTo?(options: { top: number; behavior?: string }): void;
  } | null;
}

export interface HtmlContainerLike {
  innerHTML: string;
  appendChild?(child: HtmlIframeElementLike): void;
  ownerDocument?: {
    createElement(tagName: string): HtmlIframeElementLike;
  };
}

export interface HtmlReferenceLinkHint {
  readonly epubType?: string | null | undefined;
  readonly role?: string | null | undefined;
  readonly rel?: string | null | undefined;
  readonly className?: string | null | undefined;
  readonly text?: string | null | undefined;
  readonly isSuperscript?: boolean | undefined;
}

const HTML_MAX_SNIPPET_LENGTH = 480;
const HTML_NOTE_CLASS_RE =
  /\b(?:footnote|endnote|noteref|footnoteref|endnoteref|bibref|biblioref|cite|citation)\b/i;
const HTML_BACKLINK_RE = /\b(?:backlink|footnote-back|reversefootnote|doc-backlink)\b/i;
const HTML_ENDNOTE_RE = /\bendnote|edn|rearnotes?\b/i;
const HTML_CITATION_RE = /\bbib(?:lio(?:ref|entry)?)?|cit(?:e|ation|eref)\b/i;
const HTML_FRAG_REF_PREFIXES = [
  "footnote",
  "endnote",
  "note",
  "cite",
  "ref",
  "bib",
  "ftn",
  "edn",
  "fn",
  "en",
  "nt",
] as const;

function matchesHtmlFragmentRef(fragment: string): boolean {
  let idx = -1;
  for (const prefix of HTML_FRAG_REF_PREFIXES) {
    if (fragment.length <= prefix.length) {
      continue;
    }
    let matched = true;
    for (let i = 0; i < prefix.length; i += 1) {
      const code = fragment.charCodeAt(i);
      const lower = code >= 65 && code <= 90 ? code + 32 : code;
      if (lower !== prefix.charCodeAt(i)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      idx = prefix.length;
      break;
    }
  }
  if (idx < 0) {
    return false;
  }
  const sep = fragment.charCodeAt(idx);
  if (sep === 45 || sep === 95 || sep === 46 || sep === 58) {
    // '-', '_', '.', ':'
    idx += 1;
  }
  if (idx >= fragment.length) {
    return false;
  }
  const firstDigit = fragment.charCodeAt(idx);
  if (firstDigit < 48 || firstDigit > 57) {
    return false;
  }
  for (let i = idx + 1; i < fragment.length; i += 1) {
    const code = fragment.charCodeAt(i);
    const isDigit = code >= 48 && code <= 57;
    const isLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const isTailSep = code === 95 || code === 45; // '_', '-'
    if (!isDigit && !isLetter && !isTailSep) {
      return false;
    }
  }
  return true;
}
const HTML_FRAG_PREFIX_RE = /^(?:_?ftn|_?edn|fnref|footnote-|endnote-|note-|bib-|cite-)/i;
const HTML_SHORT_SUP_RE = /^\[?(?:\d{1,4}|[a-z]{1,2}|[ivxlcdm]{1,5}|[*†‡§¶#]+)\]?$/i;

function escapeHtmlRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeHtmlSnippet(raw: string, maxLength = HTML_MAX_SNIPPET_LENGTH): string {
  const plain = extractPlainText(raw).replace(/\s+/g, " ").trim();
  if (plain.length <= maxLength) {
    return plain;
  }
  const sliced = plain.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

export function extractHtmlAnchorSnippet(
  sanitizedHtml: string,
  fragmentId: string,
  maxLength = HTML_MAX_SNIPPET_LENGTH,
): string {
  if (!sanitizedHtml || !fragmentId) {
    return "";
  }
  const escaped = escapeHtmlRegExp(fragmentId);
  const idRe = new RegExp(
    `<(aside|li|div|p|dd|section|span|blockquote)\\b[^>]*\\bid\\s*=\\s*["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/\\1>`,
    "i",
  );
  const match = idRe.exec(sanitizedHtml);
  if (match?.[2]) {
    return normalizeHtmlSnippet(match[2], maxLength);
  }
  const fallbackIdx = sanitizedHtml.search(new RegExp(`\\bid\\s*=\\s*["']${escaped}["']`, "i"));
  if (fallbackIdx >= 0) {
    const closeTag = sanitizedHtml.indexOf(">", fallbackIdx);
    if (closeTag >= 0) {
      return normalizeHtmlSnippet(
        sanitizedHtml.slice(closeTag + 1, closeTag + maxLength * 2),
        maxLength,
      );
    }
  }
  return "";
}

export function detectHtmlReferenceLink(
  rawUrl: string,
  hint?: HtmlReferenceLinkHint,
): {
  readonly isReference: boolean;
  readonly kind: ReaderReferenceKind;
  readonly fragment: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("#") || trimmed.length <= 1) {
    return { isReference: false, kind: "reference", fragment: "" };
  }
  const fragment = trimmed.slice(1);
  const epubType = (hint?.epubType ?? "").toLowerCase();
  const role = (hint?.role ?? "").toLowerCase();
  const rel = (hint?.rel ?? "").toLowerCase();
  const className = (hint?.className ?? "").toLowerCase();
  const text = (hint?.text ?? "").trim();

  if (
    role === "doc-backlink" ||
    epubType.includes("backlink") ||
    HTML_BACKLINK_RE.test(className)
  ) {
    return { isReference: true, kind: "backlink", fragment };
  }
  if (
    epubType.includes("biblioref") ||
    epubType.includes("biblioentry") ||
    role === "doc-biblioref" ||
    HTML_CITATION_RE.test(className) ||
    /^bib|^cite/i.test(fragment)
  ) {
    return { isReference: true, kind: "citation", fragment };
  }
  if (
    epubType.includes("endnote") ||
    HTML_ENDNOTE_RE.test(className) ||
    HTML_ENDNOTE_RE.test(rel) ||
    /^(?:endnote|_?edn|en[-_.]?\d)/i.test(fragment)
  ) {
    return { isReference: true, kind: "endnote", fragment };
  }
  if (
    epubType.includes("noteref") ||
    epubType.includes("footnote") ||
    role === "doc-noteref" ||
    rel.includes("footnote") ||
    HTML_NOTE_CLASS_RE.test(className)
  ) {
    return { isReference: true, kind: "footnote", fragment };
  }
  if (matchesHtmlFragmentRef(fragment) || HTML_FRAG_PREFIX_RE.test(fragment)) {
    return { isReference: true, kind: "footnote", fragment };
  }
  if (hint?.isSuperscript && text.length > 0 && text.length <= 8 && HTML_SHORT_SUP_RE.test(text)) {
    return { isReference: true, kind: "footnote", fragment };
  }
  return { isReference: false, kind: "reference", fragment };
}

export interface HtmlReaderEngineOptions {
  readonly container?: HtmlContainerLike;
  readonly domWindow?: unknown;
  readonly onLinkClick?: (safeUrl: string) => void;
}

function buildPresentationCss(settings: ReaderPresentationSettings): string {
  const palette = resolveReaderTheme(settings.theme);
  const effectiveCols =
    settings.layout === "scroll"
      ? 1
      : getEffectiveColumnCount(settings.layout, settings.columnCount === 2 ? 2 : 1);
  const rules: string[] = [`background-color: ${palette.canvas}`, `color: ${palette.ink}`];
  const safeFont = sanitizeFontFamily(settings.fontFamily);
  if (safeFont !== undefined) {
    rules.push(`font-family: "${safeFont}" !important`);
  }
  if (settings.fontSize !== undefined) {
    rules.push(`font-size: ${settings.fontSize}px`);
  }
  if (settings.lineHeight !== undefined) {
    rules.push(`line-height: ${settings.lineHeight}`);
  }
  if (settings.margins !== undefined) {
    if (effectiveCols === 2) {
      const inlinePad = Math.round(settings.margins * 0.75);
      rules.push(`padding: ${settings.margins}px ${inlinePad}px`);
    } else {
      rules.push(`padding: ${settings.margins}px`);
    }
  }
  if (settings.measureCh !== undefined) {
    const widthCh = effectiveCols === 2 ? settings.measureCh * 2 : settings.measureCh;
    rules.push(`max-width: ${widthCh}ch`, "margin-inline: auto");
  }
  if (effectiveCols === 2) {
    const margins = settings.margins ?? 24;
    const gapPx = Math.max(24, Math.min(72, 24 + Math.round(margins * 0.4)));
    rules.push("column-count: 2", `column-gap: ${gapPx}px`);
  }
  if (settings.letterSpacing !== undefined) {
    rules.push(`letter-spacing: ${settings.letterSpacing}em`);
  }
  if (settings.textAlign === "left" || settings.textAlign === "justify") {
    rules.push(`text-align: ${settings.textAlign}`);
  }
  return [
    `body { margin: 0; overflow-wrap: anywhere; ${rules.join("; ")}; }`,
    "pre, table { max-width: 100%; overflow-x: auto; }",
    "img, svg { max-width: 100%; height: auto; }",
  ].join(" ");
}

export class HtmlReaderEngine
  implements SelectableReaderEngine, MetricsCapableReaderEngine, ReadableContentReaderEngine
{
  readonly format = "html" as const;
  readonly capabilities: ReaderCapabilities = HTML_CAPABILITIES;

  private readonly container: HtmlContainerLike | undefined;
  private readonly domWindow: unknown;
  private readonly onLinkClick: ((safeUrl: string) => void) | undefined;
  private readonly listeners = new Set<(event: ReaderEvent) => void>();

  private sanitizedHtml = "";
  private plainText: string | null = null;
  private metricsIndex: BookMetricsIndex | null = null;
  private iframeConfig: SandboxedIframeConfig | null = null;
  private iframeElement: HtmlIframeElementLike | null = null;
  private currentStart = 0;
  private currentEnd = 0;
  private currentSelector: string | undefined;
  private currentSelection: ReaderSelection | null = null;
  private presentation: ReaderPresentationSettings = {};
  private lastSanitizerUsed: "dompurify" | "fallback" | null = null;

  constructor(options?: HtmlReaderEngineOptions) {
    this.container = options?.container;
    this.domWindow = options?.domWindow;
    this.onLinkClick = options?.onLinkClick;
  }

  async open(source: ReadableBinarySource): Promise<void> {
    try {
      const bytes = await source.readAll();
      const decoded = decodeTextBytes(bytes);
      const sanitized = sanitizeHtml(
        decoded.text,
        this.domWindow !== undefined ? { window: this.domWindow } : undefined,
      );
      this.sanitizedHtml = sanitized.html;
      this.lastSanitizerUsed = sanitized.sanitizerUsed;
      this.plainText = extractPlainText(sanitized.html);
      this.metricsIndex = buildBookMetricsIndex([
        {
          id: "html-body",
          byteLength: computeUtf8ByteLength(this.plainText),
          wordCount: countWords(this.plainText),
        },
      ]);
      this.currentStart = 0;
      this.currentEnd = 0;
      this.currentSelector = undefined;
      this.currentSelection = null;

      this.refreshIframe();
      this.emit({ type: "ready", capabilities: this.capabilities });
      const locator = this.buildLocator(0, 0);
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
    this.sanitizedHtml = "";
    this.plainText = null;
    this.metricsIndex = null;
    this.iframeConfig = null;
    this.iframeElement = null;
    this.currentStart = 0;
    this.currentEnd = 0;
    this.currentSelector = undefined;
    this.currentSelection = null;
    this.lastSanitizerUsed = null;
    if (this.container) {
      this.container.innerHTML = "";
    }
  }

  async goTo(anchor: ReaderAnchor): Promise<void> {
    if (this.plainText === null) {
      throw new Error("HtmlReaderEngine is not open");
    }
    if (anchor.payload.kind !== "html") {
      throw new Error(`Unsupported anchor kind for HTML engine: ${anchor.payload.kind}`);
    }

    const { startOffset, endOffset, cssSelector, textQuote } = anchor.payload;
    let resolvedStart = startOffset;
    let resolvedEnd = endOffset;

    if (textQuote) {
      const found = findTextQuoteOffset(this.plainText, textQuote);
      if (found) {
        resolvedStart = found.startOffset;
        resolvedEnd = found.endOffset;
      }
    }

    this.currentStart = clampOffset(resolvedStart, this.plainText.length);
    this.currentEnd = Math.max(this.currentStart, clampOffset(resolvedEnd, this.plainText.length));
    this.currentSelector = cssSelector;

    const progress =
      this.plainText.length === 0
        ? 0
        : Math.max(0, Math.min(1, this.currentStart / this.plainText.length));
    this.scrollIframeToProgress(progress);

    const locator = this.buildLocator(this.currentStart, this.currentEnd, this.currentSelector);
    if (locator) {
      this.emit({ type: "locationchange", locator });
    }
  }

  async getCurrentLocation(): Promise<ReaderLocator | null> {
    return this.buildLocator(this.currentStart, this.currentEnd, this.currentSelector);
  }

  async getProgress(): Promise<number | null> {
    if (this.plainText === null) {
      return null;
    }
    if (this.plainText.length === 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, this.currentStart / this.plainText.length));
  }

  async getReadableContent(): Promise<ReadableReaderContent | null> {
    if (this.plainText === null) {
      return null;
    }
    const text = this.plainText.slice(this.currentStart).trim();
    if (text === "") {
      return null;
    }
    return { kind: "text", text };
  }

  async getSelection(): Promise<ReaderSelection | null> {
    return this.currentSelection;
  }

  /**
   * Records a selection in the sanitized HTML document (host DOM cannot inspect
   * the empty-sandbox `sandbox=""` iframe per ADR 0010).
   */
  setSelection(
    startOffset: number,
    endOffset: number,
    rect?: SelectionViewportRect,
  ): ReaderSelection | null {
    if (this.plainText === null) {
      this.currentSelection = null;
      return null;
    }
    const start = clampOffset(startOffset, this.plainText.length);
    const end = Math.max(start, clampOffset(endOffset, this.plainText.length));
    if (start === end) {
      this.currentSelection = null;
      this.emit({ type: "selectionchange", selection: null });
      return null;
    }
    const quote = buildTextQuoteAnchor(this.plainText, start, end);
    const context = extractSurroundingContext(
      this.plainText,
      start,
      end,
      DEFAULT_SELECTION_CONTEXT_CHARS,
    );
    const locator = this.buildLocator(start, end, this.currentSelector);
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

  async applyPresentation(settings: ReaderPresentationSettings): Promise<void> {
    this.presentation = { ...this.presentation, ...settings };
    if (this.plainText === null) {
      return;
    }
    const css = buildPresentationCss(this.presentation);
    this.iframeConfig = buildSandboxedIframeConfig(this.sanitizedHtml, css);

    const styleEl = this.iframeElement?.contentDocument?.querySelector?.("style");
    if (styleEl) {
      styleEl.textContent = css;
      return;
    }
    const currentProgress =
      this.plainText.length === 0
        ? 0
        : Math.max(0, Math.min(1, this.currentStart / this.plainText.length));
    this.refreshIframe(currentProgress);
  }

  handleLinkClick(
    rawUrl: string,
    hint?: HtmlReferenceLinkHint,
    rect?: SelectionViewportRect,
  ): boolean {
    if (!isSafeLinkUrl(rawUrl)) {
      return false;
    }
    const detection = detectHtmlReferenceLink(rawUrl, hint);
    if (detection.isReference) {
      const snippet = extractHtmlAnchorSnippet(this.sanitizedHtml, detection.fragment);
      const label =
        (hint?.text ?? "").replace(/\s+/g, " ").trim() ||
        detection.fragment.replace(/[-_]+/g, " ") ||
        detection.kind;
      let targetAnchor: ReaderAnchor | undefined;
      if (this.plainText !== null && snippet.length > 0) {
        const probe = snippet.slice(0, Math.min(48, snippet.length));
        const pos = this.plainText.indexOf(probe);
        if (pos >= 0) {
          targetAnchor = {
            format: "html",
            version: 1,
            payload: {
              kind: "html",
              startOffset: pos,
              endOffset: Math.min(this.plainText.length, pos + probe.length),
              cssSelector: `#${detection.fragment}`,
            },
          };
        }
      }
      const preview: ReaderReferencePreview = {
        id: `#${detection.fragment}`,
        label,
        snippet,
        targetHref: `#${detection.fragment}`,
        ...(targetAnchor !== undefined ? { targetAnchor } : {}),
        kind: detection.kind,
        ...(rect !== undefined ? { rect } : {}),
      };
      this.emit({ type: "referenceclick", reference: preview });
      return true;
    }
    this.onLinkClick?.(rawUrl.trim());
    return true;
  }

  handleReferenceClick(
    rawUrl: string,
    hint?: HtmlReferenceLinkHint,
    rect?: SelectionViewportRect,
  ): boolean {
    const detection = detectHtmlReferenceLink(rawUrl, hint);
    if (!detection.isReference) {
      return false;
    }
    return this.handleLinkClick(rawUrl, hint, rect);
  }

  getSanitizedHtml(): string {
    return this.sanitizedHtml;
  }

  getIframeConfig(): SandboxedIframeConfig | null {
    return this.iframeConfig;
  }

  getSanitizerUsed(): "dompurify" | "fallback" | null {
    return this.lastSanitizerUsed;
  }

  getMetricsIndex(): BookMetricsIndex | null {
    return this.metricsIndex;
  }

  getPositionMetrics(locator: ReaderLocator): PositionMetrics | null {
    if (!this.metricsIndex || this.plainText === null || locator.native.kind !== "html") {
      return null;
    }
    const startOffset = clampOffset(locator.native.startOffset, this.plainText.length);
    const byteOffset = computeUtf8ByteOffset(this.plainText, startOffset);
    const wordOffset =
      this.plainText.length <= 500_000
        ? countWords(this.plainText.slice(0, startOffset))
        : Math.round(
            this.metricsIndex.totalWords *
              (this.plainText.length > 0 ? startOffset / this.plainText.length : 0),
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

  private scrollIframeToProgress(progress: number): void {
    const iframe = this.iframeElement;
    if (!iframe) {
      return;
    }
    const doc = iframe.contentDocument;
    const scroller = doc?.scrollingElement ?? doc?.documentElement ?? doc?.body ?? null;
    if (!scroller) {
      return;
    }
    const clamped = Math.max(0, Math.min(1, progress));
    const maxScroll = Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0));
    const targetTop = Math.round(maxScroll * clamped);
    if (typeof iframe.contentWindow?.scrollTo === "function") {
      iframe.contentWindow.scrollTo({ top: targetTop, behavior: "auto" });
    } else {
      scroller.scrollTop = targetTop;
    }
  }

  private refreshIframe(restoreProgress?: number): void {
    const css = buildPresentationCss(this.presentation);
    const config = buildSandboxedIframeConfig(this.sanitizedHtml, css);
    this.iframeConfig = config;

    if (!this.container) {
      this.iframeElement = null;
      return;
    }
    if (this.container.ownerDocument && this.container.appendChild) {
      this.container.innerHTML = "";
      const iframe = this.container.ownerDocument.createElement("iframe");
      iframe.setAttribute("sandbox", config.sandbox);
      iframe.setAttribute("referrerpolicy", config.referrerPolicy);
      iframe.setAttribute("srcdoc", config.srcdoc);
      if (restoreProgress !== undefined && restoreProgress > 0) {
        const onLoad = () => {
          iframe.removeEventListener?.("load", onLoad);
          if (this.iframeElement === iframe) {
            this.scrollIframeToProgress(restoreProgress);
          }
        };
        if (typeof iframe.addEventListener === "function") {
          iframe.addEventListener("load", onLoad, { once: true });
        }
      }
      this.container.appendChild(iframe);
      this.iframeElement = iframe;
    }
  }

  private buildLocator(
    startOffset: number,
    endOffset: number,
    cssSelector?: string,
  ): ReaderLocator | null {
    if (this.plainText === null) {
      return null;
    }
    const safeStart = clampOffset(startOffset, this.plainText.length);
    const safeEnd = Math.max(safeStart, clampOffset(endOffset, this.plainText.length));
    const quote =
      safeEnd > safeStart ? buildTextQuoteAnchor(this.plainText, safeStart, safeEnd) : undefined;
    const progression =
      this.plainText.length === 0 ? 0 : Math.max(0, Math.min(1, safeStart / this.plainText.length));

    return {
      format: "html",
      engine: "reader-text-html",
      native: {
        kind: "html",
        startOffset: safeStart,
        endOffset: safeEnd,
        ...(cssSelector !== undefined ? { cssSelector } : {}),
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
