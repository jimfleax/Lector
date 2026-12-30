/**
 * PDF.js display-layer reader engine adapter implementing @lector/reader-core contracts.
 *
 * Security invariants (ADR 0010):
 * - Local bundled workerSrc required; external http(s)/CDN worker URLs rejected.
 * - Passes `isEvalSupported: false`, `disableAutoFetch: true`, `enableXfa: false`.
 * - Never auto-launches external links, PDF JavaScript actions, or embedded files.
 * - Enforces page-count and canvas-dimension safety bounds.
 * - Zero `node:*`, electron, mongoose, hono, or persistence imports.
 */
import {
  type BookMetricsIndex,
  type MetricsCapableReaderEngine,
  type NavigableReaderEngine,
  type PdfAnchorPayload,
  type PdfZoomMode,
  type PositionMetrics,
  type ReadableBinarySource,
  type ReadableContentReaderEngine,
  type ReadableReaderContent,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderEngine,
  type ReaderEvent,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderReferenceKind,
  type ReaderReferencePreview,
  type ReaderSelection,
  type SelectableReaderEngine,
  type SelectionViewportRect,
  type TocItem,
  type ZoomableReaderEngine,
  buildBookMetricsIndex,
  resolvePositionMetrics,
} from "@lector/reader-core";
import {
  type NormalizedRect,
  type PdfCropBox,
  type PdfPageGeometry,
  normalizeRotation,
} from "./coordinates.js";

export const DEFAULT_MAX_PAGE_COUNT = 5000;
export const DEFAULT_MAX_CANVAS_DIMENSION = 4096;
export const DEFAULT_MAX_CANVAS_AREA = 12_582_912;
export const MIN_ZOOM_SCALE = 0.25;
export const MAX_ZOOM_SCALE = 5.0;

export interface PdfTextItemLike {
  readonly str: string;
}

export interface PdfTextContentLike {
  readonly items: ReadonlyArray<PdfTextItemLike | Record<string, unknown>>;
}

export interface PdfOutlineNodeLike {
  readonly title: string;
  readonly dest?: unknown;
  readonly items?: readonly PdfOutlineNodeLike[] | undefined;
}

export interface PdfViewportLike {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly rotation: number;
  readonly viewBox?: readonly [number, number, number, number] | undefined;
}

export interface PdfRenderTaskLike {
  readonly promise: Promise<void>;
  cancel(): void;
}

export interface PdfCanvasLike {
  width: number;
  height: number;
  style?: { width: string; height: string } | undefined;
  getContext(contextId: "2d"): unknown;
}

export interface PdfLinkAnnotationLike {
  readonly id?: string | undefined;
  readonly subtype?: string | undefined;
  readonly dest?: unknown;
  readonly url?: string | undefined;
  readonly title?: string | undefined;
  readonly contents?: string | undefined;
  readonly contentsObj?: { readonly str?: string | undefined } | undefined;
  readonly rect?: readonly [number, number, number, number] | undefined;
}

export interface PdfPageLike {
  readonly pageNumber?: number | undefined;
  readonly rotate?: number | undefined;
  readonly view?: readonly [number, number, number, number] | undefined;
  getViewport(params: { scale: number; rotation?: number | undefined }): PdfViewportLike;
  getTextContent(): Promise<PdfTextContentLike>;
  getAnnotations?(): Promise<readonly PdfLinkAnnotationLike[]>;
  render?(params: Record<string, unknown>): PdfRenderTaskLike;
  cleanup?(): void;
}

export interface PdfDocumentLike {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  getOutline(): Promise<readonly PdfOutlineNodeLike[] | null>;
  getDestination?(id: string): Promise<readonly unknown[] | null>;
  getPageIndex?(ref: unknown): Promise<number>;
  destroy?(): Promise<void>;
}

export interface PdfLoadingTaskLike {
  readonly promise: Promise<PdfDocumentLike>;
  destroy?(): Promise<void>;
}

export interface PdfjsModuleLike {
  GlobalWorkerOptions?: { workerSrc: string } | undefined;
  getDocument(params: Record<string, unknown>): PdfLoadingTaskLike;
}

