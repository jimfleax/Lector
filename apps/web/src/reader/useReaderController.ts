import type { BookRecord, UpsertReadingProgressRequest } from "@lector/contracts";
import type {
  DecoratableReaderEngine,
  NavigableReaderEngine,
  PdfZoomMode,
  ReaderAnchor,
  ReaderCapabilities,
  ReaderDecoration,
  ReaderEngine,
  ReaderLocator,
  ReaderPresentationSettings,
  ReaderSelection,
  TocItem,
  ZoomableReaderEngine,
} from "@lector/reader-core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LibraryApiClient } from "../library/api.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { toSafeImportErrorMessage } from "../library/useLibrary.js";
import { fromContractAnchor, toContractAnchor } from "./anchor-adapters.js";
import {
  type CreateEngineForFormatOptions,
  createEngineForFormat,
  createReadableBinarySourceFromFile,
} from "./createEngineForFormat.js";

export { fromContractAnchor, toContractAnchor } from "./anchor-adapters.js";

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

export type ReaderActivityEvent =
  | {
      readonly type: "locationchange";
      readonly locator: ReaderLocator;
      readonly timestamp: string;
    }
  | {
      readonly type: "selectionchange";
      readonly selection: ReaderSelection | null;
      readonly timestamp: string;
    };

export interface BindReaderEngineEventsOptions {
  readonly bookId: string;
  readonly engine: ReaderEngine;
  readonly scheduler: ProgressSyncScheduler;
  readonly onCapabilitiesChange: (capabilities: ReaderCapabilities) => void;
  readonly onLocatorChange: (locator: ReaderLocator) => void;
  readonly onProgressChange: (progress: number) => void;
  readonly onSelectionChange: (selection: ReaderSelection | null) => void;
  readonly onError: (message: string) => void;
  readonly onActivityEvent?: (event: ReaderActivityEvent) => void;
}

export function bindReaderEngineEvents(options: BindReaderEngineEventsOptions): () => void {
  const {
    bookId,
    engine,
    scheduler,
    onCapabilitiesChange,
    onLocatorChange,
    onProgressChange,
    onSelectionChange,
    onError,
    onActivityEvent,
  } = options;

  return engine.subscribe((event) => {
    switch (event.type) {
      case "ready":
        onCapabilitiesChange(event.capabilities);
        break;
      case "capabilitieschange":
        onCapabilitiesChange(event.capabilities);
        break;
      case "locationchange": {
        const timestamp = new Date().toISOString();
        onLocatorChange(event.locator);
        onProgressChange(event.locator.progression);
        scheduler.schedule(bookId, {
          progress: event.locator.progression,
          anchor: toContractAnchor(event.locator.native),
          clientTimestamp: timestamp,
        });
        onActivityEvent?.({
          type: "locationchange",
          locator: event.locator,
          timestamp,
        });
        break;
      }
      case "selectionchange": {
        const timestamp = new Date().toISOString();
        onSelectionChange(event.selection);
        onActivityEvent?.({
          type: "selectionchange",
          selection: event.selection,
          timestamp,
        });
        break;
      }
      case "error":
        onError(event.error.message);
        break;
    }
  });
}

function isDecoratableEngine(engine: ReaderEngine): engine is DecoratableReaderEngine {
  return (
    "applyDecorations" in engine &&
    typeof (engine as DecoratableReaderEngine).applyDecorations === "function"
  );
}

export async function applyEngineDecorations(
  engine: ReaderEngine | null,
  decorations: readonly ReaderDecoration[],
): Promise<void> {
  if (!engine || !isDecoratableEngine(engine)) {
    return;
  }
  await engine.applyDecorations(decorations);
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
  readonly onActivityEvent?: (event: ReaderActivityEvent) => void;
}

export interface UseReaderControllerResult {
  readonly status: "idle" | "loading" | "ready" | "missing_file" | "error";
  readonly missingFile: boolean;
  readonly capabilities: ReaderCapabilities;
  readonly controls: ReaderControlVisibility;
  readonly locator: ReaderLocator | null;
  readonly progress: number;
  readonly toc: readonly TocItem[];
  readonly selection: ReaderSelection | null;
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
  clearSelection(): void;
  applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void>;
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
    onActivityEvent,
  } = options;

  const engineRef = useRef<ReaderEngine | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const mountElRef = useRef<HTMLElement | null>(null);
  const schedulerRef = useRef<ProgressSyncScheduler | null>(null);
  const onActivityEventRef = useRef(onActivityEvent);
  onActivityEventRef.current = onActivityEvent;

  const [status, setStatus] = useState<UseReaderControllerResult["status"]>(() =>
    resolveSessionBookFile(book.publicId, fileStore).missingFile ? "missing_file" : "idle",
  );
  const [capabilities, setCapabilities] = useState<ReaderCapabilities>(EMPTY_CAPABILITIES);
  const [locator, setLocator] = useState<ReaderLocator | null>(null);
  const [progress, setProgress] = useState(0);
  const [toc, setToc] = useState<readonly TocItem[]>([]);
  const [selection, setSelection] = useState<ReaderSelection | null>(null);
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

    unsubscribeRef.current = bindReaderEngineEvents({
      bookId: book.publicId,
      engine,
      scheduler,
      onCapabilitiesChange: setCapabilities,
      onLocatorChange: setLocator,
      onProgressChange: setProgress,
      onSelectionChange: setSelection,
      onError: setErrorMessage,
      onActivityEvent: (event) => {
        onActivityEventRef.current?.(event);
      },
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

  const clearSelection = useCallback(() => {
    setSelection(null);
  }, []);

  const applyDecorations = useCallback(async (decorations: readonly ReaderDecoration[]) => {
    try {
      await applyEngineDecorations(engineRef.current, decorations);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  return {
    status,
    missingFile: status === "missing_file",
    capabilities,
    controls: deriveControlVisibility(capabilities),
    locator,
    progress,
    toc,
    selection,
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
    clearSelection,
    applyDecorations,
  };
}
