import type {
  BookRecord,
  ReaderAnchor as ContractReaderAnchor,
  UpsertReadingProgressRequest,
} from "@lector/contracts";
import type {
  NavigableReaderEngine,
  PdfZoomMode,
  ReaderAnchor,
  ReaderAnchorPayload,
  ReaderCapabilities,
  ReaderEngine,
  ReaderLocator,
  ReaderPresentationSettings,
  TocItem,
  ZoomableReaderEngine,
} from "@lector/reader-core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LibraryApiClient } from "../library/api.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { toSafeImportErrorMessage } from "../library/useLibrary.js";
import {
  type CreateEngineForFormatOptions,
  createEngineForFormat,
  createReadableBinarySourceFromFile,
} from "./createEngineForFormat.js";

export const DEFAULT_PROGRESS_DEBOUNCE_MS = 500;

export const EMPTY_CAPABILITIES: ReaderCapabilities = {
  reflowable: false,
  pagination: false,
  fontAdjustment: false,
  themeAdjustment: false,
  textSelection: false,
  zoom: false,
  toc: false,
};

export interface ReaderControlVisibility {
  readonly showLayoutToggle: boolean;
  readonly showPagination: boolean;
  readonly showFontControls: boolean;
  readonly showThemeControl: boolean;
  readonly showZoomControls: boolean;
  readonly showToc: boolean;
}

export function deriveControlVisibility(capabilities: ReaderCapabilities): ReaderControlVisibility {
  return {
    showLayoutToggle: capabilities.pagination && capabilities.reflowable,
    showPagination: capabilities.pagination,
    showFontControls: capabilities.fontAdjustment,
    showThemeControl: capabilities.themeAdjustment,
    showZoomControls: Boolean(capabilities.zoom),
    showToc: Boolean(capabilities.toc),
  };
}

export function toContractAnchor(payload: ReaderAnchorPayload): ContractReaderAnchor {
  switch (payload.kind) {
    case "epub":
      return {
        kind: "epub",
        ...(payload.cfi !== undefined ? { cfi: payload.cfi } : {}),
        ...(payload.href !== undefined ? { href: payload.href } : {}),
        ...(payload.progression !== undefined ? { progression: payload.progression } : {}),
        ...(payload.cssSelector !== undefined ? { cssSelector: payload.cssSelector } : {}),
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
      };
    case "pdf":
      return {
        kind: "pdf",
        page: payload.page,
        ...(payload.rects !== undefined
          ? {
              rects: payload.rects.map(([x, y, width, height]) => ({ x, y, width, height })),
            }
          : {}),
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
      };
    case "txt":
      return {
        kind: "txt",
        offset: payload.startOffset,
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
      };
    case "html":
      return {
        kind: "html",
        selector: payload.cssSelector ?? `offset:${payload.startOffset}`,
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
      };
  }
}

export function fromContractAnchor(anchor: ContractReaderAnchor): ReaderAnchor {
  switch (anchor.kind) {
    case "epub":
      return {
        format: "epub",
        version: 1,
        payload: {
          kind: "epub",
          ...(anchor.cfi !== undefined ? { cfi: anchor.cfi } : {}),
          ...(anchor.href !== undefined ? { href: anchor.href } : {}),
          ...(anchor.progression !== undefined ? { progression: anchor.progression } : {}),
          ...(anchor.cssSelector !== undefined ? { cssSelector: anchor.cssSelector } : {}),
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
        },
      };
    case "pdf":
      return {
        format: "pdf",
        version: 1,
        payload: {
          kind: "pdf",
          page: anchor.page,
          ...(anchor.rects !== undefined
            ? {
                rects: anchor.rects.map(
                  (r) => [r.x, r.y, r.width, r.height] as readonly [number, number, number, number],
                ),
              }
            : {}),
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
        },
      };
    case "txt":
      return {
        format: "txt",
        version: 1,
        payload: {
          kind: "txt",
          startOffset: anchor.offset,
          endOffset: anchor.offset,
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
        },
      };
    case "html": {
      const offsetMatch = /^offset:(\d+)$/.exec(anchor.selector);
      const offset = offsetMatch ? Number(offsetMatch[1]) : 0;
      return {
        format: "html",
        version: 1,
        payload: {
          kind: "html",
          startOffset: offset,
          endOffset: offset,
          cssSelector: anchor.selector,
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
        },
      };
    }
  }
}

export interface ProgressSyncScheduler {
  schedule(bookId: string, payload: UpsertReadingProgressRequest): void;
  flush(): Promise<void>;
  cancel(): void;
}