export interface PdfReaderEngineOptions {
  /** Local worker URL (relative, blob:, data:, or explicit same-origin Vite bundled URL). */
  readonly workerSrc: string;
  /** Optional injectable PDF.js module loader for testing or custom bundlers. */
  readonly pdfjsLoader?: (() => Promise<PdfjsModuleLike>) | undefined;
  /** Optional explicit origin used to permit same-origin http(s) worker URLs. */
  readonly sameOrigin?: string | undefined;
  readonly maxPageCount?: number | undefined;
  readonly maxCanvasDimension?: number | undefined;
  readonly maxCanvasArea?: number | undefined;
  readonly initialZoom?: PdfZoomMode | undefined;
}

export interface PdfWorkerUrlOptions {
  readonly sameOrigin?: string | undefined;
}

export interface PdfSelectionInput {
  readonly text: string;
  readonly rects?: readonly NormalizedRect[] | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly rect?: SelectionViewportRect | undefined;
}

export interface PdfContainerSize {
  readonly width: number;
  readonly height: number;
}

function resolveRuntimeOrigin(explicitOrigin?: string): string | null {
  if (explicitOrigin && explicitOrigin !== "null") {
    try {
      const parsed = new URL(explicitOrigin);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      return null;
    }
  }
  const maybeLocation = (globalThis as { location?: { origin?: string } }).location;
  const origin = maybeLocation?.origin;
  if (typeof origin === "string" && origin.length > 0 && origin !== "null") {
    return origin;
  }
  return null;
}

/**
 * Validates that a PDF.js workerSrc points to a local/bundled asset and never
 * loads from an external CDN or dangerous URL scheme.
 */
