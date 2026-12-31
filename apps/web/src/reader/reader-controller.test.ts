import type { BookRecord } from "@lector/contracts";
import type { ReaderEvent } from "@lector/reader-core";
import { epubCapabilities } from "@lector/reader-epub";
import { pdfCapabilities } from "@lector/reader-pdf";
import { textCapabilities } from "@lector/reader-text";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { createSessionFileStore } from "../library/session-file-store.js";
import { ReaderDisplayPanelBody } from "./ReaderDisplayPopover.js";
import { ReaderShell } from "./ReaderShell.js";
import {
  createEngineForFormat,
  createEngineForFormatAsync,
  defaultPdfWorkerUrl,
} from "./createEngineForFormat.js";
import {
  EMPTY_CAPABILITIES,
  type ReaderActivityEvent,
  applyEngineDecorations,
  bindReaderEngineEvents,
  createProgressSyncScheduler,
  deriveControlVisibility,
  fromContractAnchor,
  resolveSessionBookFile,
  toContractAnchor,
  useReaderController,
} from "./useReaderController.js";
import {
  READER_COLUMN_COUNT_STORAGE_KEY,
  READER_PRESENTATION_STORAGE_KEY,
} from "./useReaderPreferences.js";

const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-27T09:00:00.000Z";

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Discovery of India",
    authors: ["Jawaharlal Nehru"],
    format: "pdf",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createEngineForFormat", () => {
  it("dispatches the matching reader engine for txt, html, pdf, and epub", () => {
    expect(createEngineForFormat("txt").format).toBe("txt");
    expect(createEngineForFormat("html").format).toBe("html");
    expect(createEngineForFormat("pdf", { pdfWorkerSrc: "/assets/pdf.worker.mjs" }).format).toBe(
      "pdf",
    );
    expect(createEngineForFormat("epub").format).toBe("epub");
  });

  it("dispatches async reader engines dynamically for txt, html, pdf, and epub", async () => {
    expect((await createEngineForFormatAsync("txt")).format).toBe("txt");
    expect((await createEngineForFormatAsync("html")).format).toBe("html");
    expect(
      (await createEngineForFormatAsync("pdf", { pdfWorkerSrc: "/assets/pdf.worker.mjs" })).format,
    ).toBe("pdf");
    expect((await createEngineForFormatAsync("epub")).format).toBe("epub");
  });

  it("uses a local bundled PDF.js worker asset URL (never external http(s) CDN)", () => {
    expect(typeof defaultPdfWorkerUrl).toBe("string");
    expect(defaultPdfWorkerUrl.length).toBeGreaterThan(0);
    expect(defaultPdfWorkerUrl).not.toMatch(/^https?:\/\//i);
    expect(defaultPdfWorkerUrl).not.toMatch(/^\/\//);
  });
});

describe("resolveSessionBookFile & missing-file prompt", () => {
  it("flags missingFile when session store has no binary (post-reload state)", () => {
    const store = createSessionFileStore();
    expect(resolveSessionBookFile(BOOK_ID, store)).toEqual({
      file: null,
      missingFile: true,
    });

    const file = new File(["%PDF-1.7\n%%EOF"], "book.pdf", { type: "application/pdf" });
    store.set(BOOK_ID, file);
    expect(resolveSessionBookFile(BOOK_ID, store)).toEqual({
      file,
      missingFile: false,
    });
  });

  it("renders accessible re-select file prompt in ReaderShell when missingFile is true", () => {
    const store = createSessionFileStore();
    const book = makeBook({ format: "pdf" });
    const api = {
      getProgress: async () => null,
      upsertProgress: async () => {
        throw new Error("unused");
      },
    };

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book,
          api,
          fileStore: store,
          onBack: () => {},
          controller: {
            status: "missing_file",
            missingFile: true,
            downloadProgress: null,
            capabilities: EMPTY_CAPABILITIES,
            controls: deriveControlVisibility(EMPTY_CAPABILITIES),
            locator: null,
            progress: 0,
            toc: [],
            selection: null,
            presentation: {},
            zoom: { mode: "fit-width" },
            errorMessage: null,
            mountRef: () => {},
            open: async () => {},
            close: async () => {},
            cancelDownload: () => {},
            reselectFile: async () => {},
            goTo: async () => {},
            applyPresentation: async () => {},
            setZoom: async () => {},
            stepPage: async () => {},
            clearSelection: () => {},
            applyDecorations: async () => {},
          },
        }),
      ),
    );

    expect(html).toContain("Re-select local book file");
    expect(html).toContain("Choose local file");
    expect(html).toContain('accept=".pdf"');
  });
});