export function createProgressSyncScheduler(
  api: Pick<LibraryApiClient, "upsertProgress">,
  debounceMs = DEFAULT_PROGRESS_DEBOUNCE_MS,
  onError?: (error: unknown) => void,
): ProgressSyncScheduler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { bookId: string; payload: UpsertReadingProgressRequest } | null = null;

  async function sendPending(): Promise<void> {
    if (!pending) {
      return;
    }
    const current = pending;
    pending = null;
    try {
      await api.upsertProgress(current.bookId, current.payload);
    } catch (error) {
      onError?.(error);
    }
  }

  return {
    schedule(bookId: string, payload: UpsertReadingProgressRequest): void {
      pending = { bookId, payload };
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        void sendPending();
      }, debounceMs);
    },

    async flush(): Promise<void> {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      await sendPending();
    },

    cancel(): void {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      pending = null;
    },
  };
}

export interface ResolveInitialFileResult {
  readonly file: File | null;
  readonly missingFile: boolean;
}

export function resolveSessionBookFile(
  bookId: string,
  fileStore: SessionFileStore,
): ResolveInitialFileResult {
  const file = fileStore.get(bookId) ?? null;
  return {
    file,
    missingFile: file === null,
  };
}

function isNavigableEngine(engine: ReaderEngine): engine is NavigableReaderEngine {
  return "getToc" in engine && typeof (engine as NavigableReaderEngine).getToc === "function";
}

function isZoomableEngine(engine: ReaderEngine): engine is ZoomableReaderEngine {
  return "setZoom" in engine && typeof (engine as ZoomableReaderEngine).setZoom === "function";
}

export interface UseReaderControllerOptions {
  readonly book: BookRecord;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress">;
  readonly fileStore: SessionFileStore;
  readonly debounceMs?: number;
  readonly engineFactory?: (
    format: BookRecord["format"],
    options?: CreateEngineForFormatOptions,
  ) => ReaderEngine;
  readonly pdfWorkerSrc?: string;
}

export interface UseReaderControllerResult {
  readonly status: "idle" | "loading" | "ready" | "missing_file" | "error";
  readonly missingFile: boolean;
  readonly capabilities: ReaderCapabilities;
  readonly controls: ReaderControlVisibility;
  readonly locator: ReaderLocator | null;
  readonly progress: number;
  readonly toc: readonly TocItem[];
  readonly presentation: ReaderPresentationSettings;
  readonly zoom: PdfZoomMode;
  readonly errorMessage: string | null;
  readonly mountRef: (element: HTMLElement | null) => void;
  open(): Promise<void>;
  close(): Promise<void>;
  reselectFile(file: File): Promise<void>;
  goTo(anchor: ReaderAnchor): Promise<void>;
  applyPresentation(settings: ReaderPresentationSettings): Promise<void>;
  setZoom(zoom: PdfZoomMode): Promise<void>;
  stepPage(delta: -1 | 1): Promise<void>;
}

