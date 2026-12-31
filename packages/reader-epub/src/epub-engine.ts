/**
 * @lector/reader-epub — FoliateEpubEngine adapter behind @lector/reader-core contracts.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import {
  type BookMetricChapter,
  type BookMetricsIndex,
  type DecoratableReaderEngine,
  type EpubAnchorPayload,
  type MetricsCapableReaderEngine,
  type NavigableReaderEngine,
  type PositionMetrics,
  type ReadableBinarySource,
  type ReadableContentReaderEngine,
  type ReadableReaderContent,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderColumnCount,
  type ReaderDecoration,
  type ReaderEvent,
  type ReaderLayoutMode,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderReferenceKind,
  type ReaderReferencePreview,
  type ReaderSelection,
  type SelectableReaderEngine,
  type TocItem,
  adaptPresentationForColumnChange,
  applyHighlightMarksToRoot,
  buildBookMetricsIndex,
  countWords,
  DEFAULT_SELECTION_CONTEXT_CHARS,
  extractSelectionContextFromDomText,
  extractSurroundingContext,
  getColumnLayoutScale,
  getEffectiveColumnCount,
  normalizeViewportRect,
  resolvePositionMetrics,
  resolveReaderTheme,
  sanitizeFontFamily,
} from "@lector/reader-core";
import {
  type EpubTocEntry,
  extractTextQuote,
  loadValidatedEpubArchive,
  type ValidatedEpubArchive,
} from "./zip-loader.js";

export const epubCapabilities: ReaderCapabilities = {
  reflowable: true,
  pagination: true,
  fontAdjustment: true,
  themeAdjustment: true,
  textSelection: true,
  zoom: false,
  toc: true,
};

export interface DomContainerLike {
  appendChild(child: unknown): unknown;
  replaceChildren?(...nodes: unknown[]): void;
  innerHTML?: string;
}

export interface FontFaceDescriptorsLike {
  readonly family?: string | undefined;
  readonly style?: string | undefined;
  readonly weight?: string | undefined;
  readonly stretch?: string | undefined;
  readonly unicodeRange?: string | undefined;
  readonly display?: string | undefined;
}

interface FontFaceLike {
  load(): Promise<FontFaceLike>;
}

interface FontFaceSetLike {
  add(fontFace: FontFaceLike): unknown;
}

interface FontFaceCtorLike {
  new (
    family: string,
    source: string | ArrayBuffer,
    descriptors?: FontFaceDescriptorsLike,
  ): FontFaceLike;
}

interface FontCapableDocumentLike {
  readonly fonts?: FontFaceSetLike | undefined;
  readonly defaultView?: { readonly FontFace?: FontFaceCtorLike | undefined } | null | undefined;
}

interface ShadowRootLike {
  querySelectorAll(
    selector: string,
  ): ArrayLike<{ readonly contentDocument?: FontCapableDocumentLike | null }>;
}

interface KeyEventLike {
  readonly key: string;
  readonly code?: string | undefined;
  readonly shiftKey?: boolean | undefined;
  readonly ctrlKey?: boolean | undefined;
  readonly metaKey?: boolean | undefined;
  readonly altKey?: boolean | undefined;
  readonly defaultPrevented?: boolean | undefined;
  readonly target?: { readonly tagName?: string | undefined } | null | undefined;
  preventDefault(): void;
}

interface DomRectLike {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

interface DomNodeLike {
  readonly nodeType?: number | undefined;
  readonly tagName?: string | undefined;
  readonly textContent?: string | null | undefined;
  readonly parentElement?: DomNodeLike | null | undefined;
  readonly parentNode?: DomNodeLike | null | undefined;
  readonly ownerDocument?: unknown;
}

interface DomRangeLike {
  readonly collapsed?: boolean | undefined;
  readonly commonAncestorContainer?: DomNodeLike | null | undefined;
  readonly startContainer?: DomNodeLike | null | undefined;
  readonly startOffset?: number | undefined;
  readonly endContainer?: DomNodeLike | null | undefined;
  readonly endOffset?: number | undefined;
  getBoundingClientRect?(): DomRectLike;
  selectNodeContents?(node: DomNodeLike): void;
  setStart?(node: DomNodeLike, offset: number): void;
  setEnd?(node: DomNodeLike, offset: number): void;
  toString(): string;
}

interface DomSelectionLike {
  readonly isCollapsed?: boolean | undefined;
  readonly rangeCount?: number | undefined;
  getRangeAt?(index: number): DomRangeLike;
  toString(): string;
  removeAllRanges?(): void;
}

interface TouchPointLike {
  readonly clientX: number;
  readonly clientY: number;
}

interface TouchEventLike {
  readonly touches?: ArrayLike<TouchPointLike> | undefined;
  readonly changedTouches?: ArrayLike<TouchPointLike> | undefined;
  readonly target?: unknown;
}

interface IframeDocLike extends FontCapableDocumentLike {
  readonly body?: DomNodeLike | null | undefined;
  readonly defaultView?:
    | {
        readonly FontFace?: FontFaceCtorLike | undefined;
        readonly frameElement?: { getBoundingClientRect?(): DomRectLike } | null | undefined;
      }
    | null
    | undefined;
  getSelection?(): DomSelectionLike | null;
  createRange?(): DomRangeLike;
  addEventListener?(
    type: string,
    listener: (event: KeyEventLike) => void,
    options?: boolean | { readonly passive?: boolean },
  ): void;
  removeEventListener?(
    type: string,
    listener: (event: KeyEventLike) => void,
    options?: boolean,
  ): void;
}

interface PaginatorLocationLike {
  readonly index?: number;
  readonly fraction?: number;
  readonly size?: number;
  readonly cfi?: string;
  readonly range?: unknown;
}

interface PaginatorRuntimeLike {
  style?: Record<string, string> | undefined;
  lastLocation?: PaginatorLocationLike | null | undefined;
  setAttribute?(name: string, value: string): void;
  setStyles?(css: string): void;
  render?(): void;
  open(book: unknown): Promise<void>;
  goTo?(target: string | { index?: number; anchor?: unknown; fraction?: number }): Promise<void>;
  scrollToAnchor?(anchor: unknown, select?: boolean): Promise<void>;
  prev?(distance?: number): Promise<void>;
  next?(distance?: number): Promise<void>;
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
  destroy?(): void;
  getContents?(): ReadonlyArray<{ doc?: FontCapableDocumentLike | null }> | undefined;
  shadowRoot?: ShadowRootLike | null;
}

interface GlobalWindowLike {
  readonly CustomEvent?: new (type: string, init?: { readonly detail?: unknown }) => Event;
  readonly KeyboardEvent?: new (
    type: string,
    init: {
      key: string;
      code?: string | undefined;
      shiftKey?: boolean | undefined;
      ctrlKey?: boolean | undefined;
      metaKey?: boolean | undefined;
      altKey?: boolean | undefined;
      bubbles?: boolean | undefined;
      cancelable?: boolean | undefined;
    },
  ) => KeyEventLike;
  dispatchEvent?(event: Event | KeyEventLike): boolean;
}

export interface FoliateEpubEngineOptions {
  /** Optional DOM container for live browser rendering via foliate-js. */
  readonly container?: DomContainerLike | undefined;
  /** Optional DOM Window for DOMPurify in test environments. */
  readonly domWindow?: unknown;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function splitHrefAndFragment(href: string): { path: string; fragment?: string | undefined } {
  const hashIdx = href.indexOf("#");
  if (hashIdx < 0) return { path: href };
  return {
    path: href.slice(0, hashIdx),
    fragment: href.slice(hashIdx + 1) || undefined,
  };
}

const EPUB_MAX_SNIPPET_LENGTH = 480;
const EPUB_EXTERNAL_SCHEME_RE = /^(?:https?:|\/\/|ftp:|mailto:|javascript:|vbscript:|data:)/i;
const EPUB_NOTE_CLASS_RE =
  /\b(?:footnote|endnote|noteref|footnoteref|endnoteref|bibref|biblioref|cite|citation)\b/i;
const EPUB_BACKLINK_RE = /\b(?:backlink|footnote-back|reversefootnote|doc-backlink)\b/i;
const EPUB_ENDNOTE_RE = /\bendnote|edn|rearnotes?\b/i;
const EPUB_CITATION_RE = /\bbib(?:lio(?:ref|entry)?)?|cit(?:e|ation|eref)\b/i;
// Keep \d+ and [a-z_-] disjoint to avoid polynomial backtracking on long digit runs.
const EPUB_FRAG_REF_RE =
  /^(?:footnote|fn|endnote|en|note|ref|bib|cite|ftn|edn|nt)[-_.:]?\d+(?:[a-z_-][a-z0-9_-]*)?$/i;