describe("createProgressSyncScheduler", () => {
  it("debounces rapid location changes into one PUT /books/:id/progress call", async () => {
    vi.useFakeTimers();
    const upsertProgress = vi.fn().mockResolvedValue({});
    const scheduler = createProgressSyncScheduler({ upsertProgress }, 300);

    scheduler.schedule(BOOK_ID, { progress: 0.1 });
    scheduler.schedule(BOOK_ID, { progress: 0.25 });
    scheduler.schedule(BOOK_ID, { progress: 0.5 });

    await vi.advanceTimersByTimeAsync(299);
    expect(upsertProgress).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(upsertProgress).toHaveBeenCalledTimes(1);
    expect(upsertProgress).toHaveBeenCalledWith(BOOK_ID, { progress: 0.5 });
  });

  it("flushes pending progress immediately and clears on cancel", async () => {
    vi.useFakeTimers();
    const upsertProgress = vi.fn().mockResolvedValue({});
    const scheduler = createProgressSyncScheduler({ upsertProgress }, 500);

    scheduler.schedule(BOOK_ID, { progress: 0.7 });
    await scheduler.flush();
    expect(upsertProgress).toHaveBeenCalledTimes(1);
    expect(upsertProgress).toHaveBeenCalledWith(BOOK_ID, { progress: 0.7 });

    scheduler.schedule(BOOK_ID, { progress: 0.9 });
    scheduler.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(upsertProgress).toHaveBeenCalledTimes(1);
  });
});

describe("capability-driven control gating", () => {
  it("gates TXT settings to font + theme only (no layout toggle, pagination, zoom, or TOC)", () => {
    const controls = deriveControlVisibility(textCapabilities);
    expect(controls).toEqual({
      showLayoutToggle: false,
      showColumnToggle: true,
      showPagination: false,
      showFontControls: true,
      showThemeControl: true,
      showZoomControls: false,
      showToc: false,
    });

    const html = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: textCapabilities,
        presentation: { theme: "warm-paper", fontSize: 16, lineHeight: 1.5, margins: 16 },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: { pinTopBar: false, pinBottomBar: false, pinQuickActions: false },
        defaultTab: "text",
        onChangePresentation: () => {},
        onChangeZoom: () => {},
        onChangeTheme: () => {},
        onChangePinPref: () => {},
      }),
    );

    expect(html).toContain("Font size");
    expect(html).toContain("Theme");
    expect(html).not.toContain('aria-label="Zoom"');
    expect(html).not.toContain('aria-label="Layout"');
  });

  it("gates PDF settings to zoom + theme + pagination + TOC (no font controls or layout toggle)", () => {
    const controls = deriveControlVisibility(pdfCapabilities);
    expect(controls).toEqual({
      showLayoutToggle: false,
      showColumnToggle: false,
      showPagination: true,
      showFontControls: false,
      showThemeControl: true,
      showZoomControls: true,
      showToc: true,
    });

    const html = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: pdfCapabilities,
        presentation: { theme: "warm-paper" },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: { pinTopBar: false, pinBottomBar: false, pinQuickActions: false },
        defaultTab: "theme",
        onChangePresentation: () => {},
        onChangeZoom: () => {},
        onChangeTheme: () => {},
        onChangePinPref: () => {},
      }),
    );

    expect(html).toContain("Zoom");
    expect(html).toContain("Theme");
    expect(html).not.toContain("Font size");
    expect(html).not.toContain('aria-label="Layout"');
  });

  it("gates EPUB settings to layout + font + theme + pagination + TOC (no zoom)", () => {
    const controls = deriveControlVisibility(epubCapabilities);
    expect(controls).toEqual({
      showLayoutToggle: true,
      showColumnToggle: true,
      showPagination: true,
      showFontControls: true,
      showThemeControl: true,
      showZoomControls: false,
      showToc: true,
    });

    const html = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: { layout: "paginated", theme: "sepia-paper", fontSize: 18 },
        zoom: { mode: "fit-width" },
        theme: "sepia-paper",
        pinPrefs: { pinTopBar: false, pinBottomBar: false, pinQuickActions: false },
        defaultTab: "theme",
        onChangePresentation: () => {},
        onChangeZoom: () => {},
        onChangeTheme: () => {},
        onChangePinPref: () => {},
      }),
    );

    expect(html).toContain("Layout");
    expect(html).toContain("Theme");
    expect(html).not.toContain('aria-label="Zoom"');
  });
});