export function useReaderController(
  options: UseReaderControllerOptions,
): UseReaderControllerResult {
  const {
    book,
    api,
    fileStore,
    debounceMs = DEFAULT_PROGRESS_DEBOUNCE_MS,
    engineFactory = createEngineForFormat,
    pdfWorkerSrc,
  } = options;

  const engineRef = useRef<ReaderEngine | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const mountElRef = useRef<HTMLElement | null>(null);
  const schedulerRef = useRef<ProgressSyncScheduler | null>(null);

  const [status, setStatus] = useState<UseReaderControllerResult["status"]>(() =>
    resolveSessionBookFile(book.publicId, fileStore).missingFile ? "missing_file" : "idle",
  );
  const [capabilities, setCapabilities] = useState<ReaderCapabilities>(EMPTY_CAPABILITIES);
  const [locator, setLocator] = useState<ReaderLocator | null>(null);
  const [progress, setProgress] = useState(0);
  const [toc, setToc] = useState<readonly TocItem[]>([]);
  const [presentation, setPresentation] = useState<ReaderPresentationSettings>({
    layout: book.format === "pdf" || book.format === "epub" ? "paginated" : "scroll",
    theme: "light",
    fontSize: 16,
    lineHeight: 1.5,
    margins: 16,
  });
  const [zoom, setZoomState] = useState<PdfZoomMode>({ mode: "fit-width" });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;

  const mountRef = useCallback((element: HTMLElement | null) => {
    mountElRef.current = element;
  }, []);

  const close = useCallback(async () => {
    await schedulerRef.current?.flush();
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    const engine = engineRef.current;
    engineRef.current = null;
    if (engine) {
      await engine.close().catch(() => {});
    }
  }, []);

  const open = useCallback(async () => {
    const resolved = resolveSessionBookFile(book.publicId, fileStore);
    if (resolved.missingFile || !resolved.file) {
      setStatus("missing_file");
      setCapabilities(EMPTY_CAPABILITIES);
      return;
    }

    await close();
    setStatus("loading");
    setErrorMessage(null);

    const scheduler = createProgressSyncScheduler(api, debounceMs);
    schedulerRef.current = scheduler;

    const mountEl = mountElRef.current ?? undefined;
    const engineOptions: CreateEngineForFormatOptions = {
      ...(pdfWorkerSrc !== undefined ? { pdfWorkerSrc } : {}),
      ...(mountEl
        ? {
            txtOptions: { container: mountEl as unknown as { textContent: string | null } },
            htmlOptions: { container: mountEl as unknown as { innerHTML: string } },
            epubOptions: { container: mountEl },
          }
        : {}),
    };

    const engine = engineFactory(book.format, engineOptions);
    engineRef.current = engine;

    unsubscribeRef.current = engine.subscribe((event) => {
      switch (event.type) {
        case "ready":
          setCapabilities(event.capabilities);
          break;
        case "capabilitieschange":
          setCapabilities(event.capabilities);
          break;
        case "locationchange":
          setLocator(event.locator);
          setProgress(event.locator.progression);
          scheduler.schedule(book.publicId, {
            progress: event.locator.progression,
            anchor: toContractAnchor(event.locator.native),
            clientTimestamp: new Date().toISOString(),
          });
          break;
        case "error":
          setErrorMessage(event.error.message);
          break;
      }
    });

    try {
      const source = createReadableBinarySourceFromFile(resolved.file, book.contentFingerprint);
      await engine.open(source);
      setCapabilities(engine.capabilities);

      if (isNavigableEngine(engine)) {
        const nextToc = await engine.getToc().catch(() => []);
        setToc(nextToc);
      } else {
        setToc([]);
      }

      const saved = await api.getProgress(book.publicId).catch(() => null);
      if (saved?.anchor) {
        await engine.goTo(fromContractAnchor(saved.anchor)).catch(() => {});
      }

      await engine.applyPresentation(presentationRef.current);
      const current = await engine.getCurrentLocation();
      setLocator(current);
      setProgress(current?.progression ?? saved?.progress ?? 0);
      setStatus("ready");
    } catch (error) {
      setStatus("error");
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, [api, book, close, debounceMs, engineFactory, fileStore, pdfWorkerSrc]);

  useEffect(() => {
    void open();
    return () => {
      schedulerRef.current?.cancel();
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      const engine = engineRef.current;
      engineRef.current = null;
      if (engine) {
        void engine.close().catch(() => {});
      }
    };
  }, [open]);

  const reselectFile = useCallback(
    async (file: File) => {
      fileStore.set(book.publicId, file);
      await open();
    },
    [book.publicId, fileStore, open],
  );

  const goTo = useCallback(async (anchor: ReaderAnchor) => {
    const engine = engineRef.current;
    if (!engine) {
      return;
    }
    try {
      await engine.goTo(anchor);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  const applyPresentation = useCallback(async (settings: ReaderPresentationSettings) => {
    setPresentation((prev) => ({ ...prev, ...settings }));
    const engine = engineRef.current;
    if (!engine) {
      return;
    }
    try {
      await engine.applyPresentation(settings);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  const setZoom = useCallback(async (nextZoom: PdfZoomMode) => {
    setZoomState(nextZoom);
    const engine = engineRef.current;
    if (!engine || !isZoomableEngine(engine)) {
      return;
    }
    try {
      await engine.setZoom(nextZoom);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  const stepPage = useCallback(
    async (delta: -1 | 1) => {
      const engine = engineRef.current;
      if (!engine || !locator) {
        return;
      }
      if (locator.native.kind === "pdf") {
        const nextPage = Math.max(1, locator.native.page + delta);
        await goTo({ format: "pdf", version: 1, payload: { kind: "pdf", page: nextPage } });
      } else if (locator.native.kind === "epub") {
        const nextProg = Math.max(0, Math.min(1, locator.progression + delta * 0.05));
        await goTo({
          format: "epub",
          version: 1,
          payload: { kind: "epub", progression: nextProg },
        });
      }
    },
    [goTo, locator],
  );

  return {
    status,
    missingFile: status === "missing_file",
    capabilities,
    controls: deriveControlVisibility(capabilities),
    locator,
    progress,
    toc,
    presentation,
    zoom,
    errorMessage,
    mountRef,
    open,
    close,
    reselectFile,
    goTo,
    applyPresentation,
    setZoom,
    stepPage,
  };
}
