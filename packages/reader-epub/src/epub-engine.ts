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
  type ReaderDecoration,
  type ReaderEvent,
  type ReaderLayoutMode,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderSelection,
  type SelectableReaderEngine,
  type TocItem,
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

interface FontCapableDocumentLike {
  readonly fonts?: FontFaceSetLike | undefined;
}

interface ShadowRootLike {
  querySelectorAll(
    selector: string,
  ): ArrayLike<{ readonly contentDocument?: FontCapableDocumentLike | null }>;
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

function buildPresentationCss(settings: ReaderPresentationSettings): string {
  const decls: string[] = [];
  if (settings.theme !== undefined) {
    const palette = resolveReaderTheme(settings.theme);
    decls.push(`color: ${palette.ink};`, `background-color: ${palette.canvas};`);
  }
  const safeFont = sanitizeFontFamily(settings.fontFamily);
  if (safeFont) {
    decls.push(`font-family: "${safeFont}";`);
  }
  if (settings.fontSize !== undefined) {
    decls.push(`font-size: ${settings.fontSize}px;`);
  }
  if (settings.lineHeight !== undefined) {
    decls.push(`line-height: ${settings.lineHeight};`);
  }
  if (settings.margins !== undefined) {
    decls.push(`padding-inline: ${settings.margins}px;`);
  }
  if (settings.measureCh !== undefined) {
    decls.push(`max-width: ${settings.measureCh}ch;`, "margin-inline: auto;");
  }
  if (settings.letterSpacing !== undefined) {
    decls.push(`letter-spacing: ${settings.letterSpacing}em;`);
  }
  if (settings.textAlign === "left" || settings.textAlign === "justify") {
    decls.push(`text-align: ${settings.textAlign};`);
  }
  return decls.length > 0 ? `body { ${decls.join(" ")} }` : "";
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
  private presentation: ReaderPresentationSettings = { layout: "paginated" };
  private readonly listeners = new Set<(event: ReaderEvent) => void>();
  private readonly container: DomContainerLike | undefined;
  private readonly domWindow: unknown;
  private foliateBook: { destroy?(): void } | null = null;
  private foliateView: {
    setStyles?(css: string): void;
    goTo?(target: { index?: number; fraction?: number }): Promise<void>;
    destroy?(): void;
    getContents?(): ReadonlyArray<{ doc?: FontCapableDocumentLike | null }> | undefined;
    shadowRoot?: ShadowRootLike | null;
  } | null = null;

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

    try {
      const archive = await loadValidatedEpubArchive(source, {
        ...(this.domWindow !== undefined ? { domWindow: this.domWindow } : {}),
      });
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
        const book = await new EPUB({
          entries: archive.entries,
          loadText: (name) => archive.loadText(name),
          loadBlob: (name, type) => archive.loadBlob(name, type),
          getSize: (name) => archive.getSize(name),
        }).init();
        if (book.resources) {
          book.resources.allowScript = false;
        }
        this.foliateBook = book;

        const paginator = new Paginator();
        if (typeof paginator.setStyles === "function") {
          const css = buildPresentationCss(this.presentation);
          if (css) paginator.setStyles(css);
        }
        this.container.appendChild(paginator);
        await paginator.open(book);
        this.foliateView = paginator;
      }

      this.currentLocation = this.buildLocator(0, 0);
      this.emit({ type: "capabilitieschange", capabilities: this._capabilities });
      this.emit({ type: "ready", capabilities: this._capabilities });
      this.emit({ type: "locationchange", locator: this.currentLocation });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit({ type: "error", error });
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.foliateView) {
      this.foliateView.destroy?.();
      if ("remove" in this.foliateView && typeof this.foliateView.remove === "function") {
        (this.foliateView as unknown as { remove(): void }).remove();
      }
      this.foliateView = null;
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
      await this.foliateView.goTo({ index: targetIndex, fraction: localProg });
    }

    this.emit({ type: "locationchange", locator: this.currentLocation });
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

  async applyPresentation(settings: ReaderPresentationSettings): Promise<void> {
    const layout: ReaderLayoutMode | undefined =
      settings.layout ?? this.presentation.layout ?? "paginated";
    this.presentation = {
      ...this.presentation,
      ...settings,
      ...(layout !== undefined ? { layout } : {}),
    };
    if (this.foliateView?.setStyles) {
      const css = buildPresentationCss(this.presentation);
      if (css) this.foliateView.setStyles(css);
    }
  }

  async applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void> {
    this.decorations = [...decorations];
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
    const FontFaceCtor = (
      globalThis as {
        FontFace?: new (
          family: string,
          source: string | ArrayBuffer,
          descriptors?: FontFaceDescriptorsLike,
        ) => FontFaceLike;
      }
    ).FontFace;
    if (typeof FontFaceCtor !== "function") {
      return;
    }
    const buffer = data instanceof Blob ? await data.arrayBuffer() : data;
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
    for (const doc of docs) {
      if (!doc.fonts) continue;
      const face = new FontFaceCtor(safeFamily, buffer, descriptors);
      await face.load();
      doc.fonts.add(face);
    }
  }
}
