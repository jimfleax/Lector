import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReadableBinarySource } from "@lector/reader-core";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_CANVAS_AREA,
  type NormalizedRect,
  type PdfCropBox,
  type PdfPageGeometry,
  type PdfjsModuleLike,
  PdfReaderEngine,
  assertLocalWorkerUrl,
  normalizedRectToViewport,
  pdfCapabilities,
  viewportRectToNormalized,
} from "./index.js";
import { detectPdfReferenceAnnotation } from "./pdf-engine.js";

const require = createRequire(import.meta.url);
const CORPUS_DIR = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../../fixtures/corpus",
);
const NODE_WORKER_SRC = require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");

async function loadCorpusSource(fileName: string): Promise<ReadableBinarySource> {
  const buf = await readFile(resolve(CORPUS_DIR, fileName));
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    fileName,
    byteLength: bytes.byteLength,
    mimeType: "application/pdf",
    async readAll() {
      return bytes.slice();
    },
  };
}

async function nodePdfjsLoader(): Promise<PdfjsModuleLike> {
  const mod = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsModuleLike;
  return mod;
}

function makeFakePdfjs(options?: {
  numPages?: number;
  pageTexts?: Record<number, string[]>;
  outline?: Array<{
    title: string;
    dest?: unknown;
    items?: Array<{ title: string; dest?: unknown }>;
  }>;
  destinations?: Record<string, readonly unknown[]>;
  pageIndices?: Record<string, number>;
  rotate?: number;
  view?: readonly [number, number, number, number];
}) {
  const numPages = options?.numPages ?? 2;
  const pageTexts = options?.pageTexts ?? { 1: ["Hello", "world"], 2: ["Page", "two"] };
  const rotate = options?.rotate ?? 0;
  const view = options?.view ?? [0, 0, 612, 792];
  const getDocumentCalls: Array<Record<string, unknown>> = [];
  const destroyed = { doc: false, task: false };
  const cancelSpies: Array<ReturnType<typeof vi.fn>> = [];

  const pdfjs: PdfjsModuleLike = {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument(params: Record<string, unknown>) {
      getDocumentCalls.push(params);
      const doc = {
        numPages,
        async getPage(pageNumber: number) {
          return {
            pageNumber,
            rotate,
            view,
            getViewport({ scale, rotation }: { scale: number; rotation?: number }) {
              const effRot = rotation ?? rotate;
              const width = view[2] - view[0];
              const height = view[3] - view[1];
              const swapped = effRot === 90 || effRot === 270;
              return {
                width: (swapped ? height : width) * scale,
                height: (swapped ? width : height) * scale,
                scale,
                rotation: effRot,
                viewBox: view,
              };
            },
            async getTextContent() {
              const strs = pageTexts[pageNumber] ?? [];
              return { items: strs.map((str) => ({ str })) };
            },
            render() {
              const cancel = vi.fn();
              cancelSpies.push(cancel);
              return {
                promise: new Promise<void>(() => {
                  // pending render task to verify cancellation
                }),
                cancel,
              };
            },
          };
        },
        async getOutline() {
          return options?.outline ?? null;
        },
        async getDestination(id: string) {
          return options?.destinations?.[id] ?? null;
        },
        async getPageIndex(ref: unknown) {
          const key =
            typeof ref === "object" && ref !== null && "num" in ref
              ? String((ref as { num: number }).num)
              : String(ref);
          return options?.pageIndices?.[key] ?? 0;
        },
        async destroy() {
          destroyed.doc = true;
        },
      };
      return {
        promise: Promise.resolve(doc),
        async destroy() {
          destroyed.task = true;
        },
      };
    },
  };

  return { pdfjs, getDocumentCalls, destroyed, cancelSpies };
}

describe("pdfCapabilities", () => {
  it("exposes expected static capability flags", () => {
    expect(pdfCapabilities).toEqual({
      reflowable: false,
      pagination: true,
      fontAdjustment: false,
      themeAdjustment: true,
      textSelection: true,
      zoom: true,
      toc: true,
    });
  });
});