describe("anchor conversion adapters", () => {
  it("converts core reader anchors to/from strict contract anchors across formats", () => {
    const pdfContract = toContractAnchor({
      kind: "pdf",
      page: 3,
      rects: [[0.1, 0.2, 0.4, 0.6]],
    });
    expect(pdfContract.kind).toBe("pdf");
    if (pdfContract.kind === "pdf") {
      expect(pdfContract.page).toBe(3);
      expect(pdfContract.rects?.[0]?.x).toBeCloseTo(0.1, 10);
      expect(pdfContract.rects?.[0]?.y).toBeCloseTo(0.2, 10);
      expect(pdfContract.rects?.[0]?.width).toBeCloseTo(0.3, 10);
      expect(pdfContract.rects?.[0]?.height).toBeCloseTo(0.4, 10);
    }
    const pdfRoundTrip = fromContractAnchor(pdfContract);
    expect(pdfRoundTrip.format).toBe("pdf");
    expect(pdfRoundTrip.version).toBe(1);
    expect(pdfRoundTrip.payload.kind).toBe("pdf");
    if (pdfRoundTrip.payload.kind === "pdf") {
      expect(pdfRoundTrip.payload.page).toBe(3);
      expect(pdfRoundTrip.payload.rects?.[0]?.[0]).toBeCloseTo(0.1, 10);
      expect(pdfRoundTrip.payload.rects?.[0]?.[1]).toBeCloseTo(0.2, 10);
      expect(pdfRoundTrip.payload.rects?.[0]?.[2]).toBeCloseTo(0.4, 10);
      expect(pdfRoundTrip.payload.rects?.[0]?.[3]).toBeCloseTo(0.6, 10);
    }

    const txtContract = toContractAnchor({ kind: "txt", startOffset: 42, endOffset: 50 });
    expect(txtContract).toEqual({ kind: "txt", offset: 42, startOffset: 42, endOffset: 50 });
    expect(fromContractAnchor(txtContract).payload).toMatchObject({
      kind: "txt",
      startOffset: 42,
      endOffset: 50,
    });

    const htmlContract = toContractAnchor({
      kind: "html",
      startOffset: 10,
      endOffset: 20,
      cssSelector: "p:nth-of-type(2)",
    });
    expect(htmlContract).toEqual({
      kind: "html",
      selector: "p:nth-of-type(2)",
      startOffset: 10,
      endOffset: 20,
    });
    expect(fromContractAnchor(htmlContract).payload).toMatchObject({
      kind: "html",
      startOffset: 10,
      endOffset: 20,
      cssSelector: "p:nth-of-type(2)",
    });

    const epubContract = toContractAnchor({
      kind: "epub",
      href: "chapter1.xhtml",
      progression: 0.5,
    });
    expect(epubContract).toEqual({ kind: "epub", href: "chapter1.xhtml", progression: 0.5 });
    expect(fromContractAnchor(epubContract).payload).toMatchObject({
      kind: "epub",
      href: "chapter1.xhtml",
      progression: 0.5,
    });
  });
});

