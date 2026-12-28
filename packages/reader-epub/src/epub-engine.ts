/**
 * @lector/reader-epub — FoliateEpubEngine adapter behind @lector/reader-core contracts.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import {
  type DecoratableReaderEngine,
  type EpubAnchorPayload,
  type NavigableReaderEngine,
  type ReadableBinarySource,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderColumnCount,
  type ReaderDecoration,
  type ReaderEvent,
  type ReaderLayoutMode,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderSelection,
  type SelectableReaderEngine,
  type TocItem,
  adaptPresentationForColumnChange,
  getColumnLayoutScale,
  getEffectiveColumnCount,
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

interface IframeDocLike extends FontCapableDocumentLike {
  addEventListener?(type: string, listener: (event: KeyEventLike) => void): void;
  removeEventListener?(type: string, listener: (event: KeyEventLike) => void): void;
}

interface PaginatorRuntimeLike {
  style?: Record<string, string> | undefined;
  setAttribute?(name: string, value: string): void;
  setStyles?(css: string): void;
  render?(): void;
  open(book: unknown): Promise<void>;
  goTo?(target: { index?: number; anchor?: unknown; fraction?: number }): Promise<void>;
  prev?(distance?: number): Promise<void>;
  next?(distance?: number): Promise<void>;
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
  destroy?(): void;
  getContents?(): ReadonlyArray<{ doc?: FontCapableDocumentLike | null }> | undefined;
  shadowRoot?: ShadowRootLike | null;
}

interface GlobalWindowLike {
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
  dispatchEvent?(event: KeyEventLike): boolean;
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

function buildPresentationCss(settings: ReaderPresentationSettings): string {
  const decls: string[] = [];
  if (settings.theme !== undefined) {
    const palette = resolveReaderTheme(settings.theme);
    decls.push(`color: ${palette.ink};`, `background-color: ${palette.canvas};`);
  }
  const safeFont = sanitizeFontFamily(settings.fontFamily);
  if (safeFont) {
    decls.push(`font-family: "${safeFont}" !important;`);
  }
  if (settings.fontSize !== undefined) {
    decls.push(`font-size: ${settings.fontSize}px;`);
  }
  if (settings.lineHeight !== undefined) {
    decls.push(`line-height: ${settings.lineHeight};`);
  }
  if (settings.letterSpacing !== undefined) {
    decls.push(`letter-spacing: ${settings.letterSpacing}em;`);
  }
  if (settings.textAlign === "left" || settings.textAlign === "justify") {
    decls.push(`text-align: ${settings.textAlign};`);
  }
  const rules: string[] = [];
  if (decls.length > 0) {
    rules.push(`body { ${decls.join(" ")} }`);
  }
  if (safeFont) {
    // Override embedded EPUB stylesheets on common text containers while leaving
    // monospace code/pre elements untouched.
    rules.push(
      `body p, body div, body span, body li, body blockquote, body section, body article, body h1, body h2, body h3, body h4, body h5, body h6 { font-family: "${safeFont}" !important; }`,
    );
  }
  return rules.join(" ");
}

export class FoliateEpubEngine
  implements SelectableReaderEngine, NavigableReaderEngine, DecoratableReaderEngine
{
  readonly format = "epub" as const;

  private _capabilities: ReaderCapabilities = { ...epubCapabilities };
  private archive: ValidatedEpubArchive | null = null;
  private currentLocation: ReaderLocator | null = null;
  private currentSelection: ReaderSelection | null = null;
  private decorations: readonly ReaderDecoration[] = [];
  private presentation: ReaderPresentationSettings = { layout: "paginated", columnCount: 2 };
  private readonly listeners = new Set<(event: ReaderEvent) => void>();
  private readonly container: DomContainerLike | undefined;
  private readonly domWindow: unknown;
  private foliateBook: { destroy?(): void } | null = null;
  private foliateView: PaginatorRuntimeLike | null = null;
  private lastPaginatorAttrs: PaginatorLayoutAttrs | null = null;
  private relocateListener: ((event: Event) => void) | null = null;
  private loadListener: ((event: Event) => void) | null = null;
  private iframeKeydownCleanup: (() => void) | null = null;
  private reflowRafId: number | null = null;
  private readonly registeredFonts = new Map<
    string,
    {
      readonly family: string;
      readonly data: ArrayBuffer;
      readonly descriptors?: FontFaceDescriptorsLike;
    }
  >();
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
          const detail = (
            event as CustomEvent<{
              index?: number;
              fraction?: number;
              size?: number;
              cfi?: string;
            }>
          ).detail;
          if (!detail || typeof detail.index !== "number") return;
          let frac = 0;
          if (typeof detail.fraction === "number" && Number.isFinite(detail.fraction)) {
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
              frac = maxZeroBased > 0 ? clampUnit(pageZeroBased / maxZeroBased) : 0;
            } else {
              frac = clampUnit(detail.fraction);
            }
          }
          this.currentLocation = this.buildLocator(detail.index, frac, detail.cfi);
          this.emit({ type: "locationchange", locator: this.currentLocation });
        };

        const handleLoad = (event: Event) => {
          if (gen !== this.openGeneration) return;
          this.iframeKeydownCleanup?.();
          this.iframeKeydownCleanup = null;
          const detail = (event as CustomEvent<{ doc?: IframeDocLike }>).detail;
          const doc = detail?.doc;
          if (!doc) return;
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
          this.iframeKeydownCleanup = () => {
            doc.removeEventListener?.("keydown", forwardKey);
          };
        };

        paginator.addEventListener?.("relocate", handleRelocate);
        paginator.addEventListener?.("load", handleLoad);
        this.relocateListener = handleRelocate;
        this.loadListener = handleLoad;

        if (typeof paginator.setStyles === "function") {
          const css = buildPresentationCss(this.presentation);
          if (css) paginator.setStyles(css);
        }
        this.container.appendChild(paginator);
        this.suppressRelocate = true;
        try {
          await paginator.open(book);
          if (gen !== this.openGeneration) {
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

  async close(): Promise<void> {
    this.openGeneration += 1;
    this.cancelReflowProgressSync();
    this.iframeKeydownCleanup?.();
    this.iframeKeydownCleanup = null;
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
    if (this.foliateBook) {
      this.foliateBook.destroy?.();
      this.foliateBook = null;
    }
    if (this.archive) {
      this.archive.revokeAll();
      this.archive = null;
    }
    this.currentLocation = null;
    this.currentSelection = null;
    this.decorations = [];
    this._capabilities = { ...epubCapabilities };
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
        await this.foliateView.goTo({ index: targetIndex, anchor: localProg });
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
      if (css) this.foliateView.setStyles(css);
    }
    this.syncPaginatorAttrs();
    if (reflowChanged) {
      this.scheduleReflowProgressSync();
    }
  }

  async applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void> {
    this.decorations = [...decorations];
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
    let loadedAny = false;
    for (const entry of this.registeredFonts.values()) {
      try {
        const face = new FontFaceCtor(entry.family, entry.data.slice(0), entry.descriptors);
        await face.load();
        doc.fonts.add(face);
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
      const DocFontFace = doc.defaultView?.FontFace ?? FontFaceCtor;
      const face = new DocFontFace(safeFamily, storedBuffer.slice(0), descriptors);
      await face.load();
      doc.fonts.add(face);
      loadedAny = true;
    }
    if (loadedAny) {
      this.scheduleReflowProgressSync();
    }
  }
}