describe("normalized coordinate helpers", () => {
  const cropBoxes: readonly PdfCropBox[] = [
    { x: 0, y: 0, width: 612, height: 792 },
    { x: 36, y: 48, width: 540, height: 700 },
  ];
  const rotations = [0, 90, 180, 270] as const;
  const scales = [0.5, 1, 1.5, 2.25] as const;

  it("round-trips normalized rects accurately across rotations, zooms, and crop boxes", () => {
    const sample: NormalizedRect = [0.12, 0.2, 0.78, 0.65];
    for (const cropBox of cropBoxes) {
      for (const rotation of rotations) {
        for (const scale of scales) {
          const geometry: PdfPageGeometry = { cropBox, rotation, scale };
          const vp = normalizedRectToViewport(sample, geometry);
          const roundTripped = viewportRectToNormalized(vp, geometry);
          expect(roundTripped[0]).toBeCloseTo(sample[0], 6);
          expect(roundTripped[1]).toBeCloseTo(sample[1], 6);
          expect(roundTripped[2]).toBeCloseTo(sample[2], 6);
          expect(roundTripped[3]).toBeCloseTo(sample[3], 6);
        }
      }
    }
  });

  it("produces identical normalized rects for rotated views at different zoom levels", () => {
    const cropBox: PdfCropBox = { x: 20, y: 30, width: 400, height: 600 };
    const sample: NormalizedRect = [0.25, 0.1, 0.75, 0.9];
    const vpA = normalizedRectToViewport(sample, { cropBox, rotation: 90, scale: 1 });
    const vpB = normalizedRectToViewport(sample, { cropBox, rotation: 270, scale: 2 });
    const normA = viewportRectToNormalized(vpA, { cropBox, rotation: 90, scale: 1 });
    const normB = viewportRectToNormalized(vpB, { cropBox, rotation: 270, scale: 2 });
    for (let i = 0; i < 4; i++) {
      expect(normA[i]).toBeCloseTo(normB[i] ?? 0, 6);
    }
  });

  it("clamps out-of-bounds viewport rects into [0..1]", () => {
    const geometry: PdfPageGeometry = {
      cropBox: { x: 0, y: 0, width: 500, height: 500 },
      rotation: 0,
      scale: 1,
    };
    const clamped = viewportRectToNormalized(
      { x: -100, y: -50, width: 1000, height: 900 },
      geometry,
    );
    expect(clamped).toEqual([0, 0, 1, 1]);
  });
});

describe("assertLocalWorkerUrl", () => {
  it("accepts relative, blob, and data worker URLs", () => {
    expect(assertLocalWorkerUrl("/assets/pdf.worker.min.mjs")).toBe("/assets/pdf.worker.min.mjs");
    expect(assertLocalWorkerUrl("./pdf.worker.mjs")).toBe("./pdf.worker.mjs");
    expect(assertLocalWorkerUrl("blob:http://localhost:5173/abc-123")).toBe(
      "blob:http://localhost:5173/abc-123",
    );
    expect(assertLocalWorkerUrl("data:text/javascript;base64,Cg==")).toBe(
      "data:text/javascript;base64,Cg==",
    );
  });

  it("rejects external http/https CDN URLs and protocol-relative URLs", () => {
    expect(() =>
      assertLocalWorkerUrl("https://cdn.jsdelivr.net/npm/pdfjs-dist/pdf.worker.mjs"),
    ).toThrow();
    expect(() => assertLocalWorkerUrl("http://evil.example.com/worker.js")).toThrow();
    expect(() =>
      assertLocalWorkerUrl("//cdnjs.cloudflare.com/ajax/libs/pdf.js/worker.js"),
    ).toThrow();
    expect(() => assertLocalWorkerUrl("javascript:alert(1)")).toThrow();
    expect(() => assertLocalWorkerUrl("   ")).toThrow();
  });

  it("allows http(s) URL only when matching explicit sameOrigin", () => {
    expect(
      assertLocalWorkerUrl("http://localhost:5173/assets/pdf.worker.mjs", {
        sameOrigin: "http://localhost:5173",
      }),
    ).toBe("http://localhost:5173/assets/pdf.worker.mjs");
    expect(() =>
      assertLocalWorkerUrl("http://other.example.com/assets/pdf.worker.mjs", {
        sameOrigin: "http://localhost:5173",
      }),
    ).toThrow();
  });
});