describe("reader event bridge (selection, activity, decorations)", () => {
  it("emits zero activity events on idle mount/ready and fires on real locationchange/selectionchange", () => {
    const events: ReaderActivityEvent[] = [];
    const schedule = vi.fn();
    const onSelectionChange = vi.fn();
    const onCapabilitiesChange = vi.fn();
    const onLocatorChange = vi.fn();
    const onProgressChange = vi.fn();
    const onError = vi.fn();

    const listeners = new Set<(event: ReaderEvent) => void>();
    const fakeEngine = {
      format: "txt" as const,
      capabilities: textCapabilities,
      open: async () => {},
      close: async () => {},
      goTo: async () => {},
      getCurrentLocation: async () => null,
      getProgress: async () => null,
      applyPresentation: async () => {},
      subscribe: (listener: (event: ReaderEvent) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };

    const unsubscribe = bindReaderEngineEvents({
      bookId: BOOK_ID,
      engine: fakeEngine,
      scheduler: { schedule, flush: async () => {}, cancel: () => {} },
      onCapabilitiesChange,
      onLocatorChange,
      onProgressChange,
      onSelectionChange,
      onError,
      onActivityEvent: (evt) => events.push(evt),
    });

    for (const l of listeners) {
      l({ type: "ready", capabilities: textCapabilities });
      l({ type: "capabilitieschange", capabilities: textCapabilities });
    }
    expect(events).toHaveLength(0);
    expect(schedule).not.toHaveBeenCalled();

    const locator = {
      format: "txt" as const,
      engine: "reader-text",
      native: { kind: "txt" as const, startOffset: 10, endOffset: 25 },
      progression: 0.25,
    };
    for (const l of listeners) {
      l({ type: "locationchange", locator });
    }
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("locationchange");
    expect(schedule).toHaveBeenCalledTimes(1);

    const selection = {
      locator,
      text: "selected phrase",
      prefix: "before ",
      suffix: " after",
    };
    for (const l of listeners) {
      l({ type: "selectionchange", selection });
    }
    expect(onSelectionChange).toHaveBeenCalledWith(selection);
    expect(events).toHaveLength(2);
    expect(events[1]?.type).toBe("selectionchange");

    for (const l of listeners) {
      l({ type: "selectionchange", selection: null });
    }
    expect(onSelectionChange).toHaveBeenCalledWith(null);
    expect(events).toHaveLength(3);

    unsubscribe();
    expect(listeners.size).toBe(0);
  });

  it("applies decorations when engine implements DecoratableReaderEngine and no-ops otherwise", async () => {
    const decorations = [
      {
        id: "dec-1",
        anchor: {
          format: "txt" as const,
          version: 1,
          payload: { kind: "txt" as const, startOffset: 0, endOffset: 5 },
        },
        kind: "highlight" as const,
        color: "yellow",
      },
    ];

    const nonDecoratable = {
      format: "txt" as const,
      capabilities: textCapabilities,
      open: async () => {},
      close: async () => {},
      goTo: async () => {},
      getCurrentLocation: async () => null,
      getProgress: async () => null,
      applyPresentation: async () => {},
      subscribe: () => () => {},
    };
    await expect(applyEngineDecorations(nonDecoratable, decorations)).resolves.toBeUndefined();
    await expect(applyEngineDecorations(null, decorations)).resolves.toBeUndefined();

    const applySpy = vi.fn().mockResolvedValue(undefined);
    const decoratable = {
      ...nonDecoratable,
      applyDecorations: applySpy,
    };
    await applyEngineDecorations(decoratable, decorations);
    expect(applySpy).toHaveBeenCalledTimes(1);
    expect(applySpy).toHaveBeenCalledWith(decorations);
  });
});

function PresentationProbe({
  format,
  onCapture,
}: {
  readonly format: BookRecord["format"];
  readonly onCapture: (
    presentation: ReturnType<typeof useReaderController>["presentation"],
  ) => void;
}) {
  const controller = useReaderController({
    book: makeBook({ format }),
    api: {
      getProgress: async () => null,
      upsertProgress: async () => ({
        bookId: BOOK_ID,
        format,
        progress: 0,
        revision: 1,
        lastReadAt: ISO_NOW,
        updatedAt: ISO_NOW,
      }),
    },
    fileStore: createSessionFileStore(),
  });
  onCapture(controller.presentation);
  return null;
}

describe("ReaderShell v2 Reading Studio chrome", () => {
  it("renders ReaderTopBar, ReaderBottomBar, Aa & Font triggers, skip link, theme CSS vars, and zero <img>", () => {
    const store = createSessionFileStore();
    const book = makeBook({ format: "epub", title: "Meditations" });
    const api = {
      getProgress: async () => null,
      upsertProgress: async () => {
        throw new Error("unused");
      },
    };

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book,
          api,
          fileStore: store,
          onBack: () => {},
          controller: {
            status: "ready",
            missingFile: false,
            capabilities: epubCapabilities,
            controls: deriveControlVisibility(epubCapabilities),
            locator: {
              format: "epub",
              engine: "reader-epub",
              native: { kind: "epub", href: "ch1.xhtml", progression: 0.42 },
              progression: 0.42,
            },
            progress: 0.42,
            toc: [
              {
                id: "ch1",
                label: "Book I",
                anchor: {
                  format: "epub",
                  version: 1,
                  payload: { kind: "epub", href: "ch1.xhtml", progression: 0 },
                },
              },
            ],
            selection: null,
            presentation: { layout: "paginated", theme: "warm-paper", fontSize: 18 },
            zoom: { mode: "fit-width" },
            errorMessage: null,
            downloadProgress: null,
            cancelDownload: () => {},
            mountRef: () => {},
            open: async () => {},
            close: async () => {},
            reselectFile: async () => {},
            goTo: async () => {},
            applyPresentation: async () => {},
            setZoom: async () => {},
            stepPage: async () => {},
            clearSelection: () => {},
            applyDecorations: async () => {},
          },
          onRequestAi: () => {},
          onSaveReview: () => {},
        }),
      ),
    );

    expect(html).toContain('data-selectable="true"');
    expect(html).toContain("select-text");

    expect(html).toContain('data-slot="reader-top-bar"');
    expect(html).toContain('data-slot="reader-bottom-bar"');
    expect(html).toContain('aria-label="Display settings"');
    expect(html).toContain(">Aa<");
    expect(html).toContain('aria-label="Choose font"');
    expect(html).toContain('data-testid="reader-surface"');
    expect(html).toContain('id="lector-book-content"');
    expect(html).toContain("Skip to content");
    expect(html).toContain("--reader-canvas:");
    expect(html).toContain("--reader-ink:");
    expect(html).toContain("--reader-surface:");
    expect(html).toContain("--reader-muted:");
    expect(html).toContain("--reader-accent:");
    expect(html).toContain("42%");
    expect(html).not.toMatch(/<img\b/i);
  });

  it("forwards position metrics and reading-speed samples from metrics-capable engines", () => {
    const listeners = new Set<(event: ReaderEvent) => void>();
    const sampleMetrics = {
      sectionIndex: 1,
      byteOffset: 1500,
      totalBytes: 4500,
      byteProgression: 1 / 3,
      location: 11,
      totalLocations: 31,
      wordOffset: 250,
      bookWordsTotal: 750,
      bookWordsRemaining: 500,
      chapterIndex: 0,
      chapterLabel: "Chapter I",
      chapterWordsTotal: 400,
      chapterWordsRemaining: 150,
      hasWordCounts: true,
    };
    const engine = {
      format: "epub" as const,
      capabilities: epubCapabilities,
      open: async () => {},
      close: async () => {},
      goTo: async () => {},
      getCurrentLocation: async () => null,
      getProgress: async () => null,
      applyPresentation: async () => {},
      getMetricsIndex: () => null,
      getPositionMetrics: vi.fn().mockReturnValue(sampleMetrics),
      subscribe: (listener: (event: ReaderEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const onMetricsChange = vi.fn();
    const onReadingSpeedPosition = vi.fn();
    const unbind = bindReaderEngineEvents({
      bookId: BOOK_ID,
      engine,
      scheduler: { schedule: vi.fn(), flush: async () => {}, cancel: () => {} },
      onCapabilitiesChange: vi.fn(),
      onLocatorChange: vi.fn(),
      onProgressChange: vi.fn(),
      onSelectionChange: vi.fn(),
      onError: vi.fn(),
      onMetricsChange,
      onReadingSpeedPosition,
    });

    const locator = {
      format: "epub" as const,
      engine: "foliate-js",
      native: { kind: "epub" as const, href: "ch1.xhtml", progression: 0.33 },
      progression: 0.33,
    };
    for (const listener of listeners) {
      listener({ type: "locationchange", locator });
    }
    expect(engine.getPositionMetrics).toHaveBeenCalledWith(locator);
    expect(onMetricsChange).toHaveBeenCalledWith(sampleMetrics);
    expect(onReadingSpeedPosition).toHaveBeenCalledWith(sampleMetrics, expect.any(Number));
    unbind();
  });

  it("derives initial presentation scale from getEffectiveColumnCount for scroll-only formats", () => {
    const store = new Map<string, string>([
      [READER_COLUMN_COUNT_STORAGE_KEY, "2"],
      [READER_PRESENTATION_STORAGE_KEY, JSON.stringify({ columnCount: 2 })],
    ]);
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: () => null,
        length: 0,
      },
    });
    let captured: ReturnType<typeof useReaderController>["presentation"] | null = null;
    try {
      renderToStaticMarkup(
        createElement(PresentationProbe, {
          format: "txt",
          onCapture: (presentation) => {
            captured = presentation;
          },
        }),
      );
    } finally {
      if (prevStorage) {
        Object.defineProperty(globalThis, "localStorage", prevStorage);
      } else {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    }
    // TXT defaults to layout="scroll", whose effective column count is 1 (1-col defaults: margins 48, measureCh 70, lineHeight 1.6)
    expect(captured).toMatchObject({
      layout: "scroll",
      margins: 48,
      measureCh: 70,
      lineHeight: 1.6,
    });
  });
});