export function assertLocalWorkerUrl(workerSrc: string, options?: PdfWorkerUrlOptions): string {
  const trimmed = workerSrc.trim();
  if (trimmed.length === 0) {
    throw new Error("PDF workerSrc must be a non-empty local asset URL.");
  }

  // Reject protocol-relative URLs (e.g. //cdn.example.com/pdf.worker.mjs).
  if (trimmed.startsWith("//")) {
    throw new Error(`Rejected external protocol-relative PDF worker URL: ${trimmed}`);
  }

  // Allow relative paths (Vite base paths, ./, ../, /assets/...).
  if (trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return trimmed;
  }

  // Allow explicit safe local inline/blob schemes.
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("blob:") || lower.startsWith("data:")) {
    return trimmed;
  }

  // Reject any URL with an explicit scheme unless it is same-origin http(s).
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid PDF worker URL: ${trimmed}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Rejected disallowed PDF worker URL scheme: ${parsed.protocol}`);
    }
    const allowedOrigin = resolveRuntimeOrigin(options?.sameOrigin);
    if (!allowedOrigin || parsed.origin !== allowedOrigin) {
      throw new Error(`Rejected external PDF worker URL (CDN workers forbidden): ${trimmed}`);
    }
    return trimmed;
  }

  // Plain relative path without leading dot/slash (e.g. "assets/pdf.worker.min.mjs").
  return trimmed;
}

function defaultPdfjsLoader(): Promise<PdfjsModuleLike> {
  return import("pdfjs-dist") as unknown as Promise<PdfjsModuleLike>;
}

function isTextItemWithStr(item: unknown): item is PdfTextItemLike {
  return (
    typeof item === "object" &&
    item !== null &&
    "str" in item &&
    typeof (item as { str: unknown }).str === "string"
  );
}

function viewBoxToCropBox(view?: readonly [number, number, number, number]): PdfCropBox {
  if (!view || view.length < 4) {
    return { x: 0, y: 0, width: 612, height: 792 };
  }
  const minX = Math.min(view[0], view[2]);
  const minY = Math.min(view[1], view[3]);
  const maxX = Math.max(view[0], view[2]);
  const maxY = Math.max(view[1], view[3]);
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function validateZoomMode(zoom: PdfZoomMode): PdfZoomMode {
  if (zoom.mode === "custom") {
    if (
      !Number.isFinite(zoom.scale) ||
      zoom.scale < MIN_ZOOM_SCALE ||
      zoom.scale > MAX_ZOOM_SCALE
    ) {
      throw new RangeError(
        `PDF zoom scale must be between ${MIN_ZOOM_SCALE} and ${MAX_ZOOM_SCALE}, got ${zoom.scale}`,
      );
    }
    return { mode: "custom", scale: zoom.scale };
  }
  return { mode: zoom.mode };
}

function isRenderingCancelledError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "RenderingCancelledException"
  );
}

const PDF_MAX_SNIPPET_LENGTH = 480;
const PDF_DEST_REF_RE =
  /(?:footnote|endnote|noteref|fnref|cite|biblio|bibref|note|fn|en|edn|ftn|ref)[-_.:]?\d+/i;
const PDF_SHORT_TEXT_REF_RE = /^\[?(?:\d{1,4}|[a-z]{1,2}|[ivxlcdm]{1,5}|[*†‡§¶#]+)\]?$/i;

export function detectPdfReferenceAnnotation(input: {
  readonly dest?: unknown;
  readonly url?: string | undefined;
  readonly linkText?: string | undefined;
  readonly rect?: readonly [number, number, number, number] | undefined;
}): { readonly isReference: boolean; readonly kind: ReaderReferenceKind } {
  const destStr = typeof input.dest === "string" ? input.dest.trim() : "";
  const urlStr = typeof input.url === "string" ? input.url.trim() : "";
  const linkText = (input.linkText ?? "").trim();
  const isInternalUrl = urlStr.startsWith("#") && urlStr.length > 1;
  const candidate = destStr || (isInternalUrl ? urlStr.slice(1) : "");

  if (candidate && /backlink|reverse/i.test(candidate)) {
    return { isReference: true, kind: "backlink" };
  }
  if (candidate && /(?:bib|cite)/i.test(candidate)) {
    return { isReference: true, kind: "citation" };
  }
  if (candidate && /(?:endnote|edn|en[-_.]?\d)/i.test(candidate)) {
    return { isReference: true, kind: "endnote" };
  }
  if (candidate && PDF_DEST_REF_RE.test(candidate)) {
    return { isReference: true, kind: "footnote" };
  }
  if (input.dest || isInternalUrl) {
    if (linkText.length > 0 && linkText.length <= 8 && PDF_SHORT_TEXT_REF_RE.test(linkText)) {
      return { isReference: true, kind: "footnote" };
    }
    if (input.rect && input.rect.length >= 4) {
      const w = Math.abs(input.rect[2] - input.rect[0]);
      const h = Math.abs(input.rect[3] - input.rect[1]);
      if (w > 0 && h > 0 && w <= 24 && h <= 16) {
        return { isReference: true, kind: "footnote" };
      }
    }
  }
  return { isReference: false, kind: "reference" };
}

function truncatePdfSnippet(raw: string, maxLength = PDF_MAX_SNIPPET_LENGTH): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  const sliced = normalized.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

function clampPage(page: number, numPages: number): number {
  if (numPages <= 0) return 1;
  const rounded = Math.round(page);
  if (!Number.isFinite(rounded) || rounded < 1) return 1;
  if (rounded > numPages) return numPages;
  return rounded;
}

export class PdfReaderEngine
  implements
    ReaderEngine,
    SelectableReaderEngine,
    NavigableReaderEngine,
    ZoomableReaderEngine,
    MetricsCapableReaderEngine,
    ReadableContentReaderEngine
{
  readonly format = "pdf" as const;

  private readonly workerSrc: string;
  private readonly pdfjsLoader: () => Promise<PdfjsModuleLike>;
  private readonly maxPageCount: number;
  private readonly maxCanvasDimension: number;
  private readonly maxCanvasArea: number;

  private doc: PdfDocumentLike | null = null;
  private metricsIndex: BookMetricsIndex | null = null;
  private loadingTask: PdfLoadingTaskLike | null = null;
  private activeRenderTask: PdfRenderTaskLike | null = null;
  private openGeneration = 0;
  private renderGeneration = 0;
  private numPages = 0;
  private currentPage = 1;
  private zoom: PdfZoomMode;
  private presentation: ReaderPresentationSettings = {};
  private toc: readonly TocItem[] = [];
  private currentSelection: ReaderSelection | null = null;
  private listeners = new Set<(event: ReaderEvent) => void>();

  private currentCapabilities: ReaderCapabilities = {
    reflowable: false,
    pagination: true,
    fontAdjustment: false,
    themeAdjustment: true,
    textSelection: true,
    zoom: true,
    toc: false,
  };

  constructor(options: PdfReaderEngineOptions) {
    this.workerSrc = assertLocalWorkerUrl(options.workerSrc, {
      sameOrigin: options.sameOrigin,
    });
    this.pdfjsLoader = options.pdfjsLoader ?? defaultPdfjsLoader;
    this.maxPageCount = options.maxPageCount ?? DEFAULT_MAX_PAGE_COUNT;
    this.maxCanvasDimension = options.maxCanvasDimension ?? DEFAULT_MAX_CANVAS_DIMENSION;
    this.maxCanvasArea = options.maxCanvasArea ?? DEFAULT_MAX_CANVAS_AREA;
    this.zoom = options.initialZoom ? validateZoomMode(options.initialZoom) : { mode: "fit-width" };
  }

  get capabilities(): ReaderCapabilities {
    return this.currentCapabilities;
  }

  getPageCount(): number {
    return this.numPages;
  }

  getCurrentPage(): number {
    return this.currentPage;
  }

  getZoom(): PdfZoomMode {
    return this.zoom;
  }

  getPresentation(): ReaderPresentationSettings {
    return this.presentation;
  }

  getMetricsIndex(): BookMetricsIndex | null {
    return this.metricsIndex;
  }

  getPositionMetrics(locator: ReaderLocator): PositionMetrics | null {
    if (!this.metricsIndex || locator.native.kind !== "pdf") {
      return null;
    }
    const page = clampPage(locator.native.page, this.numPages);
    const localProgression =
      this.numPages <= 1 ? 1 : Math.min(1, Math.max(0, (page - 1) / (this.numPages - 1)));
    return resolvePositionMetrics(this.metricsIndex, {
      sectionIndex: 0,
      localProgression,
      page,
    });
  }

  subscribe(listener: (event: ReaderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async open(source: ReadableBinarySource): Promise<void> {
    const generation = ++this.openGeneration;
    await this.closeResources();

    const data = await source.readAll();
    if (generation !== this.openGeneration) return;

    const pdfjs = await this.pdfjsLoader();
    if (generation !== this.openGeneration) return;

    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = this.workerSrc;
    }

    const loadingTask = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      disableAutoFetch: true,
      enableXfa: false,
      stopAtErrors: true,
      useSystemFonts: false,
    });
    this.loadingTask = loadingTask;

    let doc: PdfDocumentLike;
    try {
      doc = await loadingTask.promise;
    } catch (error) {
      if (generation === this.openGeneration) {
        await this.closeResources();
        throw error;
      }
      await loadingTask.destroy?.().catch(() => {});
      return;
    }

    if (generation !== this.openGeneration) {
      await doc.destroy?.().catch(() => {});
      await loadingTask.destroy?.().catch(() => {});
      return;
    }

    if (!Number.isInteger(doc.numPages) || doc.numPages <= 0 || doc.numPages > this.maxPageCount) {
      if (typeof doc.destroy === "function") {
        await doc.destroy().catch(() => {});
      }
      if (generation === this.openGeneration) {
        await this.closeResources();
      } else {
        await loadingTask.destroy?.().catch(() => {});
      }
      throw new RangeError(
        `PDF page count (${doc.numPages}) outside safety bound [1, ${this.maxPageCount}].`,
      );
    }

    this.doc = doc;
    this.numPages = doc.numPages;
    this.metricsIndex = buildBookMetricsIndex(
      [{ id: "pdf-document", byteLength: data.byteLength, wordCount: 0 }],
      undefined,
      { totalPages: doc.numPages },
    );
    this.currentPage = 1;
    this.currentSelection = null;

    const toc = await this.extractOutlineSafely(doc);
    if (generation !== this.openGeneration) return;
    const hasTextOnFirstPage = await this.inspectPageHasText(doc, 1);
    if (generation !== this.openGeneration) return;

    this.toc = toc;
    this.currentCapabilities = {
      reflowable: false,
      pagination: true,
      fontAdjustment: false,
      themeAdjustment: true,
      textSelection: hasTextOnFirstPage,
      zoom: true,
      toc: this.toc.length > 0,
    };

    this.emit({ type: "ready", capabilities: this.currentCapabilities });
    this.emitLocation();
  }

  async close(): Promise<void> {
    this.openGeneration++;
    await this.closeResources();
  }

  private async closeResources(): Promise<void> {
    this.cancelRender();
    const doc = this.doc;
    const task = this.loadingTask;
    this.doc = null;
    this.metricsIndex = null;
    this.loadingTask = null;
    this.numPages = 0;
    this.currentPage = 1;
    this.toc = [];
    this.currentSelection = null;

    if (doc && typeof doc.destroy === "function") {
      await doc.destroy().catch(() => {});
    }
    if (task?.destroy) {
      await task.destroy().catch(() => {});
    }
  }

  async goTo(anchor: ReaderAnchor): Promise<void> {
    const doc = this.requireDoc();
    if (anchor.format !== "pdf" || anchor.payload.kind !== "pdf") {
      throw new Error(
        `PdfReaderEngine cannot navigate to ${anchor.format}/${anchor.payload.kind} anchor.`,
      );
    }

    const nextPage = clampPage(anchor.payload.page, this.numPages);
    this.currentPage = nextPage;
    this.currentSelection = null;

    const hasText = await this.inspectPageHasText(doc, nextPage);
    if (hasText !== this.currentCapabilities.textSelection) {
      this.currentCapabilities = {
        ...this.currentCapabilities,
        textSelection: hasText,
      };
      this.emit({ type: "capabilitieschange", capabilities: this.currentCapabilities });
    }

    this.emitLocation(anchor.payload.rects);
  }

  async getCurrentLocation(): Promise<ReaderLocator | null> {
    if (!this.doc) return null;
    return this.buildLocator(this.currentPage);
  }

  async getProgress(): Promise<number | null> {
    if (!this.doc || this.numPages <= 0) return null;
    if (this.numPages === 1) return 1;
    return Math.min(1, Math.max(0, (this.currentPage - 1) / (this.numPages - 1)));
  }

  async applyPresentation(settings: ReaderPresentationSettings): Promise<void> {
    this.presentation = { ...this.presentation, ...settings };
  }

  async getSelection(): Promise<ReaderSelection | null> {
    if (!this.currentCapabilities.textSelection) return null;
    return this.currentSelection;
  }

  setSelection(input: PdfSelectionInput | null): void {
    if (!input || !this.doc || !this.currentCapabilities.textSelection) {
      this.currentSelection = null;
      this.emit({ type: "selectionchange", selection: null });
      return;
    }
    const quote = {
      exact: input.text,
      ...(input.prefix !== undefined ? { prefix: input.prefix } : {}),
      ...(input.suffix !== undefined ? { suffix: input.suffix } : {}),
    };
    const locator = this.buildLocator(this.currentPage, input.rects, quote);
    const selection: ReaderSelection = {
      locator,
      text: input.text,
      ...(input.prefix !== undefined ? { prefix: input.prefix } : {}),
      ...(input.suffix !== undefined ? { suffix: input.suffix } : {}),
      ...(input.rect !== undefined ? { rect: input.rect } : {}),
    };
    this.currentSelection = selection;
    this.emit({ type: "selectionchange", selection });
  }

  async getToc(): Promise<readonly TocItem[]> {
    return this.toc;
  }

  async setZoom(zoom: PdfZoomMode): Promise<void> {
    this.zoom = validateZoomMode(zoom);
  }

  async getPageGeometry(pageNumber = this.currentPage, scale?: number): Promise<PdfPageGeometry> {
    const doc = this.requireDoc();
    const clampedPage = clampPage(pageNumber, this.numPages);
    const page = await doc.getPage(clampedPage);
    try {
      const effectiveScale = scale ?? (this.zoom.mode === "custom" ? this.zoom.scale : 1);
      const viewport = page.getViewport({ scale: effectiveScale });
      const rawBox = viewport.viewBox ?? page.view;
      const cropBox = viewBoxToCropBox(rawBox);
      const rotation = normalizeRotation(viewport.rotation ?? page.rotate ?? 0);
      return {
        cropBox,
        rotation,
        scale: effectiveScale,
      };
    } finally {
      page.cleanup?.();
    }
  }

  async getPageText(pageNumber = this.currentPage): Promise<string> {
    const doc = this.requireDoc();
    const clampedPage = clampPage(pageNumber, this.numPages);
    const page = await doc.getPage(clampedPage);
    try {
      const content = await page.getTextContent();
      return content.items
        .filter(isTextItemWithStr)
        .map((item) => item.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    } finally {
      page.cleanup?.();
    }
  }

  async pageHasTextLayer(pageNumber = this.currentPage): Promise<boolean> {
    const doc = this.requireDoc();
    return this.inspectPageHasText(doc, clampPage(pageNumber, this.numPages));
  }

  async getReadableContent(): Promise<ReadableReaderContent | null> {
    if (!this.doc) {
      return null;
    }
    const text = await this.getPageText(this.currentPage);
    if (text.trim() === "") {
      return null;
    }
    return { kind: "text", text };
  }

  async resolveReferenceLink(
    pageNumber: number,
    annotation: PdfLinkAnnotationLike,
    viewportRect?: SelectionViewportRect,
  ): Promise<ReaderReferencePreview | null> {
    const doc = this.requireDoc();
    if (annotation.subtype && annotation.subtype !== "Link") {
      return null;
    }
    const linkText = (
      annotation.contentsObj?.str ??
      annotation.contents ??
      annotation.title ??
      ""
    ).trim();
    const detection = detectPdfReferenceAnnotation({
      dest: annotation.dest,
      url: annotation.url,
      linkText,
      rect: annotation.rect,
    });
    if (!detection.isReference) {
      return null;
    }
    const targetPage = await this.resolveDestToPageNumber(doc, annotation.dest);
    const snippet =
      targetPage !== null
        ? truncatePdfSnippet(await this.getPageText(targetPage))
        : truncatePdfSnippet(linkText);
    const destLabel =
      typeof annotation.dest === "string"
        ? annotation.dest.replace(/[-_]+/g, " ").trim()
        : targetPage !== null
          ? `Page ${targetPage}`
          : "";
    const label = linkText || destLabel || detection.kind;
    const id =
      annotation.id ??
      `pdf-ref-${pageNumber}-${typeof annotation.dest === "string" ? annotation.dest : (targetPage ?? "note")}`;
    return {
      id,
      label,
      snippet,
      ...(typeof annotation.dest === "string"
        ? { targetHref: `#${annotation.dest}` }
        : annotation.url?.startsWith("#")
          ? { targetHref: annotation.url }
          : {}),
      ...(targetPage !== null
        ? {
            targetAnchor: {
              format: "pdf" as const,
              version: 1,
              payload: {
                kind: "pdf" as const,
                page: targetPage,
              },
            },
          }
        : {}),
      kind: detection.kind,
      ...(viewportRect !== undefined ? { rect: viewportRect } : {}),
    };
  }

  async handleReferenceLinkClick(
    pageNumber: number,
    annotation: PdfLinkAnnotationLike,
    viewportRect?: SelectionViewportRect,
  ): Promise<boolean> {
    const preview = await this.resolveReferenceLink(pageNumber, annotation, viewportRect);
    if (!preview) {
      return false;
    }
    this.emit({ type: "referenceclick", reference: preview });
    return true;
  }

  cancelRender(): void {
    this.renderGeneration++;
    const active = this.activeRenderTask;
    this.activeRenderTask = null;
    if (active) {
      try {
        active.cancel();
      } catch {
        // Ignore cancellation errors from already-settled render tasks.
      }
    }
  }

  async renderPageToCanvas(
    pageNumber: number,
    canvas: PdfCanvasLike,
    container?: PdfContainerSize,
  ): Promise<void> {
    const doc = this.requireDoc();
    this.cancelRender();
    const generation = this.renderGeneration;

    const clampedPage = clampPage(pageNumber, this.numPages);
    const page = await doc.getPage(clampedPage);
    try {
      if (generation !== this.renderGeneration || !this.doc) {
        return;
      }
      if (!page.render) {
        throw new Error("PDF page does not expose a display-layer render() method.");
      }

      const targetContext = canvas.getContext("2d") as {
        drawImage?: (image: unknown, dx: number, dy: number) => void;
      } | null;
      if (!targetContext) {
        throw new Error("Failed to acquire 2D canvas context for PDF rendering.");
      }

      const baseViewport = page.getViewport({ scale: 1 });
      let targetScale = this.computeTargetScale(baseViewport, container);
      let viewport = page.getViewport({ scale: targetScale });

      // Clamp CSS viewport dimensions and total area to prevent OOM DoS on crafted pages.
      const maxDimScale = Math.min(
        1,
        this.maxCanvasDimension / Math.max(1, viewport.width),
        this.maxCanvasDimension / Math.max(1, viewport.height),
      );
      const cssArea = Math.max(1, viewport.width * viewport.height);
      const maxAreaScale = Math.min(1, Math.sqrt(this.maxCanvasArea / cssArea));
      const safetyFactor = Math.min(maxDimScale, maxAreaScale);
      if (safetyFactor < 1) {
        targetScale = Math.max(MIN_ZOOM_SCALE / 4, targetScale * safetyFactor);
        viewport = page.getViewport({ scale: targetScale });
      }

      const cssWidth = Math.max(1, Math.ceil(viewport.width));
      const cssHeight = Math.max(1, Math.ceil(viewport.height));

      const maybeDpr = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
      const rawDpr = typeof maybeDpr === "number" && Number.isFinite(maybeDpr) ? maybeDpr : 1;
      const desiredDpr = Math.min(Math.max(rawDpr || 1, 1), 3);
      const maxDprDim = Math.min(
        this.maxCanvasDimension / cssWidth,
        this.maxCanvasDimension / cssHeight,
      );
      const maxDprArea = Math.sqrt(this.maxCanvasArea / (cssWidth * cssHeight));
      const effectiveDpr = Math.min(desiredDpr, Math.max(1, Math.min(maxDprDim, maxDprArea)));
      const backingWidth =
        effectiveDpr < desiredDpr
          ? Math.max(1, Math.floor(cssWidth * effectiveDpr))
          : Math.min(
              this.maxCanvasDimension,
              Math.max(1, Math.ceil(viewport.width * effectiveDpr)),
            );
      const backingHeight =
        effectiveDpr < desiredDpr
          ? Math.max(1, Math.floor(cssHeight * effectiveDpr))
          : Math.min(
              this.maxCanvasDimension,
              Math.max(1, Math.ceil(viewport.height * effectiveDpr)),
            );

      // Render into an offscreen canvas when available to avoid flashing blank pixels mid-render.
      let offscreenCanvas: PdfCanvasLike | null = null;
      let renderCanvas: PdfCanvasLike = canvas;
      let renderContext: unknown = targetContext;

      const docObj = (
        globalThis as {
          document?: { createElement?: (tag: string) => PdfCanvasLike };
        }
      ).document;
      if (
        typeof docObj?.createElement === "function" &&
        typeof targetContext.drawImage === "function"
      ) {
        const candidate = docObj.createElement("canvas");
        candidate.width = backingWidth;
        candidate.height = backingHeight;
        const candidateCtx = candidate.getContext("2d");
        if (candidateCtx) {
          offscreenCanvas = candidate;
          renderCanvas = candidate;
          renderContext = candidateCtx;
        }
      }

      if (!offscreenCanvas) {
        canvas.width = backingWidth;
        canvas.height = backingHeight;
        if (canvas.style) {
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${cssHeight}px`;
        }
      }

      // Cancel any task started right before this one (defensive race guard).
      const previousTask = this.activeRenderTask;
      if (previousTask) {
        this.activeRenderTask = null;
        try {
          previousTask.cancel();
        } catch {
          // Ignore cancellation errors from already-settled render tasks.
        }
      }

      const task = page.render({
        canvasContext: renderContext,
        canvas: renderCanvas,
        viewport,
        transform: [effectiveDpr, 0, 0, effectiveDpr, 0, 0],
      });
      this.activeRenderTask = task;
      try {
        await task.promise;
      } catch (error) {
        if (
          isRenderingCancelledError(error) &&
          (generation !== this.renderGeneration || this.activeRenderTask !== task)
        ) {
          return;
        }
        throw error;
      } finally {
        if (this.activeRenderTask === task) {
          this.activeRenderTask = null;
        }
      }

      if (generation !== this.renderGeneration || !this.doc) {
        return;
      }

      if (offscreenCanvas && typeof targetContext.drawImage === "function") {
        canvas.width = backingWidth;
        canvas.height = backingHeight;
        if (canvas.style) {
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${cssHeight}px`;
        }
        targetContext.drawImage(offscreenCanvas, 0, 0);
      }
    } finally {
      page.cleanup?.();
    }
  }

  private computeTargetScale(baseViewport: PdfViewportLike, container?: PdfContainerSize): number {
    if (this.zoom.mode === "custom") {
      return this.zoom.scale;
    }
    if (!container || !(container.width > 0) || !(container.height > 0)) {
      return 1;
    }
    const widthScale = container.width / Math.max(1, baseViewport.width);
    const heightScale = container.height / Math.max(1, baseViewport.height);
    const raw = this.zoom.mode === "fit-width" ? widthScale : Math.min(widthScale, heightScale);
    return Math.min(MAX_ZOOM_SCALE, Math.max(MIN_ZOOM_SCALE, raw));
  }

  private requireDoc(): PdfDocumentLike {
    if (!this.doc) {
      throw new Error("PdfReaderEngine is not open.");
    }
    return this.doc;
  }

  private async inspectPageHasText(doc: PdfDocumentLike, pageNumber: number): Promise<boolean> {
    let page: PdfPageLike | null = null;
    try {
      page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (isTextItemWithStr(item) && item.str.trim().length > 0) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    } finally {
      page?.cleanup?.();
    }
  }

  private async extractOutlineSafely(doc: PdfDocumentLike): Promise<readonly TocItem[]> {
    try {
      const outline = await doc.getOutline();
      if (!outline || outline.length === 0) return [];
      return await this.convertOutlineNodes(doc, outline, "toc");
    } catch {
      return [];
    }
  }

  private async convertOutlineNodes(
    doc: PdfDocumentLike,
    nodes: readonly PdfOutlineNodeLike[],
    prefix: string,
  ): Promise<readonly TocItem[]> {
    const items: TocItem[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node) continue;
      // Ignore external URL-only outline actions (never auto-launch external links).
      const pageNumber = await this.resolveDestToPageNumber(doc, node.dest);
      if (pageNumber === null) continue;
      const id = `${prefix}-${i}`;
      const children =
        node.items && node.items.length > 0
          ? await this.convertOutlineNodes(doc, node.items, id)
          : undefined;
      const item: TocItem = {
        id,
        label: node.title.trim() || `Page ${pageNumber}`,
        anchor: {
          format: "pdf",
          version: 1,
          payload: { kind: "pdf", page: pageNumber },
        },
        ...(children && children.length > 0 ? { children } : {}),
      };
      items.push(item);
    }
    return items;
  }

  private async resolveDestToPageNumber(
    doc: PdfDocumentLike,
    dest: unknown,
  ): Promise<number | null> {
    if (!dest) return null;
    try {
      let resolved: unknown = dest;
      if (typeof dest === "string") {
        if (!doc.getDestination) return null;
        resolved = await doc.getDestination(dest);
      }
      if (!Array.isArray(resolved) || resolved.length === 0) return null;
      const ref: unknown = resolved[0];
      if (typeof ref === "number" && Number.isFinite(ref)) {
        return clampPage(ref + 1, doc.numPages);
      }
      if (doc.getPageIndex && ref !== null && typeof ref === "object") {
        const index = await doc.getPageIndex(ref);
        return clampPage(index + 1, doc.numPages);
      }
      return null;
    } catch {
      return null;
    }
  }

  private buildLocator(
    page: number,
    rects?: readonly NormalizedRect[],
    quote?: { readonly exact: string; readonly prefix?: string; readonly suffix?: string },
  ): ReaderLocator {
    const payload: PdfAnchorPayload = {
      kind: "pdf",
      page,
      ...(rects && rects.length > 0 ? { rects } : {}),
      ...(quote ? { textQuote: quote } : {}),
    };
    const progression =
      this.numPages <= 1 ? 1 : Math.min(1, Math.max(0, (page - 1) / (this.numPages - 1)));
    return {
      format: "pdf",
      engine: "pdfjs",
      native: payload,
      ...(quote ? { quote } : {}),
      progression,
    };
  }

  private emitLocation(rects?: readonly NormalizedRect[]): void {
    this.emit({ type: "locationchange", locator: this.buildLocator(this.currentPage, rects) });
  }

  private emit(event: ReaderEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