describe("PdfReaderEngine (injected mock)", () => {
  const dummySource: ReadableBinarySource = {
    fileName: "sample.pdf",
    byteLength: 10,
    mimeType: "application/pdf",
    async readAll() {
      return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    },
  };

  it("passes isEvalSupported: false and disables auto-fetch/XFA", async () => {
    const fake = makeFakePdfjs({ numPages: 2 });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.min.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    await engine.open(dummySource);
    expect(fake.getDocumentCalls).toHaveLength(1);
    const params = fake.getDocumentCalls[0];
    expect(params?.isEvalSupported).toBe(false);
    expect(params?.disableAutoFetch).toBe(true);
    expect(params?.enableXfa).toBe(false);
    expect(fake.pdfjs.GlobalWorkerOptions?.workerSrc).toBe("/assets/pdf.worker.min.mjs");
    await engine.close();
    expect(fake.destroyed.doc).toBe(true);
  });

  it("extracts internal TOC outline and ignores external URL-only items", async () => {
    const fake = makeFakePdfjs({
      numPages: 3,
      outline: [
        { title: "Chapter 1", dest: "ch1" },
        { title: "External", dest: undefined },
        { title: "Chapter 2", dest: [{ num: 2 }, { name: "XYZ" }] },
      ],
      destinations: { ch1: [{ num: 1 }, { name: "XYZ" }] },
      pageIndices: { "1": 0, "2": 2 },
    });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.min.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    await engine.open(dummySource);
    const toc = await engine.getToc();
    expect(toc).toHaveLength(2);
    expect(toc[0]?.label).toBe("Chapter 1");
    expect(toc[0]?.anchor.payload).toEqual({ kind: "pdf", page: 1 });
    expect(toc[1]?.label).toBe("Chapter 2");
    expect(toc[1]?.anchor.payload).toEqual({ kind: "pdf", page: 3 });
    expect(engine.capabilities.toc).toBe(true);
    await engine.close();
  });

  it("degrades textSelection to false dynamically on pages with zero text items", async () => {
    const fake = makeFakePdfjs({
      numPages: 2,
      pageTexts: { 1: ["Selectable"], 2: [] },
    });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.min.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    const events: string[] = [];
    engine.subscribe((e) => events.push(e.type));
    await engine.open(dummySource);
    expect(engine.capabilities.textSelection).toBe(true);

    await engine.goTo({ format: "pdf", version: 1, payload: { kind: "pdf", page: 2 } });
    expect(engine.capabilities.textSelection).toBe(false);
    expect(events).toContain("capabilitieschange");
    expect(await engine.getProgress()).toBeCloseTo(1, 5);
    await engine.close();
  });

  it("enforces maxPageCount safety bound and cancels in-flight renders", async () => {
    const tooMany = makeFakePdfjs({ numPages: 9999 });
    const bounded = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.min.mjs",
      pdfjsLoader: async () => tooMany.pdfjs,
      maxPageCount: 100,
    });
    await expect(bounded.open(dummySource)).rejects.toThrow(/page count/i);
    expect(tooMany.destroyed.doc).toBe(true);

    const fake = makeFakePdfjs({ numPages: 2 });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.min.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    await engine.open(dummySource);
    const canvas = { width: 0, height: 0, getContext: () => ({}) };
    void engine.renderPageToCanvas(1, canvas);
    await Promise.resolve();
    await Promise.resolve();
    engine.cancelRender();
    expect(fake.cancelSpies[0]).toHaveBeenCalled();
    await engine.close();
  });

  it("supports zoom modes and bounds custom numeric scale", async () => {
    const fake = makeFakePdfjs({ numPages: 1 });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.min.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    await engine.open(dummySource);
    await engine.setZoom({ mode: "fit-width" });
    expect(engine.getZoom()).toEqual({ mode: "fit-width" });
    await engine.setZoom({ mode: "fit-page" });
    expect(engine.getZoom()).toEqual({ mode: "fit-page" });
    await engine.setZoom({ mode: "custom", scale: 1.5 });
    expect(engine.getZoom()).toEqual({ mode: "custom", scale: 1.5 });
    await expect(engine.setZoom({ mode: "custom", scale: 0.01 })).rejects.toThrow();
    await expect(engine.setZoom({ mode: "custom", scale: 10 })).rejects.toThrow();
    await engine.close();
  });
});

