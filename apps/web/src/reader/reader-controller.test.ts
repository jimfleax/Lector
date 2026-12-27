import type { BookRecord } from "@lector/contracts";
import { epubCapabilities } from "@lector/reader-epub";
import { pdfCapabilities } from "@lector/reader-pdf";
import { textCapabilities } from "@lector/reader-text";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionFileStore } from "../library/session-file-store.js";
import { ReaderSettingsPanel } from "./ReaderSettingsPanel.js";
import { ReaderShell } from "./ReaderShell.js";
import { createEngineForFormat, defaultPdfWorkerUrl } from "./createEngineForFormat.js";
import {
  EMPTY_CAPABILITIES,
  createProgressSyncScheduler,
  deriveControlVisibility,
  fromContractAnchor,
  resolveSessionBookFile,
  toContractAnchor,
} from "./useReaderController.js";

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
      createElement(ReaderShell, {
        book,
        api,
        fileStore: store,
        onBack: () => {},
        controller: {
          status: "missing_file",
          missingFile: true,
          capabilities: EMPTY_CAPABILITIES,
          controls: deriveControlVisibility(EMPTY_CAPABILITIES),
          locator: null,
          progress: 0,
          toc: [],
          presentation: {},
          zoom: { mode: "fit-width" },
          errorMessage: null,
          mountRef: () => {},
          open: async () => {},
          close: async () => {},
          reselectFile: async () => {},
          goTo: async () => {},
          applyPresentation: async () => {},
          setZoom: async () => {},
          stepPage: async () => {},
        },
      }),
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
      showPagination: false,
      showFontControls: true,
      showThemeControl: true,
      showZoomControls: false,
      showToc: false,
    });

    const html = renderToStaticMarkup(
      createElement(ReaderSettingsPanel, {
        capabilities: textCapabilities,
        presentation: { theme: "light", fontSize: 16, lineHeight: 1.5, margins: 16 },
        zoom: { mode: "fit-width" },
        onChangePresentation: () => {},
        onChangeZoom: () => {},
      }),
    );

    expect(html).toContain("Font size");
    expect(html).toContain("Theme");
    expect(html).not.toContain("Zoom");
    expect(html).not.toContain("Layout");
  });

  it("gates PDF settings to zoom + theme + pagination + TOC (no font controls or layout toggle)", () => {
    const controls = deriveControlVisibility(pdfCapabilities);
    expect(controls).toEqual({
      showLayoutToggle: false,
      showPagination: true,
      showFontControls: false,
      showThemeControl: true,
      showZoomControls: true,
      showToc: true,
    });

    const html = renderToStaticMarkup(
      createElement(ReaderSettingsPanel, {
        capabilities: pdfCapabilities,
        presentation: { theme: "light" },
        zoom: { mode: "fit-width" },
        onChangePresentation: () => {},
        onChangeZoom: () => {},
      }),
    );

    expect(html).toContain("Zoom");
    expect(html).toContain("Theme");
    expect(html).not.toContain("Font size");
    expect(html).not.toContain("Layout");
  });

  it("gates EPUB settings to layout + font + theme + pagination + TOC (no zoom)", () => {
    const controls = deriveControlVisibility(epubCapabilities);
    expect(controls).toEqual({
      showLayoutToggle: true,
      showPagination: true,
      showFontControls: true,
      showThemeControl: true,
      showZoomControls: false,
      showToc: true,
    });

    const html = renderToStaticMarkup(
      createElement(ReaderSettingsPanel, {
        capabilities: epubCapabilities,
        presentation: { layout: "paginated", theme: "sepia", fontSize: 18 },
        zoom: { mode: "fit-width" },
        onChangePresentation: () => {},
        onChangeZoom: () => {},
      }),
    );

    expect(html).toContain("Layout");
    expect(html).toContain("Font size");
    expect(html).toContain("Theme");
    expect(html).not.toContain("Zoom");
  });
});

describe("anchor conversion adapters", () => {
  it("converts core reader anchors to/from strict contract anchors across formats", () => {
    const pdfContract = toContractAnchor({
      kind: "pdf",
      page: 3,
      rects: [[0.1, 0.2, 0.3, 0.4]],
    });
    expect(pdfContract).toEqual({
      kind: "pdf",
      page: 3,
      rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.4 }],
    });
    expect(fromContractAnchor(pdfContract)).toEqual({
      format: "pdf",
      version: 1,
      payload: { kind: "pdf", page: 3, rects: [[0.1, 0.2, 0.3, 0.4]] },
    });

    const txtContract = toContractAnchor({ kind: "txt", startOffset: 42, endOffset: 50 });
    expect(txtContract).toEqual({ kind: "txt", offset: 42 });
    expect(fromContractAnchor(txtContract).payload).toMatchObject({ kind: "txt", startOffset: 42 });

    const htmlContract = toContractAnchor({
      kind: "html",
      startOffset: 10,
      endOffset: 20,
      cssSelector: "p:nth-of-type(2)",
    });
    expect(htmlContract).toEqual({ kind: "html", selector: "p:nth-of-type(2)" });
    expect(fromContractAnchor(htmlContract).payload).toMatchObject({
      kind: "html",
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