const EPUB_FRAG_PREFIX_RE = /^(?:_?ftn|_?edn|fnref|footnote-|endnote-|note-|bib-|cite-)/i;
const EPUB_SHORT_SUP_RE = /^\[?(?:\d{1,4}|[a-z]{1,2}|[ivxlcdm]{1,5}|[*†‡§¶#]+)\]?$/i;

const EPUB_SNIPPET_ENTITY_MAP: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};
const EPUB_SNIPPET_ENTITY_RE = /&(?:nbsp|amp|lt|gt|quot|#39|apos);/gi;

function normalizeEpubSnippet(raw: string, maxLength = EPUB_MAX_SNIPPET_LENGTH): string {
  const cleaned = raw
    .replace(/<[^>]*>/g, " ")
    .replace(
      EPUB_SNIPPET_ENTITY_RE,
      (entity) => EPUB_SNIPPET_ENTITY_MAP[entity.toLowerCase()] ?? entity,
    )
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const sliced = cleaned.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveRelativeEpubPath(baseHref: string, targetPath: string): string {
  if (!targetPath) return baseHref;
  if (targetPath.startsWith("/")) return targetPath.slice(1);
  const parts = baseHref.split("/");
  parts.pop();
  for (const segment of targetPath.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

export function extractFootnoteSnippetFromHtml(
  html: string,
  fragmentId: string,
  maxLength = EPUB_MAX_SNIPPET_LENGTH,
): string {
  if (!html || !fragmentId) {
    return "";
  }
  const escaped = escapeRegExp(fragmentId);
  const idRe = new RegExp(
    `<(aside|li|div|p|dd|section|span|blockquote)\\b[^>]*\\bid\\s*=\\s*["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/\\1>`,
    "i",
  );
  const match = idRe.exec(html);
  if (match?.[2]) {
    return normalizeEpubSnippet(match[2], maxLength);
  }
  const fallbackIdx = html.search(new RegExp(`\\bid\\s*=\\s*["']${escaped}["']`, "i"));
  if (fallbackIdx >= 0) {
    const closeTag = html.indexOf(">", fallbackIdx);
    if (closeTag >= 0) {
      return normalizeEpubSnippet(html.slice(closeTag + 1, closeTag + maxLength * 2), maxLength);
    }
  }
  return "";
}

export interface EpubReferenceHint {
  readonly href: string;
  readonly epubType?: string | null | undefined;
  readonly role?: string | null | undefined;
  readonly rel?: string | null | undefined;
  readonly className?: string | null | undefined;
  readonly text?: string | null | undefined;
  readonly isSuperscript?: boolean | undefined;
}

export function detectEpubReferenceLink(hint: EpubReferenceHint): {
  readonly isReference: boolean;
  readonly kind: ReaderReferenceKind;
} {
  const href = hint.href.trim();
  if (!href || EPUB_EXTERNAL_SCHEME_RE.test(href)) {
    return { isReference: false, kind: "reference" };
  }
  const epubType = (hint.epubType ?? "").toLowerCase();
  const role = (hint.role ?? "").toLowerCase();
  const rel = (hint.rel ?? "").toLowerCase();
  const className = (hint.className ?? "").toLowerCase();
  const text = (hint.text ?? "").trim();
  const { fragment = "" } = splitHrefAndFragment(href);

  if (
    role === "doc-backlink" ||
    epubType.includes("backlink") ||
    EPUB_BACKLINK_RE.test(className)
  ) {
    return { isReference: true, kind: "backlink" };
  }
  if (
    epubType.includes("biblioref") ||
    epubType.includes("biblioentry") ||
    role === "doc-biblioref" ||
    EPUB_CITATION_RE.test(className) ||
    (fragment.length > 0 && /^bib|^cite/i.test(fragment))
  ) {
    return { isReference: true, kind: "citation" };
  }
  if (
    epubType.includes("endnote") ||
    EPUB_ENDNOTE_RE.test(className) ||
    EPUB_ENDNOTE_RE.test(rel) ||
    (fragment.length > 0 && /^(?:endnote|_?edn|en[-_.]?\d)/i.test(fragment))
  ) {
    return { isReference: true, kind: "endnote" };
  }
  if (
    epubType.includes("noteref") ||
    epubType.includes("footnote") ||
    role === "doc-noteref" ||
    rel.includes("footnote") ||
    EPUB_NOTE_CLASS_RE.test(className)
  ) {
    return { isReference: true, kind: "footnote" };
  }
  if (
    fragment.length > 0 &&
    (EPUB_FRAG_REF_RE.test(fragment) || EPUB_FRAG_PREFIX_RE.test(fragment))
  ) {
    return { isReference: true, kind: "footnote" };
  }
  if (hint.isSuperscript && text.length > 0 && text.length <= 8 && EPUB_SHORT_SUP_RE.test(text)) {
    return { isReference: true, kind: "footnote" };
  }
  return { isReference: false, kind: "reference" };
}

function mapTocEntries(entries: readonly EpubTocEntry[]): TocItem[] {
  return entries.map((entry) => {
    const { path } = splitHrefAndFragment(entry.href);
    const children = entry.children ? mapTocEntries(entry.children) : undefined;
    return {
      id: entry.id,
      label: entry.label,
      anchor: {
        format: "epub",
        version: 1,
        payload: {
          kind: "epub",
          href: path,
        },
      },
      ...(children && children.length > 0 ? { children } : {}),
    };
  });
}

export interface PaginatorLayoutAttrs {
  readonly flow: "scrolled" | "paginated";
  readonly maxColumnCount: "1" | "2";
  readonly margin: string;
  readonly gap: string;
  readonly maxInlineSize: string;
}

/**
 * Maps reader layout, column count, margin, font size, and measure settings
 * onto foliate-js `<foliate-paginator>` attributes so 1-column, 2-column, and
 * scrolled flows share predictable outer margins and reading widths without
 * double-padding `body` inside CSS columns.
 */
export function resolvePaginatorLayoutAttrs(
  settings: ReaderPresentationSettings,
): PaginatorLayoutAttrs {
  const layout: ReaderLayoutMode = settings.layout ?? "paginated";
  const isScroll = layout === "scroll";
  const effectiveCols = getEffectiveColumnCount(layout, settings.columnCount);
  const scale = getColumnLayoutScale(effectiveCols);
  const margins = Math.max(
    scale.margins.min,
    Math.min(scale.margins.max, settings.margins ?? scale.margins.defaultValue),
  );
  const fontSize = Math.max(10, Math.min(40, settings.fontSize ?? 18));
  const measureCh = Math.max(
    scale.measureCh.min,
    Math.min(scale.measureCh.max, settings.measureCh ?? scale.measureCh.defaultValue),
  );
  const rawInlinePx = Math.round(measureCh * fontSize * 0.56);

  if (isScroll || effectiveCols === 1) {
    // Allow 1-column / scroll to go truly flush at margins = 0; scale up to 18%.
    const gapPct = Math.round(Math.min(18, (margins / scale.margins.max) * 18));
    const inlinePx = Math.max(360, Math.min(1200, rawInlinePx));
    return {
      flow: isScroll ? "scrolled" : "paginated",
      maxColumnCount: "1",
      margin: `${margins}px`,
      gap: `${gapPct}%`,
      maxInlineSize: `${inlinePx}px`,
    };
  }

  // Keep a 3% center-gutter floor in 2-column even when margins = 0 so columns never collide.
  const gapPct = Math.round(Math.min(11, 3 + (margins / scale.margins.max) * 8));
  const inlinePx = Math.max(320, Math.min(860, rawInlinePx));
  return {
    flow: "paginated",
    maxColumnCount: "2",
    margin: `${margins}px`,
    gap: `${gapPct}%`,
    maxInlineSize: `${inlinePx}px`,
  };
}

const SANS_FONT_RE =
  /sans|inter|roboto|helvetica|arial|lato|work sans|source sans|noto sans|atkinson|opendyslexic|lexend|system-ui/i;

function resolveFontFallback(fontFamily: string): "serif" | "sans-serif" {
  return SANS_FONT_RE.test(fontFamily) ? "sans-serif" : "serif";
}

function buildPresentationCss(settings: ReaderPresentationSettings): string {
  const decls: string[] = ["-webkit-font-smoothing: antialiased;"];
  const rules: string[] = [];
  const palette = settings.theme !== undefined ? resolveReaderTheme(settings.theme) : null;
  if (palette !== null) {
    // foliate-js sets `doc.body.style.background = 'none'` inline on load and reads
    // `--theme-bg-color` from `doc.documentElement` inside `#replaceBackground()`.
    rules.push(
      `:root, html { --theme-bg-color: ${palette.canvas}; color-scheme: ${palette.isDark ? "dark" : "light"}; background-color: ${palette.canvas} !important; color: ${palette.ink} !important; }`,
    );
    decls.push(
      `color: ${palette.ink} !important;`,
      `background-color: ${palette.canvas} !important;`,
    );
  }
  const safeFont = sanitizeFontFamily(settings.fontFamily);
  const fontFallback = safeFont ? resolveFontFallback(safeFont) : null;
  if (safeFont && fontFallback) {
    decls.push(`font-family: "${safeFont}", ${fontFallback} !important;`);
  }
  if (settings.fontSize !== undefined) {
    decls.push(`font-size: ${settings.fontSize}px !important;`);
  }
  if (settings.lineHeight !== undefined) {
    decls.push(`line-height: ${settings.lineHeight} !important;`);
  }
  if (settings.letterSpacing !== undefined) {
    decls.push(`letter-spacing: ${settings.letterSpacing}em !important;`);
  }
  if (settings.textAlign === "left" || settings.textAlign === "justify") {
    decls.push(`text-align: ${settings.textAlign} !important;`);
    if (settings.textAlign === "justify") {
      decls.push("hyphens: auto;", "overflow-wrap: break-word;");
    }
  }
  if (decls.length > 0) {
    rules.push(`body { ${decls.join(" ")} }`);
  }
  rules.push("img, svg { max-width: 100%; height: auto; }");
  if (palette !== null) {
    const codeBg = palette.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.05)";
    // Override embedded EPUB stylesheets that hardcode dark text or white backgrounds,
    // while keeping `<mark data-lector-highlight-id>` untouched.
    rules.push(
      `body p, body div, body span, body li, body blockquote, body section, body article, body h1, body h2, body h3, body h4, body h5, body h6, body dt, body dd, body figcaption, body td, body th { color: ${palette.ink} !important; background-color: transparent !important; }`,
      `body code, body pre, body kbd, body samp { color: ${palette.ink} !important; background-color: ${codeBg} !important; }`,
      `body a[href], body a:link, body a:visited { color: ${palette.accent} !important; }`,
    );
  }
  if (settings.lineHeight !== undefined) {
    // Override embedded EPUB stylesheets that declare explicit line-height on block/inline text.
    rules.push(
      `body p, body div, body li, body blockquote, body section, body article, body dd, body dt, body figcaption, body td, body th { line-height: ${settings.lineHeight} !important; }`,
    );
  }
  if (safeFont && fontFallback) {
    // Override embedded EPUB stylesheets on common text containers while leaving
    // monospace code/pre elements untouched.
    rules.push(
      `body p, body div, body span:not(pre span):not(code span):not(kbd span):not(samp span), body li, body blockquote, body section, body article, body h1, body h2, body h3, body h4, body h5, body h6 { font-family: "${safeFont}", ${fontFallback} !important; }`,
      `body pre, body code, body kbd, body samp, body pre span, body code span { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace !important; }`,
    );
  }
  rules.push(
    "mark[data-lector-highlight-id] { color: inherit !important; border-radius: 2px; padding: 0; cursor: pointer; -webkit-box-decoration-break: clone; box-decoration-break: clone; transition: filter 120ms ease; } mark[data-lector-highlight-id]:hover { filter: brightness(0.95); }",
  );
  return rules.join(" ");
}

function resolveFractionFromDetail(detail: PaginatorLocationLike): number {
  if (typeof detail.fraction !== "number" || !Number.isFinite(detail.fraction)) {
    return 0;
  }
  if (
    typeof detail.size === "number" &&
    Number.isFinite(detail.size) &&
    detail.size > 0 &&
    detail.size < 1
  ) {
    // foliate-js emits fraction = (page - 1) / textPages and size = 1 / textPages,
    // while scrollToAnchor restores page = round(anchor * (textPages - 1)) + 1.
    // Rescale to (page - 1) / (textPages - 1) so reopen lands on the exact page.
    const pageZeroBased = detail.fraction / detail.size;
    const maxZeroBased = 1 / detail.size - 1;
    return maxZeroBased > 0 ? clampUnit(pageZeroBased / maxZeroBased) : 0;
  }
  return clampUnit(detail.fraction);
}

export class FoliateEpubEngine
  implements
    SelectableReaderEngine,
    NavigableReaderEngine,
    DecoratableReaderEngine,
    MetricsCapableReaderEngine,
    ReadableContentReaderEngine
{
  readonly format = "epub" as const;

  private _capabilities: ReaderCapabilities = { ...epubCapabilities };
  private archive: ValidatedEpubArchive | null = null;
  private metricsIndex: BookMetricsIndex | null = null;
  private currentSpineIndex = 0;
  private currentLocalProgression = 0;
  private currentLocation: ReaderLocator | null = null;
  private currentSelection: ReaderSelection | null = null;
  private decorations: readonly ReaderDecoration[] = [];
  private presentation: ReaderPresentationSettings = { layout: "paginated", columnCount: 2 };
  private readonly listeners = new Set<(event: ReaderEvent) => void>();
  private readonly container: DomContainerLike | undefined;
  private readonly domWindow: unknown;
  private foliateBook: { destroy?(): void } | null = null;
  private foliateView: PaginatorRuntimeLike | null = null;
  private lastVisibleRange: unknown = null;
  private lastPaginatorAttrs: PaginatorLayoutAttrs | null = null;
  private relocateListener: ((event: Event) => void) | null = null;
  private loadListener: ((event: Event) => void) | null = null;
  private readonly iframeDocCleanups = new Map<IframeDocLike, () => void>();
  private reflowRafId: number | null = null;
  private readonly pendingStyleRafIds = new Set<number>();
  private paginatorDisposed = false;
  private readonly registeredFonts = new Map<
    string,
    {
      readonly family: string;
      readonly data: ArrayBuffer;
      readonly descriptors?: FontFaceDescriptorsLike;
    }
  >();
  private loadedFontsByDoc = new WeakMap<FontCapableDocumentLike, Set<string>>();
  private suppressRelocate = false;
  private openGeneration = 0;

  constructor(options: FoliateEpubEngineOptions = {}) {
    this.container = options.container;
    this.domWindow = options.domWindow;
  }

  get capabilities(): ReaderCapabilities {
    return this._capabilities;
  }

  getArchive(): ValidatedEpubArchive | null {
    return this.archive;
  }

  getPresentation(): ReaderPresentationSettings {
    return { ...this.presentation };
  }

  getDecorations(): readonly ReaderDecoration[] {
    return [...this.decorations];
  }

  subscribe(listener: (event: ReaderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: ReaderEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private buildMetricsIndexFromArchive(archive: ValidatedEpubArchive): BookMetricsIndex {
    const sections = archive.spine.map((item) => ({
      id: item.idref,
      href: item.href,
      byteLength: item.rawByteLength,
      wordCount: countWords(item.plainText),
    }));
    const spineIndexByHref = new Map<string, number>();
    for (let i = 0; i < archive.spine.length; i += 1) {
      const item = archive.spine[i];
      if (item) {
        spineIndexByHref.set(item.href.toLowerCase(), i);
      }
    }
    const chapters: BookMetricChapter[] = [];
    for (const entry of archive.toc) {
      const { path } = splitHrefAndFragment(entry.href);
      const sectionIndex = spineIndexByHref.get(path.toLowerCase());
      if (sectionIndex !== undefined) {
        chapters.push({
          id: entry.id,
          label: entry.label,
          startSectionIndex: sectionIndex,
        });
      }
    }
    return buildBookMetricsIndex(sections, chapters);
  }

  getMetricsIndex(): BookMetricsIndex | null {
    return this.metricsIndex;
  }

  getPositionMetrics(locator: ReaderLocator): PositionMetrics | null {
    if (!this.metricsIndex || !this.archive || locator.native.kind !== "epub") {
      return null;
    }
    if (locator === this.currentLocation) {
      return resolvePositionMetrics(this.metricsIndex, {
        sectionIndex: this.currentSpineIndex,
        localProgression: this.currentLocalProgression,
      });
    }
    const spineCount = this.archive.spine.length;
    let sectionIndex = -1;
    if (locator.native.href) {
      const { path } = splitHrefAndFragment(locator.native.href);
      sectionIndex = this.archive.spine.findIndex(
        (item) => item.href.toLowerCase() === path.toLowerCase(),
      );
    }
    if (sectionIndex < 0) {
      const scaled = clampUnit(locator.progression) * spineCount;
      sectionIndex = Math.max(0, Math.min(spineCount - 1, Math.floor(scaled)));
      return resolvePositionMetrics(this.metricsIndex, {
        sectionIndex,
        localProgression: clampUnit(scaled - sectionIndex),
      });
    }
    const derivedLocal = clampUnit(locator.progression * spineCount - sectionIndex);
    return resolvePositionMetrics(this.metricsIndex, {
      sectionIndex,
      localProgression: derivedLocal,
    });
  }

  private buildLocator(spineIndex: number, spineProgression = 0, cfi?: string): ReaderLocator {
    if (!this.archive) {
      throw new Error("EPUB archive is not open");
    }
    const clampedIdx = Math.max(0, Math.min(spineIndex, this.archive.spine.length - 1));
    const item = this.archive.spine[clampedIdx];
    if (!item) {
      throw new Error("EPUB spine is empty");
    }
    const total = this.archive.spine.length;
    const localProg = clampUnit(spineProgression);
    this.currentSpineIndex = clampedIdx;
    this.currentLocalProgression = localProg;
    const globalProg = clampUnit((clampedIdx + localProg) / total);
    const quoteOffset = Math.floor(localProg * Math.max(0, item.plainText.length - 1));
    const quote = extractTextQuote(item.plainText, quoteOffset);

    const native: EpubAnchorPayload = {
      kind: "epub",
      href: item.href,
      progression: globalProg,
      textQuote: quote,
      ...(cfi !== undefined ? { cfi } : {}),
    };

    return {
      format: "epub",
      engine: "foliate-js",
      native,
      quote,
      progression: globalProg,
    };
  }

  async open(source: ReadableBinarySource): Promise<void> {
    if (this.archive) {
      await this.close();
    }
    const gen = ++this.openGeneration;

    try {
      const archive = await loadValidatedEpubArchive(source, {
        ...(this.domWindow !== undefined ? { domWindow: this.domWindow } : {}),
      });
      if (gen !== this.openGeneration) {
        archive.revokeAll();
        return;
      }
      this.archive = archive;
      this.paginatorDisposed = false;
      this.metricsIndex = this.buildMetricsIndexFromArchive(archive);
      this.currentSpineIndex = 0;
      this.currentLocalProgression = 0;
      this.currentSelection = null;
      this.decorations = [];

      const nextCaps: ReaderCapabilities = {
        ...epubCapabilities,
        reflowable: !archive.isFixedLayout,
      };
      this._capabilities = nextCaps;

      // Mount foliate-js only when attached to a live browser DOM container
      if (
        this.container &&
        typeof (globalThis as { document?: unknown }).document !== "undefined"
      ) {
        const [{ EPUB }, { Paginator }] = await Promise.all([
          import("foliate-js/epub.js"),
          import("foliate-js/paginator.js"),
        ]);
        if (gen !== this.openGeneration) {
          archive.revokeAll();
          if (this.archive === archive) this.archive = null;
          return;
        }
        const book = await new EPUB({
          entries: archive.entries,
          loadText: (name) => archive.loadText(name),
          loadBlob: (name, type) => archive.loadBlob(name, type),
          getSize: (name) => archive.getSize(name),
        }).init();
        if (gen !== this.openGeneration) {
          try {
            book.destroy?.();
          } catch {
            // Ignore teardown errors on cancelled open.
          }
          archive.revokeAll();
          if (this.archive === archive) this.archive = null;
          return;
        }
        if (book.resources) {
          book.resources.allowScript = false;
        }
        this.foliateBook = book;

        // Clear any stale paginator left over from interrupted/StrictMode mounts
        if (typeof this.container.replaceChildren === "function") {
          this.container.replaceChildren();
        } else if (typeof this.container.innerHTML === "string") {
          this.container.innerHTML = "";
        }

        const paginator = new Paginator() as unknown as PaginatorRuntimeLike;
        if (paginator.style) {
          paginator.style.display = "block";
          paginator.style.width = "100%";
          paginator.style.height = "100%";
        }
        const initialAttrs = resolvePaginatorLayoutAttrs(this.presentation);
        paginator.setAttribute?.("flow", initialAttrs.flow);
        paginator.setAttribute?.("max-column-count", initialAttrs.maxColumnCount);
        paginator.setAttribute?.("margin", initialAttrs.margin);
        paginator.setAttribute?.("gap", initialAttrs.gap);
        paginator.setAttribute?.("max-inline-size", initialAttrs.maxInlineSize);
        this.lastPaginatorAttrs = initialAttrs;

        const handleRelocate = (event: Event) => {
          if (this.suppressRelocate || !this.archive || gen !== this.openGeneration) return;
          const detail = (event as CustomEvent<PaginatorLocationLike>).detail;
          if (!detail || typeof detail.index !== "number") return;
          const frac = resolveFractionFromDetail(detail);
          this.lastVisibleRange = detail.range ?? null;
          this.currentLocation = this.buildLocator(detail.index, frac, detail.cfi);
          this.emit({ type: "locationchange", locator: this.currentLocation });
        };

        const handleLoad = (event: Event) => {
          if (gen !== this.openGeneration) return;
          const detail = (event as CustomEvent<{ doc?: IframeDocLike; index?: number }>).detail;
          const doc = detail?.doc;
          if (!doc) return;
          // Prune disconnected chapter iframe documents so long books don't leak memory.
          for (const [trackedDoc, cleanup] of this.iframeDocCleanups) {
            if (trackedDoc !== doc && !trackedDoc.defaultView) {
              cleanup();
              this.iframeDocCleanups.delete(trackedDoc);
            }
          }
          // Clean up only this doc's previous listeners so preloaded/adjacent chapter
          // iframes never tear down pointerdown/selection listeners on the visible iframe.
          this.iframeDocCleanups.get(doc)?.();
          this.iframeDocCleanups.delete(doc);
          const sectionIndex =
            typeof detail?.index === "number" && Number.isFinite(detail.index)
              ? detail.index
              : this.resolveCurrentSpineIndex();
          this.applyDecorationsToDoc(doc, sectionIndex);
          if (this.registeredFonts.size > 0) {
            void this.registerStoredFontsInDoc(doc).then((loadedAny) => {
              if (loadedAny && gen === this.openGeneration) {
                this.scheduleReflowProgressSync();
              }
            });
          }
          if (typeof doc.addEventListener !== "function") return;
          const forwardKey = (e: KeyEventLike) => {
            const win = (globalThis as { window?: GlobalWindowLike }).window;
            const KeyEvt = win?.KeyboardEvent;
            if (!win || typeof win.dispatchEvent !== "function" || typeof KeyEvt !== "function") {
              return;
            }
            const tag = e.target?.tagName?.toUpperCase();
            if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
            const forwarded = new KeyEvt("keydown", {
              key: e.key,
              code: e.code,
              shiftKey: e.shiftKey,
              ctrlKey: e.ctrlKey,
              metaKey: e.metaKey,
              altKey: e.altKey,
              bubbles: true,
              cancelable: true,
            });
            win.dispatchEvent(forwarded);
            if (forwarded.defaultPrevented) {
              e.preventDefault();
            }
          };
          doc.addEventListener("keydown", forwardKey);

          const findHighlightMark = (target: unknown) => {
            const el = target as {
              closest?: (selector: string) => {
                getAttribute(name: string): string | null;
                getBoundingClientRect?(): DomRectLike;
              } | null;
            } | null;
            return el?.closest?.("mark[data-lector-highlight-id]") ?? null;
          };

          const forwardOutsidePointerDown = (e: KeyEventLike) => {
            if (findHighlightMark(e.target)) {
              return;
            }
            const win = (globalThis as { window?: GlobalWindowLike }).window;
            if (!win || typeof win.dispatchEvent !== "function") {
              return;
            }
            const evt =
              typeof win.CustomEvent === "function"
                ? new win.CustomEvent("lector-reader-iframe-pointerdown")
                : new Event("lector-reader-iframe-pointerdown");
            win.dispatchEvent(evt);
          };
          doc.addEventListener("pointerdown", forwardOutsidePointerDown, true);

          // Forward completed single-finger taps from inside the chapter iframe
          // in host viewport coordinates so configurable edge-tap zones work on EPUBs.
          // Swipes are intentionally NOT forwarded so foliate-js retains native drag/snap.
          const TAP_INTERACTIVE_SELECTOR =
            "button, a, input, select, textarea, [role=button], [role=slider], [contenteditable], [data-no-touch-nav], mark[data-lector-highlight-id]";
          const TAP_MAX_MOVE_PX = 12;
          let tapStart: { x: number; y: number } | null = null;
          let tapCancelled = false;

          const hasNonEmptySelection = () => {
            const sel = doc.getSelection?.();
            return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
          };
          const isInteractiveTouchTarget = (target: unknown) => {
            const el = target as { closest?: (selector: string) => unknown } | null;
            return Boolean(el?.closest?.(TAP_INTERACTIVE_SELECTOR));
          };
          const toHostPoint = (touch: TouchPointLike) => {
            const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect?.();
            return {
              x: touch.clientX + (frameRect?.left ?? 0),
              y: touch.clientY + (frameRect?.top ?? 0),
            };
          };
          const resetTap = () => {
            tapStart = null;
            tapCancelled = false;
          };
          const handleIframeTouchStart = (rawEvent: KeyEventLike) => {
            const e = rawEvent as unknown as TouchEventLike;
            if (!e.touches || e.touches.length !== 1) {
              tapCancelled = true;
              tapStart = null;
              return;
            }
            if (hasNonEmptySelection() || isInteractiveTouchTarget(e.target)) {
              resetTap();
              return;
            }
            const touch = e.touches[0];
            if (!touch) {
              resetTap();
              return;
            }
            tapStart = toHostPoint(touch);
            tapCancelled = false;
          };
          const handleIframeTouchMove = (rawEvent: KeyEventLike) => {
            const e = rawEvent as unknown as TouchEventLike;
            if (e.touches && e.touches.length > 1) {
              tapCancelled = true;
              tapStart = null;
            }
          };
          const handleIframeTouchCancel = () => {
            resetTap();
          };
          const handleIframeTouchEnd = (rawEvent: KeyEventLike) => {
            const e = rawEvent as unknown as TouchEventLike;
            if (tapCancelled || !tapStart) {
              resetTap();
              return;
            }
            if ((e.touches?.length ?? 0) > 0 || e.changedTouches?.length !== 1) {
              resetTap();
              return;
            }
            if (hasNonEmptySelection()) {
              resetTap();
              return;
            }
            const touch = e.changedTouches[0];
            if (!touch) {
              resetTap();
              return;
            }
            const end = toHostPoint(touch);
            const start = tapStart;
            resetTap();
            if (
              Math.abs(end.x - start.x) > TAP_MAX_MOVE_PX ||
              Math.abs(end.y - start.y) > TAP_MAX_MOVE_PX
            ) {
              return;
            }
            const win = (globalThis as { window?: GlobalWindowLike }).window;
            if (!win || typeof win.dispatchEvent !== "function") {
              return;
            }
            const detail = {
              startX: start.x,
              startY: start.y,
              endX: end.x,
              endY: end.y,
            };
            const evt =
              typeof win.CustomEvent === "function"
                ? new win.CustomEvent("lector-reader-iframe-touch", { detail })
                : null;
            if (evt) {
              win.dispatchEvent(evt);
            }
          };
          doc.addEventListener("touchstart", handleIframeTouchStart, { passive: true });
          doc.addEventListener("touchmove", handleIframeTouchMove, { passive: true });
          doc.addEventListener("touchcancel", handleIframeTouchCancel, { passive: true });
          doc.addEventListener("touchend", handleIframeTouchEnd, { passive: true });

          const findReferenceAnchor = (target: unknown) => {
            const el = target as {
              closest?: (selector: string) => {
                getAttribute(name: string): string | null;
                getBoundingClientRect?(): DomRectLike;
                textContent?: string | null;
                parentElement?: { tagName?: string } | null;
                querySelector?(selector: string): unknown;
                className?: string;
                closest?(selector: string): unknown;
              } | null;
            } | null;
            return el?.closest?.("a[href]") ?? null;
          };

          const handleReferenceClick = (e: KeyEventLike) => {
            if (gen !== this.openGeneration || !this.archive) {
              return;
            }
            const sel = doc.getSelection?.();
            if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
              return;
            }
            const anchorEl = findReferenceAnchor(e.target);
            if (!anchorEl) {
              return;
            }
            const rawHref = anchorEl.getAttribute("href");
            if (!rawHref) {
              return;
            }
            const isSup =
              Boolean(anchorEl.closest?.("sup")) ||
              anchorEl.parentElement?.tagName?.toUpperCase() === "SUP" ||
              Boolean(anchorEl.querySelector?.("sup"));
            const detection = detectEpubReferenceLink({
              href: rawHref,
              epubType: anchorEl.getAttribute("epub:type"),
              role: anchorEl.getAttribute("role"),
              rel: anchorEl.getAttribute("rel"),
              className: anchorEl.getAttribute("class") ?? anchorEl.className ?? null,
              text: anchorEl.textContent,
              isSuperscript: isSup,
            });
            if (!detection.isReference) {
              return;
            }
            e.preventDefault();
            (e as unknown as { stopPropagation?: () => void }).stopPropagation?.();

            const currentHref = this.archive.spine[sectionIndex]?.href ?? "";
            const { path, fragment } = splitHrefAndFragment(rawHref);
            const targetPath = path ? resolveRelativeEpubPath(currentHref, path) : currentHref;
            const targetHref = fragment ? `${targetPath}#${fragment}` : targetPath;
            let snippet = "";
            if (fragment) {
              const maybeGetById = (
                doc as unknown as {
                  getElementById?: (id: string) => { textContent?: string | null } | null;
                }
              ).getElementById;
              if (!path && typeof maybeGetById === "function") {
                const targetEl = maybeGetById.call(doc, fragment);
                if (targetEl?.textContent) {
                  snippet = normalizeEpubSnippet(targetEl.textContent);
                }
              }
              if (!snippet) {
                const spineItem = this.archive.spine.find(
                  (item) => item.href.toLowerCase() === targetPath.toLowerCase(),
                );
                if (spineItem) {
                  snippet = extractFootnoteSnippetFromHtml(spineItem.sanitizedHtml, fragment);
                }
              }
            }
            const labelText = (anchorEl.textContent ?? "").replace(/\s+/g, " ").trim();
            const label =
              labelText || (fragment ? fragment.replace(/[-_]+/g, " ") : detection.kind);
            const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect?.();
            const rect = anchorEl.getBoundingClientRect
              ? normalizeViewportRect(
                  anchorEl.getBoundingClientRect(),
                  frameRect?.left ?? 0,
                  frameRect?.top ?? 0,
                )
              : undefined;
            const preview: ReaderReferencePreview = {
              id: targetHref || `ref-${sectionIndex}-${label}`,
              label,
              snippet,
              targetHref,
              targetAnchor: {
                format: "epub",
                version: 1,
                payload: {
                  kind: "epub",
                  href: targetHref,
                },
              },
              kind: detection.kind,
              ...(rect !== undefined ? { rect } : {}),
            };
            this.emit({ type: "referenceclick", reference: preview });
          };
          doc.addEventListener("click", handleReferenceClick, true);

          const handleHighlightClick = (e: KeyEventLike) => {
            if (gen !== this.openGeneration) {
              return;
            }
            const sel = doc.getSelection?.();
            if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
              return;
            }
            const mark = findHighlightMark(e.target);
            if (!mark) {
              return;
            }
            const decorationId = mark.getAttribute("data-lector-highlight-id");
            if (!decorationId) {
              return;
            }
            const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect?.();
            const rect = mark.getBoundingClientRect
              ? normalizeViewportRect(
                  mark.getBoundingClientRect(),
                  frameRect?.left ?? 0,
                  frameRect?.top ?? 0,
                )
              : undefined;
            this.emit({
              type: "decorationclick",
              decorationId,
              ...(rect !== undefined ? { rect } : {}),
            });
          };
          doc.addEventListener("click", handleHighlightClick);

          const readSelectionFromDoc = () => {
            if (gen !== this.openGeneration || !this.archive) return;
            this.syncIframeSelection(doc, sectionIndex);
          };
          let selectionTimer: ReturnType<typeof setTimeout> | null = null;
          const scheduleSelectionRead = (delayMs = 0) => {
            if (selectionTimer !== null) {
              clearTimeout(selectionTimer);
            }
            selectionTimer = setTimeout(() => {
              selectionTimer = null;
              readSelectionFromDoc();
            }, delayMs);
          };
          const handleImmediateSelectionEvent = () => scheduleSelectionRead(0);
          const handleSelectionChange = () => scheduleSelectionRead(50);
          const selectionEvents = ["mouseup", "pointerup", "touchend", "keyup"] as const;
          for (const evtName of selectionEvents) {
            doc.addEventListener(
              evtName,
              handleImmediateSelectionEvent as (event: KeyEventLike) => void,
            );
          }
          doc.addEventListener(
            "selectionchange",
            handleSelectionChange as (event: KeyEventLike) => void,
          );
          this.iframeDocCleanups.set(doc, () => {
            doc.removeEventListener?.("keydown", forwardKey);
            doc.removeEventListener?.("pointerdown", forwardOutsidePointerDown, true);
            doc.removeEventListener?.("touchstart", handleIframeTouchStart);
            doc.removeEventListener?.("touchmove", handleIframeTouchMove);
            doc.removeEventListener?.("touchcancel", handleIframeTouchCancel);
            doc.removeEventListener?.("touchend", handleIframeTouchEnd);
            doc.removeEventListener?.("click", handleReferenceClick, true);
            doc.removeEventListener?.("click", handleHighlightClick);
            if (selectionTimer !== null) {
              clearTimeout(selectionTimer);
              selectionTimer = null;
            }
            for (const evtName of selectionEvents) {
              doc.removeEventListener?.(
                evtName,
                handleImmediateSelectionEvent as (event: KeyEventLike) => void,
              );
            }
            doc.removeEventListener?.(
              "selectionchange",
              handleSelectionChange as (event: KeyEventLike) => void,
            );
          });
        };

        paginator.addEventListener?.("relocate", handleRelocate);
        paginator.addEventListener?.("load", handleLoad);
        this.relocateListener = handleRelocate;
        this.loadListener = handleLoad;
        this.paginatorDisposed = false;

        if (typeof paginator.setStyles === "function") {
          const css = buildPresentationCss(this.presentation);
          if (css) this.callPaginatorSetStyles(paginator, css);
        }
        this.container.appendChild(paginator);
        this.suppressRelocate = true;
        try {
          await paginator.open(book);
          if (gen !== this.openGeneration) {
            this.paginatorDisposed = true;
            this.cancelPendingStyleRafs();
            try {
              paginator.destroy?.();
            } catch {
              // Ignore teardown errors on cancelled open.
            }
            if ("remove" in paginator && typeof paginator.remove === "function") {
              (paginator as unknown as { remove(): void }).remove();
            }
            return;
          }
          if (typeof paginator.goTo === "function") {
            await paginator.goTo({ index: 0, anchor: 0 });
          }
        } finally {
          if (gen === this.openGeneration) {
            this.suppressRelocate = false;
          }
        }
        if (gen !== this.openGeneration) {
          return;
        }
        this.foliateView = paginator;
      }

      if (gen !== this.openGeneration) {
        return;
      }
      this.currentLocation = this.buildLocator(0, 0);
      this.emit({ type: "capabilitieschange", capabilities: this._capabilities });
      this.emit({ type: "ready", capabilities: this._capabilities });
      this.emit({ type: "locationchange", locator: this.currentLocation });
    } catch (err) {
      if (gen !== this.openGeneration) {
        return;
      }
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit({ type: "error", error });
      throw error;
    }
  }

  private cancelPendingStyleRafs(): void {
    const g = globalThis as { cancelAnimationFrame?: (id: number) => void };
    if (typeof g.cancelAnimationFrame === "function") {
      for (const id of this.pendingStyleRafIds) {
        g.cancelAnimationFrame(id);
      }
    }
    this.pendingStyleRafIds.clear();
  }

  /**
   * foliate-js@1.0.1 `Paginator.setStyles()` queues an unguarded `requestAnimationFrame`
   * that reads `this.#view.docBackground` without cancelling it in `destroy()`.
   * Intercept rAF IDs only for the synchronous `setStyles()` call so teardown cancels
   * and suppresses stale callbacks before they can throw on a null `#view`.
   */
  private callPaginatorSetStyles(paginator: PaginatorRuntimeLike, css: string): void {
    if (this.paginatorDisposed || !css || typeof paginator.setStyles !== "function") {
      return;
    }
    const g = globalThis as {
      requestAnimationFrame?: ((cb: (time: number) => void) => number) | undefined;
    };
    const origRaf = g.requestAnimationFrame;
    if (typeof origRaf !== "function") {
      paginator.setStyles(css);
      return;
    }
    const gen = this.openGeneration;
    g.requestAnimationFrame = (cb: (time: number) => void) => {
      let id = 0;
      id = origRaf.call(globalThis, (time: number) => {
        this.pendingStyleRafIds.delete(id);
        if (this.paginatorDisposed || gen !== this.openGeneration) {
          return;
        }
        cb(time);
      });
      this.pendingStyleRafIds.add(id);
      return id;
    };
    try {
      paginator.setStyles(css);
    } finally {
      g.requestAnimationFrame = origRaf;
    }
  }

  private cancelReflowProgressSync(): void {
    const g = globalThis as { cancelAnimationFrame?: (id: number) => void };
    if (this.reflowRafId !== null && typeof g.cancelAnimationFrame === "function") {
      g.cancelAnimationFrame(this.reflowRafId);
    }
    this.reflowRafId = null;
  }

  private scheduleReflowProgressSync(): void {
    if (this.suppressRelocate || !this.foliateView?.render || !this.currentLocation) {
      return;
    }
    const g = globalThis as { requestAnimationFrame?: (cb: () => void) => number };
    const gen = this.openGeneration;
    if (typeof g.requestAnimationFrame !== "function") {
      this.foliateView.render();
      return;
    }
    this.cancelReflowProgressSync();
    this.reflowRafId = g.requestAnimationFrame(() => {
      this.reflowRafId = null;
      if (gen !== this.openGeneration || this.suppressRelocate || !this.foliateView?.render) {
        return;
      }
      this.foliateView.render();
    });
  }

  private resolveCurrentSpineIndex(): number {
    if (!this.archive || !this.currentLocation || this.currentLocation.native.kind !== "epub") {
      return 0;
    }
    const href = this.currentLocation.native.href;
    if (!href) {
      return 0;
    }
    const idx = this.archive.spine.findIndex((item) => item.href === href);
    return Math.max(idx, 0);
  }

  private extractIframeContext(
    doc: IframeDocLike,
    range: DomRangeLike,
    sectionIndex: number,
    selectedText: string,
  ): { prefix?: string | undefined; suffix?: string | undefined } {
    const blockTags = new Set([
      "P",
      "DIV",
      "LI",
      "BLOCKQUOTE",
      "SECTION",
      "ARTICLE",
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
      "BODY",
    ]);
    let node: DomNodeLike | null | undefined = range.commonAncestorContainer;
    while (node && !(node.tagName && blockTags.has(node.tagName.toUpperCase()))) {
      node = node.parentElement ?? node.parentNode ?? null;
    }
    const scope = node ?? doc.body ?? null;
    if (
      scope &&
      typeof doc.createRange === "function" &&
      range.startContainer &&
      range.endContainer &&
      typeof range.startOffset === "number" &&
      typeof range.endOffset === "number"
    ) {
      try {
        const beforeRange = doc.createRange();
        beforeRange.selectNodeContents?.(scope);
        beforeRange.setEnd?.(range.startContainer, range.startOffset);
        const afterRange = doc.createRange();
        afterRange.selectNodeContents?.(scope);
        afterRange.setStart?.(range.endContainer, range.endOffset);
        return extractSelectionContextFromDomText(
          beforeRange.toString(),
          afterRange.toString(),
          DEFAULT_SELECTION_CONTEXT_CHARS,
        );
      } catch {
        // Fall through to plainText lookup.
      }
    }
    const plainText = this.archive?.spine[sectionIndex]?.plainText ?? "";
    const pos = plainText.indexOf(selectedText);
    if (pos >= 0) {
      return extractSurroundingContext(
        plainText,
        pos,
        pos + selectedText.length,
        DEFAULT_SELECTION_CONTEXT_CHARS,
      );
    }
    return {};
  }

  private syncIframeSelection(doc: IframeDocLike, sectionIndex: number): void {
    const sel = doc.getSelection?.();
    if (!sel || sel.isCollapsed || (sel.rangeCount ?? 0) === 0) {
      if (this.currentSelection !== null) {
        this.currentSelection = null;
        this.emit({ type: "selectionchange", selection: null });
      }
      return;
    }
    const text = sel.toString().trim();
    if (text === "") {
      if (this.currentSelection !== null) {
        this.currentSelection = null;
        this.emit({ type: "selectionchange", selection: null });
      }
      return;
    }
    const range = sel.getRangeAt?.(0);
    const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect?.();
    const rect = range?.getBoundingClientRect
      ? normalizeViewportRect(
          range.getBoundingClientRect(),
          frameRect?.left ?? 0,
          frameRect?.top ?? 0,
        )
      : undefined;
    const context = range ? this.extractIframeContext(doc, range, sectionIndex, text) : {};
    const baseLocator = this.currentLocation ?? this.buildLocator(sectionIndex, 0);
    const quote = {
      exact: text,
      ...(context.prefix !== undefined ? { prefix: context.prefix } : {}),
      ...(context.suffix !== undefined ? { suffix: context.suffix } : {}),
    };
    const native: EpubAnchorPayload =
      baseLocator.native.kind === "epub"
        ? { ...baseLocator.native, textQuote: quote }
        : { kind: "epub", progression: baseLocator.progression, textQuote: quote };
    const locator: ReaderLocator = {
      ...baseLocator,
      native,
      quote,
    };
    const selection: ReaderSelection = {
      locator,
      text,
      ...(context.prefix !== undefined ? { prefix: context.prefix } : {}),
      ...(context.suffix !== undefined ? { suffix: context.suffix } : {}),
      ...(rect !== undefined ? { rect } : {}),
    };
    this.currentSelection = selection;
    this.emit({ type: "selectionchange", selection });
  }

  async close(): Promise<void> {
    this.openGeneration += 1;
    this.paginatorDisposed = true;
    this.lastVisibleRange = null;
    this.cancelPendingStyleRafs();
    this.cancelReflowProgressSync();
    for (const cleanup of this.iframeDocCleanups.values()) {
      cleanup();
    }
    this.iframeDocCleanups.clear();
    if (this.foliateView) {
      if (this.relocateListener && this.foliateView.removeEventListener) {
        this.foliateView.removeEventListener("relocate", this.relocateListener);
      }
      if (this.loadListener && this.foliateView.removeEventListener) {
        this.foliateView.removeEventListener("load", this.loadListener);
      }
      this.relocateListener = null;
      this.loadListener = null;
      try {
        this.foliateView.destroy?.();
      } catch {
        // Ignore foliate-js destroy error when view was not yet initialized.
      }
      if ("remove" in this.foliateView && typeof this.foliateView.remove === "function") {
        (this.foliateView as unknown as { remove(): void }).remove();
      }
      this.foliateView = null;
      this.lastPaginatorAttrs = null;
    }
    try {
      if (this.foliateBook) {
        this.foliateBook.destroy?.();
      }
    } catch {
      // Ignore foliate-js book destroy errors so archive/state cleanup always runs.
    } finally {
      this.foliateBook = null;
      if (this.archive) {
        this.archive.revokeAll();
        this.archive = null;
      }
      this.registeredFonts.clear();
      this.loadedFontsByDoc = new WeakMap();
      this.metricsIndex = null;
      this.currentSpineIndex = 0;
      this.currentLocalProgression = 0;
      this.currentLocation = null;
      this.currentSelection = null;
      this.decorations = [];
      this._capabilities = { ...epubCapabilities };
    }
  }

  async goTo(anchor: ReaderAnchor): Promise<void> {
    if (!this.archive) {
      throw new Error("Cannot navigate: EPUB is not open");
    }
    if (anchor.format !== "epub" || anchor.payload.kind !== "epub") {
      throw new Error(`Invalid anchor format for EPUB engine: ${anchor.format}`);
    }

    const payload = anchor.payload;
    let targetIndex = -1;
    let localProg = 0;

    if (payload.href) {
      const { path } = splitHrefAndFragment(payload.href);
      targetIndex = this.archive.spine.findIndex(
        (item) => item.href.toLowerCase() === path.toLowerCase(),
      );
      if (targetIndex >= 0 && payload.progression !== undefined) {
        const scaled = clampUnit(payload.progression) * this.archive.spine.length;
        const derived = scaled - targetIndex;
        if (derived >= 0 && derived <= 1) {
          localProg = clampUnit(derived);
        }
      }
    }

    if (targetIndex < 0 && payload.textQuote?.exact) {
      const needle = payload.textQuote.exact.toLowerCase();
      for (let i = 0; i < this.archive.spine.length; i += 1) {
        const text = this.archive.spine[i]?.plainText ?? "";
        const pos = text.toLowerCase().indexOf(needle);
        if (pos >= 0) {
          targetIndex = i;
          localProg = text.length > 0 ? pos / text.length : 0;
          break;
        }
      }
    }

    if (targetIndex < 0 && payload.progression !== undefined) {
      const globalProg = clampUnit(payload.progression);
      const scaled = globalProg * this.archive.spine.length;
      targetIndex = Math.min(this.archive.spine.length - 1, Math.floor(scaled));
      localProg = clampUnit(scaled - targetIndex);
    }

    if (targetIndex < 0) {
      targetIndex = 0;
    }

    this.currentLocation = this.buildLocator(targetIndex, localProg, payload.cfi);

    if (this.foliateView?.goTo) {
      this.suppressRelocate = true;
      try {
        const hasFragment = Boolean(payload.href && splitHrefAndFragment(payload.href).fragment);
        const target = payload.cfi
          ? payload.cfi
          : hasFragment && payload.href
            ? payload.href
            : { index: targetIndex, anchor: localProg };
        await this.foliateView.goTo(target);
        const actual = this.foliateView.lastLocation;
        if (actual && typeof actual.index === "number") {
          const frac = resolveFractionFromDetail(actual);
          this.currentLocation = this.buildLocator(actual.index, frac, actual.cfi ?? payload.cfi);
        }
      } finally {
        this.suppressRelocate = false;
      }
    }

    this.emit({ type: "locationchange", locator: this.currentLocation });
  }

  async stepPage(delta: -1 | 1): Promise<void> {
    if (!this.archive) {
      return;
    }
    if (this.foliateView) {
      if (delta === 1 && typeof this.foliateView.next === "function") {
        await this.foliateView.next();
        return;
      }
      if (delta === -1 && typeof this.foliateView.prev === "function") {
        await this.foliateView.prev();
        return;
      }
    }
    // Headless / test fallback when no live Paginator is attached
    const currentIdx = this.currentLocation
      ? Math.max(
          0,
          this.archive.spine.findIndex(
            (item) =>
              this.currentLocation?.native.kind === "epub" &&
              item.href === this.currentLocation.native.href,
          ),
        )
      : 0;
    const nextIdx = Math.max(0, Math.min(this.archive.spine.length - 1, currentIdx + delta));
    if (nextIdx !== currentIdx) {
      this.currentLocation = this.buildLocator(nextIdx, 0);
      this.emit({ type: "locationchange", locator: this.currentLocation });
    }
  }

  async getCurrentLocation(): Promise<ReaderLocator | null> {
    return this.currentLocation;
  }

  async getProgress(): Promise<number | null> {
    return this.currentLocation ? this.currentLocation.progression : null;
  }

  async getToc(): Promise<readonly TocItem[]> {
    if (!this.archive) return [];
    return mapTocEntries(this.archive.toc);
  }

  async getSelection(): Promise<ReaderSelection | null> {
    return this.currentSelection;
  }

  private syncPaginatorAttrs(): void {
    if (!this.foliateView?.setAttribute) {
      return;
    }
    const next = resolvePaginatorLayoutAttrs(this.presentation);
    const prev = this.lastPaginatorAttrs;
    if (!prev || prev.flow !== next.flow) {
      this.foliateView.setAttribute("flow", next.flow);
    }
    if (!prev || prev.maxColumnCount !== next.maxColumnCount) {
      this.foliateView.setAttribute("max-column-count", next.maxColumnCount);
    }
    if (!prev || prev.margin !== next.margin) {
      this.foliateView.setAttribute("margin", next.margin);
    }
    if (!prev || prev.gap !== next.gap) {
      this.foliateView.setAttribute("gap", next.gap);
    }
    if (!prev || prev.maxInlineSize !== next.maxInlineSize) {
      this.foliateView.setAttribute("max-inline-size", next.maxInlineSize);
    }
    this.lastPaginatorAttrs = next;
  }

  async applyPresentation(settings: ReaderPresentationSettings): Promise<void> {
    const prev = this.presentation;
    const adapted = adaptPresentationForColumnChange(prev, settings);
    const layout: ReaderLayoutMode = adapted.layout ?? "paginated";
    const columnCount: ReaderColumnCount = adapted.columnCount ?? 2;
    this.presentation = {
      ...adapted,
      layout,
      columnCount,
    };
    const reflowChanged =
      prev.layout !== this.presentation.layout ||
      prev.columnCount !== this.presentation.columnCount ||
      prev.fontFamily !== this.presentation.fontFamily ||
      prev.fontSize !== this.presentation.fontSize ||
      prev.lineHeight !== this.presentation.lineHeight ||
      prev.margins !== this.presentation.margins ||
      prev.measureCh !== this.presentation.measureCh ||
      prev.letterSpacing !== this.presentation.letterSpacing ||
      prev.textAlign !== this.presentation.textAlign;

    // Apply CSS styles BEFORE paginator attribute reflow so columnize/expand
    // measures the updated typography immediately instead of stale metrics.
    if (this.foliateView?.setStyles) {
      const css = buildPresentationCss(this.presentation);
      if (css) this.callPaginatorSetStyles(this.foliateView, css);
    }
    this.syncPaginatorAttrs();
    if (reflowChanged || prev.theme !== this.presentation.theme) {
      this.syncDecorationsToOpenDocs();
    }
    if (reflowChanged) {
      this.scheduleReflowProgressSync();
    }
  }

  private applyDecorationsToDoc(doc: IframeDocLike, sectionIndex?: number): void {
    const body = doc.body as unknown as Parameters<typeof applyHighlightMarksToRoot>[0] | null;
    if (!body) {
      return;
    }
    const palette = resolveReaderTheme(this.presentation.theme);
    const chapterHref =
      sectionIndex !== undefined ? this.archive?.spine[sectionIndex]?.href : undefined;
    const filtered = this.decorations.filter((dec) => {
      if (dec.anchor.payload.kind !== "epub") {
        return false;
      }
      if (!chapterHref || !dec.anchor.payload.href) {
        return true;
      }
      const { path } = splitHrefAndFragment(dec.anchor.payload.href);
      return path.toLowerCase() === chapterHref.toLowerCase();
    });
    applyHighlightMarksToRoot(body, filtered, palette.isDark);
  }

  private syncDecorationsToOpenDocs(): void {
    if (!this.foliateView) {
      return;
    }
    const contents = this.foliateView.getContents?.();
    if (contents && contents.length > 0) {
      for (const entry of contents) {
        const doc = entry?.doc as IframeDocLike | null | undefined;
        if (!doc) continue;
        const idx =
          typeof (entry as { index?: number }).index === "number"
            ? (entry as { index?: number }).index
            : this.resolveCurrentSpineIndex();
        this.applyDecorationsToDoc(doc, idx);
      }
      return;
    }
    const iframes = this.foliateView.shadowRoot?.querySelectorAll("iframe");
    if (iframes) {
      for (let i = 0; i < iframes.length; i += 1) {
        const doc = iframes[i]?.contentDocument as IframeDocLike | null | undefined;
        if (doc) {
          this.applyDecorationsToDoc(doc, this.resolveCurrentSpineIndex());
        }
      }
    }
  }

  async applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void> {
    this.decorations = [...decorations];
    this.syncDecorationsToOpenDocs();
  }

  async getReadableContent(): Promise<ReadableReaderContent | null> {
    if (!this.foliateView) {
      return null;
    }
    const targetIndex =
      typeof this.foliateView.lastLocation?.index === "number"
        ? this.foliateView.lastLocation.index
        : this.resolveCurrentSpineIndex();
    const candidateRange = (this.lastVisibleRange ??
      this.foliateView.lastLocation?.range ??
      null) as { readonly startContainer?: { readonly ownerDocument?: unknown } | null } | null;
    const isPaginated = this.presentation.layout !== "scroll";
    const contents = this.foliateView.getContents?.();
    if (contents && contents.length > 0) {
      const entries = contents as ReadonlyArray<{
        readonly doc?: { readonly body?: { readonly textContent?: string | null } | null } | null;
        readonly index?: number;
      }>;
      const ordered = [
        ...entries.filter((e) => e?.index === targetIndex),
        ...entries.filter((e) => e?.index !== targetIndex),
      ];
      for (const entry of ordered) {
        const body = entry?.doc?.body;
        if (body && (body.textContent ?? "").trim() !== "") {
          const matchesDoc =
            candidateRange !== null && candidateRange.startContainer?.ownerDocument === entry.doc;
          return {
            kind: "dom",
            doc: entry.doc,
            root: body,
            ...(matchesDoc ? { visibleStartRange: candidateRange } : {}),
            isPaginated,
          };
        }
      }
    }
    const iframes = this.foliateView.shadowRoot?.querySelectorAll("iframe");
    if (iframes) {
      for (let i = 0; i < iframes.length; i += 1) {
        const doc = iframes[i]?.contentDocument as
          | { readonly body?: { readonly textContent?: string | null } | null }
          | null
          | undefined;
        if (doc?.body && (doc.body.textContent ?? "").trim() !== "") {
          const matchesDoc =
            candidateRange !== null && candidateRange.startContainer?.ownerDocument === doc;
          return {
            kind: "dom",
            doc,
            root: doc.body,
            ...(matchesDoc ? { visibleStartRange: candidateRange } : {}),
            isPaginated,
          };
        }
      }
    }
    return null;
  }

  async revealReadableRange(range: unknown): Promise<void> {
    if (!this.foliateView?.scrollToAnchor || !range || this.presentation.layout === "scroll") {
      return;
    }
    const target = range as {
      compareBoundaryPoints?: (how: number, sourceRange: unknown) => number;
      startContainer?: { readonly ownerDocument?: unknown } | null;
    };
    const visible = this.lastVisibleRange as {
      compareBoundaryPoints?: (how: number, sourceRange: unknown) => number;
      startContainer?: { readonly ownerDocument?: unknown } | null;
      collapsed?: boolean;
    } | null;

    if (
      visible &&
      !visible.collapsed &&
      visible.startContainer?.ownerDocument === target.startContainer?.ownerDocument &&
      typeof target.compareBoundaryPoints === "function" &&
      typeof visible.compareBoundaryPoints === "function"
    ) {
      try {
        // DOM spec: `visible.compareBoundaryPoints(how, target)` compares:
        //   Range.START_TO_END (1): visible.end   vs target.start
        //   Range.END_TO_START (3): visible.start vs target.end
        // Skip scroll if sentence overlaps the currently visible spread.
        const visibleEndsAfterTargetStart = visible.compareBoundaryPoints(1, target) > 0;
        const visibleStartsBeforeTargetEnd = visible.compareBoundaryPoints(3, target) < 0;
        if (visibleEndsAfterTargetStart && visibleStartsBeforeTargetEnd) {
          return;
        }
      } catch {
        // Fall through to reveal range if boundary comparison throws.
      }
    }

    try {
      await this.foliateView.scrollToAnchor(range, false);
    } catch {
      // Ignore detached range scroll errors.
    }
  }

  private async registerStoredFontsInDoc(doc: FontCapableDocumentLike): Promise<boolean> {
    if (!doc.fonts || this.registeredFonts.size === 0) {
      return false;
    }
    const FontFaceCtor =
      doc.defaultView?.FontFace ?? (globalThis as { FontFace?: FontFaceCtorLike }).FontFace;
    if (typeof FontFaceCtor !== "function") {
      return false;
    }
    let loadedKeys = this.loadedFontsByDoc.get(doc);
    if (!loadedKeys) {
      loadedKeys = new Set();
      this.loadedFontsByDoc.set(doc, loadedKeys);
    }
    let loadedAny = false;
    for (const [cacheKey, entry] of this.registeredFonts.entries()) {
      if (loadedKeys.has(cacheKey)) continue;
      try {
        const face = new FontFaceCtor(entry.family, entry.data.slice(0), entry.descriptors);
        await face.load();
        doc.fonts.add(face);
        loadedKeys.add(cacheKey);
        loadedAny = true;
      } catch {
        // Ignore individual font registration failures in restricted docs.
      }
    }
    return loadedAny;
  }

  async registerFontFace(
    family: string,
    data: Blob | ArrayBuffer,
    descriptors?: FontFaceDescriptorsLike,
  ): Promise<void> {
    const safeFamily = sanitizeFontFamily(family);
    if (!safeFamily) {
      throw new Error(`Invalid font family name: ${family}`);
    }
    const rawBuffer = data instanceof Blob ? await data.arrayBuffer() : data;
    const storedBuffer = rawBuffer.slice(0);
    const cacheKey = `${safeFamily}|${descriptors?.weight ?? "400"}|${descriptors?.style ?? "normal"}`;
    this.registeredFonts.set(cacheKey, {
      family: safeFamily,
      data: storedBuffer,
      ...(descriptors !== undefined ? { descriptors } : {}),
    });

    const FontFaceCtor = (globalThis as { FontFace?: FontFaceCtorLike }).FontFace;
    if (typeof FontFaceCtor !== "function") {
      return;
    }
    const docs: FontCapableDocumentLike[] = [];
    const contents = this.foliateView?.getContents?.();
    if (contents) {
      for (const entry of contents) {
        if (entry?.doc) docs.push(entry.doc);
      }
    }
    if (docs.length === 0 && this.foliateView?.shadowRoot) {
      const iframes = this.foliateView.shadowRoot.querySelectorAll("iframe");
      for (let i = 0; i < iframes.length; i += 1) {
        const doc = iframes[i]?.contentDocument;
        if (doc) docs.push(doc);
      }
    }
    let loadedAny = false;
    for (const doc of docs) {
      if (!doc.fonts) continue;
      let loadedKeys = this.loadedFontsByDoc.get(doc);
      if (!loadedKeys) {
        loadedKeys = new Set();
        this.loadedFontsByDoc.set(doc, loadedKeys);
      }
      if (loadedKeys.has(cacheKey)) continue;
      try {
        const DocFontFace = doc.defaultView?.FontFace ?? FontFaceCtor;
        const face = new DocFontFace(safeFamily, storedBuffer.slice(0), descriptors);
        await face.load();
        doc.fonts.add(face);
        loadedKeys.add(cacheKey);
        loadedAny = true;
      } catch {
        // Ignore restricted/detached iframe font load failures.
      }
    }
    if (loadedAny) {
      this.scheduleReflowProgressSync();
    }
  }
}