describe("PdfReaderEngine (real pdfjs-dist corpus)", () => {
  it("opens pdf-text-layer.pdf, counts 2 pages, and extracts text", async () => {
    const source = await loadCorpusSource("pdf-text-layer.pdf");
    const engine = new PdfReaderEngine({
      workerSrc: NODE_WORKER_SRC,
      pdfjsLoader: nodePdfjsLoader,
    });
    await engine.open(source);
    expect(engine.getPageCount()).toBe(2);
    expect(engine.capabilities.textSelection).toBe(true);
    const p1Text = await engine.getPageText(1);
    expect(p1Text.length).toBeGreaterThan(0);
    await engine.goTo({ format: "pdf", version: 1, payload: { kind: "pdf", page: 2 } });
    expect(engine.getCurrentPage()).toBe(2);
    expect(await engine.getProgress()).toBeCloseTo(1, 5);
    await engine.close();
  });

  it("handles pdf-rotated-cropped.pdf geometry with rotation and cropBox", async () => {
    const source = await loadCorpusSource("pdf-rotated-cropped.pdf");
    const engine = new PdfReaderEngine({
      workerSrc: NODE_WORKER_SRC,
      pdfjsLoader: nodePdfjsLoader,
    });
    await engine.open(source);
    const geometry = await engine.getPageGeometry(1, 1.5);
    expect(geometry.rotation).toBe(90);
    expect(geometry.cropBox.width).toBeGreaterThan(0);
    expect(geometry.cropBox.height).toBeGreaterThan(0);
    const sample: NormalizedRect = [0.1, 0.2, 0.8, 0.7];
    const vp = normalizedRectToViewport(sample, geometry);
    const back = viewportRectToNormalized(vp, geometry);
    expect(back[0]).toBeCloseTo(sample[0], 5);
    expect(back[3]).toBeCloseTo(sample[3], 5);
    await engine.close();
  });

  it("flags pdf-scanned-image-only.pdf as having no selectable text", async () => {
    const source = await loadCorpusSource("pdf-scanned-image-only.pdf");
    const engine = new PdfReaderEngine({
      workerSrc: NODE_WORKER_SRC,
      pdfjsLoader: nodePdfjsLoader,
    });
    await engine.open(source);
    expect(engine.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(engine.capabilities.textSelection).toBe(false);
    expect(await engine.pageHasTextLayer(1)).toBe(false);
    await engine.close();
  });

  it("fails safely on adv-truncated.pdf", async () => {
    const source = await loadCorpusSource("adv-truncated.pdf");
    const engine = new PdfReaderEngine({
      workerSrc: NODE_WORKER_SRC,
      pdfjsLoader: nodePdfjsLoader,
    });
    await expect(engine.open(source)).rejects.toThrow();
    expect(engine.getPageCount()).toBe(0);
    await engine.close();
  });

  it("exposes page counts and byte-based Kindle location fallback without blocking open", async () => {
    const fake = makeFakePdfjs({ numPages: 5 });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    const fakeBytes = new Uint8Array(15_000);
    await engine.open({
      fileName: "book.pdf",
      byteLength: fakeBytes.byteLength,
      mimeType: "application/pdf",
      async readAll() {
        return fakeBytes;
      },
    });

    const index = engine.getMetricsIndex();
    expect(index).not.toBeNull();
    expect(index?.totalPages).toBe(5);
    expect(index?.totalBytes).toBe(15_000);
    expect(index?.totalLocations).toBe(101);
    expect(index?.hasWordCounts).toBe(false);

    await engine.goTo({ format: "pdf", version: 1, payload: { kind: "pdf", page: 3 } });
    const loc = await engine.getCurrentLocation();
    const metrics = loc ? engine.getPositionMetrics(loc) : null;
    expect(metrics?.page).toBe(3);
    expect(metrics?.totalPages).toBe(5);
    // Page 3 of 5 -> progression (3-1)/(5-1) = 0.5 -> byte 7500 -> loc 51
    expect(metrics?.location).toBe(51);
    expect(metrics?.totalLocations).toBe(101);

    await engine.close();
    expect(engine.getMetricsIndex()).toBeNull();
  });
});

describe("PdfReaderEngine render hardening & lifecycle guards", () => {
  const dummySource: ReadableBinarySource = {
    fileName: "sample.pdf",
    byteLength: 5,
    mimeType: "application/pdf",
    async readAll() {
      return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    },
  };

  it("lowers DEFAULT_MAX_CANVAS_AREA to 12 MiP headroom", () => {
    expect(DEFAULT_MAX_CANVAS_AREA).toBe(12_582_912);
  });

  it("scales backing canvas by clamped devicePixelRatio and respects maxCanvasArea", async () => {
    const prevDpr = Object.getOwnPropertyDescriptor(globalThis, "devicePixelRatio");
    const renderCalls: Array<Record<string, unknown>> = [];
    const pdfjs: PdfjsModuleLike = {
      getDocument() {
        return {
          promise: Promise.resolve({
            numPages: 1,
            async getPage() {
              return {
                getViewport({ scale }: { scale: number }) {
                  return { width: 500 * scale, height: 500 * scale, scale, rotation: 0 };
                },
                async getTextContent() {
                  return { items: [] };
                },
                render(params: Record<string, unknown>) {
                  renderCalls.push(params);
                  return { promise: Promise.resolve(), cancel: vi.fn() };
                },
                cleanup: vi.fn(),
              };
            },
            async getOutline() {
              return null;
            },
          }),
        };
      },
    };

    try {
      // DPR = 5 should clamp to 3
      Object.defineProperty(globalThis, "devicePixelRatio", {
        value: 5,
        configurable: true,
        writable: true,
      });
      const engine = new PdfReaderEngine({
        workerSrc: "/assets/pdf.worker.mjs",
        pdfjsLoader: async () => pdfjs,
      });
      await engine.open(dummySource);
      const canvas = {
        width: 0,
        height: 0,
        style: { width: "", height: "" },
        getContext: () => ({}),
      };
      await engine.renderPageToCanvas(1, canvas);
      expect(canvas.width).toBe(1500);
      expect(canvas.height).toBe(1500);
      expect(canvas.style.width).toBe("500px");
      expect(canvas.style.height).toBe("500px");
      expect(renderCalls[0]?.transform).toEqual([3, 0, 0, 3, 0, 0]);
      await engine.close();

      // Tight maxCanvasArea = 1_000_000 forces effectiveDpr down from 3 to 2 (500*500*4 = 1_000_000)
      const cappedEngine = new PdfReaderEngine({
        workerSrc: "/assets/pdf.worker.mjs",
        pdfjsLoader: async () => pdfjs,
        maxCanvasArea: 1_000_000,
      });
      await cappedEngine.open(dummySource);
      const cappedCanvas = {
        width: 0,
        height: 0,
        style: { width: "", height: "" },
        getContext: () => ({}),
      };
      await cappedEngine.renderPageToCanvas(1, cappedCanvas);
      expect(cappedCanvas.width * cappedCanvas.height).toBeLessThanOrEqual(1_000_000);
      expect(cappedCanvas.width).toBe(1000);
      expect(cappedCanvas.height).toBe(1000);
      expect(renderCalls[1]?.transform).toEqual([2, 0, 0, 2, 0, 0]);
      await cappedEngine.close();
    } finally {
      if (prevDpr) {
        Object.defineProperty(globalThis, "devicePixelRatio", prevDpr);
      } else {
        delete (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
      }
    }
  });

  it("throws when canvas 2D context is null", async () => {
    const fake = makeFakePdfjs({ numPages: 1 });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.mjs",
      pdfjsLoader: async () => fake.pdfjs,
    });
    await engine.open(dummySource);
    const nullCtxCanvas = { width: 0, height: 0, getContext: () => null };
    await expect(engine.renderPageToCanvas(1, nullCtxCanvas)).rejects.toThrow(/2D canvas context/i);
    await engine.close();
  });

  it("cancels superseded render and swallows RenderingCancelledException", async () => {
    const rejects: Array<(err: Error) => void> = [];
    const resolves: Array<() => void> = [];
    const cancels: Array<ReturnType<typeof vi.fn>> = [];

    const pdfjs: PdfjsModuleLike = {
      getDocument() {
        return {
          promise: Promise.resolve({
            numPages: 2,
            async getPage() {
              return {
                getViewport({ scale }: { scale: number }) {
                  return { width: 100 * scale, height: 100 * scale, scale, rotation: 0 };
                },
                async getTextContent() {
                  return { items: [] };
                },
                render() {
                  const cancel = vi.fn(() => {
                    const err = new Error("Rendering cancelled");
                    err.name = "RenderingCancelledException";
                    rejects[cancels.indexOf(cancel)]?.(err);
                  });
                  cancels.push(cancel);
                  return {
                    promise: new Promise<void>((res, rej) => {
                      resolves.push(res);
                      rejects.push(rej);
                    }),
                    cancel,
                  };
                },
              };
            },
            async getOutline() {
              return null;
            },
          }),
        };
      },
    };

    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.mjs",
      pdfjsLoader: async () => pdfjs,
    });
    await engine.open(dummySource);
    const canvas = { width: 0, height: 0, getContext: () => ({}) };

    const first = engine.renderPageToCanvas(1, canvas);
    await Promise.resolve();
    const second = engine.renderPageToCanvas(2, canvas);
    await Promise.resolve();
    await Promise.resolve();
    resolves[1]?.();

    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(cancels[0]).toHaveBeenCalled();
    await engine.close();
  });

  it("calls page.cleanup() after render, geometry, text, and text-layer inspection", async () => {
    const cleanup = vi.fn();
    const pdfjs: PdfjsModuleLike = {
      getDocument() {
        return {
          promise: Promise.resolve({
            numPages: 1,
            async getPage() {
              return {
                getViewport({ scale }: { scale: number }) {
                  return { width: 100 * scale, height: 100 * scale, scale, rotation: 0 };
                },
                async getTextContent() {
                  return { items: [{ str: "hi" }] };
                },
                render() {
                  return { promise: Promise.resolve(), cancel: vi.fn() };
                },
                cleanup,
              };
            },
            async getOutline() {
              return null;
            },
          }),
        };
      },
    };

    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.mjs",
      pdfjsLoader: async () => pdfjs,
    });
    await engine.open(dummySource);
    // open() calls inspectPageHasText once
    expect(cleanup).toHaveBeenCalledTimes(1);

    await engine.getPageGeometry(1);
    await engine.getPageText(1);
    await engine.pageHasTextLayer(1);
    await engine.renderPageToCanvas(1, { width: 0, height: 0, getContext: () => ({}) });
    expect(cleanup).toHaveBeenCalledTimes(5);
    await engine.close();
  });

  it("renders into an offscreen canvas and blits to target when document.createElement exists", async () => {
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
    const offscreenCtx = { tag: "offscreen" };
    const offscreenCanvas = { width: 0, height: 0, getContext: vi.fn(() => offscreenCtx) };
    const drawImage = vi.fn();
    let seenRenderCanvas: unknown = null;

    const pdfjs: PdfjsModuleLike = {
      getDocument() {
        return {
          promise: Promise.resolve({
            numPages: 1,
            async getPage() {
              return {
                getViewport({ scale }: { scale: number }) {
                  return { width: 200 * scale, height: 100 * scale, scale, rotation: 0 };
                },
                async getTextContent() {
                  return { items: [] };
                },
                render(params: Record<string, unknown>) {
                  seenRenderCanvas = params.canvas;
                  return { promise: Promise.resolve(), cancel: vi.fn() };
                },
              };
            },
            async getOutline() {
              return null;
            },
          }),
        };
      },
    };

    try {
      Object.defineProperty(globalThis, "document", {
        value: { createElement: vi.fn(() => offscreenCanvas) },
        configurable: true,
        writable: true,
      });
      const engine = new PdfReaderEngine({
        workerSrc: "/assets/pdf.worker.mjs",
        pdfjsLoader: async () => pdfjs,
      });
      await engine.open(dummySource);
      const targetCanvas = {
        width: 0,
        height: 0,
        style: { width: "", height: "" },
        getContext: () => ({ drawImage }),
      };
      await engine.renderPageToCanvas(1, targetCanvas);
      expect(seenRenderCanvas).toBe(offscreenCanvas);
      expect(drawImage).toHaveBeenCalledWith(offscreenCanvas, 0, 0);
      expect(targetCanvas.width).toBe(200);
      expect(targetCanvas.height).toBe(100);
      await engine.close();
    } finally {
      if (prevDoc) {
        Object.defineProperty(globalThis, "document", prevDoc);
      } else {
        delete (globalThis as { document?: unknown }).document;
      }
    }
  });

  it("guards open() with openGeneration and destroys stale loadingTask/doc on close or supersede", async () => {
    let resolveRead1!: (data: Uint8Array) => void;
    const source1: ReadableBinarySource = {
      fileName: "first.pdf",
      byteLength: 5,
      mimeType: "application/pdf",
      readAll: () =>
        new Promise<Uint8Array>((res) => {
          resolveRead1 = res;
        }),
    };

    const destroyTask1 = vi.fn(async () => {});
    const destroyDoc1 = vi.fn(async () => {});
    let resolveDoc1!: (doc: { numPages: number; destroy: () => Promise<void> }) => void;
    let markDoc1Started!: () => void;
    const doc1Started = new Promise<void>((res) => {
      markDoc1Started = res;
    });
    let callCount = 0;

    const pdfjs: PdfjsModuleLike = {
      getDocument() {
        callCount++;
        if (callCount === 1) {
          markDoc1Started();
          return {
            promise: new Promise((res) => {
              resolveDoc1 = res as typeof resolveDoc1;
            }),
            destroy: destroyTask1,
          };
        }
        return {
          promise: Promise.resolve({
            numPages: 3,
            async getPage() {
              return {
                getViewport: ({ scale }: { scale: number }) => ({
                  width: 100 * scale,
                  height: 100 * scale,
                  scale,
                  rotation: 0,
                }),
                async getTextContent() {
                  return { items: [] };
                },
              };
            },
            async getOutline() {
              return null;
            },
          }),
          destroy: vi.fn(async () => {}),
        };
      },
    };

    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.mjs",
      pdfjsLoader: async () => pdfjs,
    });
    const events: string[] = [];
    engine.subscribe((e) => events.push(e.type));

    // Case 1: close() during readAll prevents getDocument from being called
    const pendingOpen1 = engine.open(source1);
    await engine.close();
    resolveRead1(new Uint8Array([1, 2, 3]));
    await pendingOpen1;
    expect(callCount).toBe(0);
    expect(events).toEqual([]);

    // Case 2: supersede during loadingTask.promise destroys stale doc/task
    const openA = engine.open(dummySource);
    await doc1Started;
    const openB = engine.open(dummySource);
    resolveDoc1({ numPages: 1, destroy: destroyDoc1 });
    await Promise.all([openA, openB]);

    expect(destroyDoc1).toHaveBeenCalled();
    expect(destroyTask1).toHaveBeenCalled();
    expect(engine.getPageCount()).toBe(3);
    expect(events.filter((e) => e === "ready")).toHaveLength(1);
    await engine.close();
  });

  it("getReadableContent extracts current page text for TTS and returns null for blank/closed PDF", async () => {
    const source = await loadCorpusSource("pdf-text-layer.pdf");
    const engine = new PdfReaderEngine({
      workerSrc: NODE_WORKER_SRC,
      pdfjsLoader: nodePdfjsLoader,
    });
    await engine.open(source);

    const content = await (
      engine as unknown as {
        getReadableContent(): Promise<{ kind: string; text?: string } | null>;
      }
    ).getReadableContent();
    expect(content?.kind).toBe("text");
    expect((content?.text ?? "").length).toBeGreaterThan(0);

    await engine.close();
    const afterClose = await (
      engine as unknown as { getReadableContent(): Promise<unknown> }
    ).getReadableContent();
    expect(afterClose).toBeNull();
  });

  it("detects footnote-like PDF link annotations and emits referenceclick", async () => {
    const { pdfjs } = makeFakePdfjs({
      numPages: 3,
      pageTexts: {
        1: ["Main", "text", "with", "citation"],
        2: ["Second", "page"],
        3: ["Footnote", "1:", "See", "appendix", "for", "details."],
      },
      destinations: {
        fn1: [2, "XYZ", 0, 700, 1],
      },
    });
    const engine = new PdfReaderEngine({
      workerSrc: "/assets/pdf.worker.mjs",
      pdfjsLoader: async () => pdfjs,
    });
    await engine.open({
      fileName: "notes.pdf",
      byteLength: 10,
      mimeType: "application/pdf",
      async readAll() {
        return new Uint8Array(10);
      },
    });

    const events: Array<{ type: string; reference?: unknown }> = [];
    engine.subscribe((e) => events.push(e as { type: string; reference?: unknown }));

    const handled = await engine.handleReferenceLinkClick(
      1,
      {
        id: "annot-1",
        subtype: "Link",
        dest: "fn1",
        title: "1",
        rect: [100, 200, 110, 212],
      },
      { top: 120, left: 240, width: 10, height: 12 },
    );
    expect(handled).toBe(true);
    const refEvent = events.find((e) => e.type === "referenceclick") as
      | {
          type: "referenceclick";
          reference: {
            id: string;
            label: string;
            snippet: string;
            kind?: string;
            targetAnchor?: { format: string; payload: { kind: string; page: number } };
          };
        }
      | undefined;
    expect(refEvent?.reference.label).toBe("1");
    expect(refEvent?.reference.kind).toBe("footnote");
    expect(refEvent?.reference.snippet).toContain("Footnote 1: See appendix for details.");
    expect(refEvent?.reference.targetAnchor?.payload).toEqual({ kind: "pdf", page: 3 });

    // Non-reference destination returns false
    const skipped = await engine.handleReferenceLinkClick(1, {
      subtype: "Link",
      dest: "chapter-2",
      title: "Go to Chapter 2",
      rect: [10, 10, 200, 40],
    });
    expect(skipped).toBe(false);

    expect(detectPdfReferenceAnnotation({ dest: "endnote-4" })).toEqual({
      isReference: true,
      kind: "endnote",
    });
    expect(detectPdfReferenceAnnotation({ dest: "bib12" })).toEqual({
      isReference: true,
      kind: "citation",
    });
    await engine.close();
  });
});
