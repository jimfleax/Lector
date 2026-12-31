import type { BookRecord, UpsertReadingProgressRequest } from "@lector/contracts";
import {
  type BookMetricsIndex,
  type DecoratableReaderEngine,
  type MetricsCapableReaderEngine,
  type PdfZoomMode,
  type PositionMetrics,
  type ReadableReaderContent,
  type ReaderAnchor,
  type ReaderCapabilities,
  type ReaderDecoration,
  type ReaderDecorationClick,
  type ReaderEngine,
  type ReaderLocator,
  type ReaderPresentationSettings,
  type ReaderReferencePreview,
  type ReaderSelection,
  type ReadingSpeedSnapshot,
  type ReadingSpeedState,
  type TocItem,
  ONE_COLUMN_LAYOUT_SCALE,
  TWO_COLUMN_LAYOUT_SCALE,
  adaptPresentationForColumnChange,
} from "@lector/reader-core";
import { useCallback, useMemo, useRef, useState } from "react";
import type { LibraryApiClient } from "../library/api.js";
import type { DriveDownloadProgress } from "../drive/drive-downloader.js";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { hasGoogleDriveSource, isPersistentFileStore } from "../library/useBookTransfers.js";
import { toSafeImportErrorMessage } from "../library/useLibrary.js";
import { toContractAnchor } from "./anchor-adapters.js";
import {
  isBrowserOffline,
  isReadingProgressRecord,
  markLocalProgressSynced,
  readLocalProgress,
  writeLocalProgress,
} from "./progress-store.js";
import {
  type CloudProgressConflict,
  type ReturnAnchor,
  resolveProgressToPersist,
} from "./return-anchor-store.js";
import type { CreateEngineForFormatOptions } from "./createEngineForFormat.js";
import {
  useReaderEngineLifecycle,
  isZoomableEngine,
} from "./controller/useReaderEngineLifecycle.js";
import { useReaderFileResolver } from "./controller/useReaderFileResolver.js";
import { useReaderReadingSpeed } from "./controller/useReaderReadingSpeed.js";
import { READER_THEMES } from "./reader-themes.js";
import {
  clearAllReaderTextSelections,
  isFontCapableEngine,
  isStepPageEngine,
} from "./reader-ui-constants.js";
import {
  readPrefersDark,
  readStoredColumnCount,
  readStoredPresentation,
  readStoredTheme,
  readStoredZoom,
  writeStoredColumnCount,
  writeStoredPresentation,
  writeStoredTheme,
  writeStoredZoom,
} from "./useReaderPreferences.js";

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
  readonly showColumnToggle: boolean;
  readonly showPagination: boolean;
  readonly showFontControls: boolean;
  readonly showThemeControl: boolean;
  readonly showZoomControls: boolean;
  readonly showToc: boolean;
}

export function deriveControlVisibility(capabilities: ReaderCapabilities): ReaderControlVisibility {
  return {
    showLayoutToggle: capabilities.pagination && capabilities.reflowable,
    showColumnToggle: capabilities.reflowable,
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
  readonly accountId?: string | null;
  readonly engine: ReaderEngine;
  readonly scheduler: ProgressSyncScheduler;
  readonly onCapabilitiesChange: (capabilities: ReaderCapabilities) => void;
  readonly onLocatorChange: (locator: ReaderLocator) => void;
  readonly onProgressChange: (progress: number) => void;
  readonly onSelectionChange: (selection: ReaderSelection | null) => void;
  readonly onDecorationClick?: ((click: ReaderDecorationClick | null) => void) | undefined;
  readonly onReferenceClick?: ((reference: ReaderReferencePreview | null) => void) | undefined;
  readonly onError: (message: string) => void;
  readonly onActivityEvent?: (event: ReaderActivityEvent) => void;
  readonly onMetricsChange?: ((metrics: PositionMetrics | null) => void) | undefined;
  readonly onReadingSpeedPosition?:
    | ((metrics: PositionMetrics, timestampMs: number) => void)
    | undefined;
  readonly shouldSyncProgress?: () => boolean;
  readonly getReturnAnchor?: (() => ReturnAnchor | null | undefined) | undefined;
}

function isMetricsCapableEngine(engine: ReaderEngine): engine is MetricsCapableReaderEngine {
  return (
    "getMetricsIndex" in engine &&
    typeof (engine as MetricsCapableReaderEngine).getMetricsIndex === "function"
  );
}

function resolveEnginePositionMetrics(
  engine: ReaderEngine,
  locator: ReaderLocator,
): PositionMetrics | null {
  if (!isMetricsCapableEngine(engine) || typeof engine.getPositionMetrics !== "function") {
    return null;
  }
  return engine.getPositionMetrics(locator);
}

export function bindReaderEngineEvents(options: BindReaderEngineEventsOptions): () => void {
  const {
    bookId,
    accountId = null,
    engine,
    scheduler,
    onCapabilitiesChange,
    onLocatorChange,
    onProgressChange,
    onSelectionChange,
    onDecorationClick,
    onReferenceClick,
    onError,
    onActivityEvent,
    onMetricsChange,
    onReadingSpeedPosition,
    shouldSyncProgress,
    getReturnAnchor,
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
        const nowMs = Date.now();
        const timestamp = new Date(nowMs).toISOString();
        onLocatorChange(event.locator);
        onProgressChange(event.locator.progression);
        const metrics = resolveEnginePositionMetrics(engine, event.locator);
        onMetricsChange?.(metrics);
        const isLive = !shouldSyncProgress || shouldSyncProgress();
        if (isLive) {
          if (metrics?.hasWordCounts) {
            onReadingSpeedPosition?.(metrics, nowMs);
          }
          const activeReturn = getReturnAnchor?.();
          const guardedProgress = resolveProgressToPersist(event.locator.progression, activeReturn);
          if (!activeReturn) {
            const payload: UpsertReadingProgressRequest = {
              progress: guardedProgress,
              anchor: toContractAnchor(event.locator.native),
              clientTimestamp: timestamp,
            };
            writeLocalProgress(
              bookId,
              {
                progress: payload.progress,
                anchor: payload.anchor,
                clientTimestamp: timestamp,
                lastReadAt: timestamp,
                pendingSync: true,
              },
              accountId,
            );
            scheduler.schedule(bookId, payload);
          }
        }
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
        if (event.selection !== null) {
          onDecorationClick?.(null);
          onReferenceClick?.(null);
        }
        onActivityEvent?.({
          type: "selectionchange",
          selection: event.selection,
          timestamp,
        });
        break;
      }
      case "decorationclick": {
        onDecorationClick?.({
          decorationId: event.decorationId,
          ...(event.rect !== undefined ? { rect: event.rect } : {}),
        });
        break;
      }
      case "referenceclick": {
        onReferenceClick?.(event.reference);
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
  accountId?: string | null,
): ProgressSyncScheduler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { bookId: string; payload: UpsertReadingProgressRequest } | null = null;

  async function sendPending(): Promise<void> {
    if (!pending) {
      return;
    }
    const current = pending;
    pending = null;
    if (isBrowserOffline()) {
      return;
    }
    try {
      const saved = await api.upsertProgress(current.bookId, current.payload);
      if (isReadingProgressRecord(saved)) {
        markLocalProgressSynced(current.bookId, saved, accountId);
      }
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

export interface UseReaderControllerOptions {
  readonly book: BookRecord;
  readonly accountId?: string | null;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress">;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly debounceMs?: number;
  readonly engineFactory?: (
    format: BookRecord["format"],
    options?: CreateEngineForFormatOptions,
  ) => ReaderEngine;
  readonly pdfWorkerSrc?: string;
  readonly onActivityEvent?: (event: ReaderActivityEvent) => void;
  readonly driveConnected?: boolean;
  readonly driveLoading?: boolean;
  readonly driveError?: string | null;
  readonly onDownloadFromDrive?: (
    book: BookRecord,
    signal: AbortSignal,
    onProgress: (progress: DriveDownloadProgress) => void,
  ) => Promise<File | null>;
  readonly onBookOpened?: (book: BookRecord) => void;
  readonly onFileAttached?: (book: BookRecord, file: File) => void;
  readonly remoteGlobalReadingSpeedWpm?: number | undefined;
  readonly onReadingSpeedUpdated?:
    | ((snapshot: ReadingSpeedSnapshot, calibratedGlobalWpm?: number) => void)
    | undefined;
  readonly onReadingSpeedReset?: (() => void) | undefined;
  readonly getReturnAnchor?: (() => ReturnAnchor | null | undefined) | undefined;
}

export type ReaderStatus =
  | "idle"
  | "loading"
  | "waiting_for_drive"
  | "downloading"
  | "download_error"
  | "ready"
  | "missing_file"
  | "error";

export interface UseReaderControllerResult {
  readonly status: ReaderStatus;
  readonly missingFile: boolean;
  readonly downloadProgress: DriveDownloadProgress | null;
  readonly capabilities: ReaderCapabilities;
  readonly controls: ReaderControlVisibility;
  readonly locator: ReaderLocator | null;
  readonly progress: number;
  readonly metricsIndex?: BookMetricsIndex | null | undefined;
  readonly positionMetrics?: PositionMetrics | null | undefined;
  readonly readingSpeed?: ReadingSpeedState | undefined;
  readonly resetReadingSpeed?: (() => void) | undefined;
  readonly applyReadingSpeedSnapshot?: ((snapshot: ReadingSpeedSnapshot) => void) | undefined;
  readonly toc: readonly TocItem[];
  readonly selection: ReaderSelection | null;
  readonly activeDecorationClick?: ReaderDecorationClick | null | undefined;
  readonly activeReference?: ReaderReferencePreview | null | undefined;
  readonly cloudSyncConflict?: CloudProgressConflict | null | undefined;
  readonly presentation: ReaderPresentationSettings;
  readonly zoom: PdfZoomMode;
  readonly errorMessage: string | null;
  readonly mountRef: (element: HTMLElement | null) => void;
  open(): Promise<void>;
  close(): Promise<void>;
  cancelDownload(): void;
  reselectFile(file: File): Promise<void>;
  goTo(anchor: ReaderAnchor): Promise<void>;
  applyPresentation(settings: ReaderPresentationSettings): Promise<void>;
  setZoom(zoom: PdfZoomMode): Promise<void>;
  stepPage(delta: -1 | 1): Promise<void>;
  clearSelection(): void;
  clearActiveDecorationClick?(): void;
  clearActiveReference?(): void;
  clearCloudSyncConflict?(): void;
  applyDecorations(decorations: readonly ReaderDecoration[]): Promise<void>;
  registerFontFace?(
    family: string,
    data: Blob | ArrayBuffer,
    descriptors?: FontFaceDescriptors,
  ): Promise<void>;
  getReadableContent?(): Promise<ReadableReaderContent | null>;
  revealReadableRange?(range: unknown): Promise<void>;
}

export function useReaderController(
  options: UseReaderControllerOptions,
): UseReaderControllerResult {
  const {
    book,
    accountId = null,
    api,
    fileStore,
    debounceMs = DEFAULT_PROGRESS_DEBOUNCE_MS,
    engineFactory,
    pdfWorkerSrc,
    onActivityEvent,
    driveConnected = false,
    driveLoading = false,
    driveError = null,
    onDownloadFromDrive,
    onBookOpened,
    onFileAttached,
    remoteGlobalReadingSpeedWpm,
    onReadingSpeedUpdated,
    onReadingSpeedReset,
    getReturnAnchor,
  } = options;

  const mountElRef = useRef<HTMLElement | null>(null);
  const onFileAttachedRef = useRef(onFileAttached);
  onFileAttachedRef.current = onFileAttached;

  const [status, setStatus] = useState<ReaderStatus>(() => {
    if (!resolveSessionBookFile(book.publicId, fileStore).missingFile) {
      return "idle";
    }
    if (isPersistentFileStore(fileStore) && fileStore.backend === "opfs") {
      return "loading";
    }
    if (hasGoogleDriveSource(book) && onDownloadFromDrive) {
      if (driveLoading) {
        return "waiting_for_drive";
      }
      if (driveConnected) {
        return "loading";
      }
    }
    return "missing_file";
  });
  const [downloadProgress, setDownloadProgress] = useState<DriveDownloadProgress | null>(null);
  const [capabilities, setCapabilities] = useState<ReaderCapabilities>(EMPTY_CAPABILITIES);
  const [locator, setLocator] = useState<ReaderLocator | null>(null);
  const locatorRef = useRef<ReaderLocator | null>(locator);
  locatorRef.current = locator;
  const [progress, setProgress] = useState(
    () => readLocalProgress(book.publicId, accountId)?.progress ?? 0,
  );
  const [metricsIndex, setMetricsIndex] = useState<BookMetricsIndex | null>(null);
  const [positionMetrics, setPositionMetrics] = useState<PositionMetrics | null>(null);
  const [toc, setToc] = useState<readonly TocItem[]>([]);
  const [selection, setSelection] = useState<ReaderSelection | null>(null);
  const [activeDecorationClick, setActiveDecorationClick] = useState<ReaderDecorationClick | null>(
    null,
  );
  const [activeReference, setActiveReference] = useState<ReaderReferencePreview | null>(null);
  const [cloudSyncConflict, setCloudSyncConflict] = useState<CloudProgressConflict | null>(null);
  const [presentation, setPresentation] = useState<ReaderPresentationSettings>(() => {
    const stored = readStoredPresentation();
    const storedCols = stored.columnCount ?? readStoredColumnCount();
    const storedTheme = stored.theme ?? readStoredTheme(readPrefersDark());
    const defaultLayout =
      book.format === "pdf"
        ? "paginated"
        : book.format === "epub"
          ? (stored.layout ?? "paginated")
          : "scroll";
    const scale = storedCols === 1 ? ONE_COLUMN_LAYOUT_SCALE : TWO_COLUMN_LAYOUT_SCALE;
    return {
      layout: defaultLayout,
      columnCount: storedCols,
      theme: storedTheme,
      fontSize: stored.fontSize ?? 18,
      lineHeight: stored.lineHeight ?? scale.defaultLineHeight,
      margins: stored.margins ?? scale.margins.defaultValue,
      measureCh: stored.measureCh ?? scale.measureCh.defaultValue,
      ...(stored.letterSpacing !== undefined ? { letterSpacing: stored.letterSpacing } : {}),
      ...(stored.textAlign !== undefined ? { textAlign: stored.textAlign } : {}),
    };
  });
  const [zoom, setZoomState] = useState<PdfZoomMode>(() => readStoredZoom());
  const zoomRef = useRef<PdfZoomMode>(zoom);
  zoomRef.current = zoom;
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;

  const fileResolver = useReaderFileResolver();
  const speed = useReaderReadingSpeed({
    bookId: book.publicId,
    accountId,
    remoteGlobalReadingSpeedWpm,
    onReadingSpeedUpdated,
    onReadingSpeedReset,
  });

  const { engineRef, open, close } = useReaderEngineLifecycle({
    book,
    accountId,
    api,
    fileStore,
    debounceMs,
    engineFactory,
    pdfWorkerSrc,
    driveConnected,
    driveLoading,
    driveError,
    onDownloadFromDrive,
    onBookOpened,
    onActivityEvent,
    getReturnAnchor,
    onReadingSpeedPosition: speed.recordPosition,
    seedInitialPosition: speed.seedInitialPosition,
    pauseEstimator: speed.pauseEstimator,
    fileResolver,
    mountElRef,
    presentationRef,
    zoomRef,
    emptyCapabilities: EMPTY_CAPABILITIES,
    status,
    setStatus,
    setDownloadProgress,
    setCapabilities,
    setLocator,
    setProgress,
    setMetricsIndex,
    setPositionMetrics,
    setToc,
    setSelection,
    setActiveDecorationClick,
    setActiveReference,
    setCloudSyncConflict,
    setErrorMessage,
    createScheduler: createProgressSyncScheduler,
    bindEvents: bindReaderEngineEvents,
  });

  const mountRef = useCallback((element: HTMLElement | null) => {
    mountElRef.current = element;
  }, []);

  const fileStoreRef = useRef(fileStore);
  fileStoreRef.current = fileStore;
  const bookRef = useRef(book);
  bookRef.current = book;

  const reselectFile = useCallback(
    async (file: File) => {
      const store = fileStoreRef.current;
      const activeBook = bookRef.current;
      if (isPersistentFileStore(store)) {
        await store.saveFile(activeBook.publicId, file);
      } else {
        store.set(activeBook.publicId, file);
      }
      onFileAttachedRef.current?.(activeBook, file);
      await open();
    },
    [open],
  );

  const goTo = useCallback(
    async (anchor: ReaderAnchor) => {
      const engine = engineRef.current;
      if (!engine) {
        return;
      }
      speed.notifyJump();
      try {
        await engine.goTo(anchor);
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      }
    },
    [engineRef, speed],
  );

  const applyPresentation = useCallback(
    async (settings: ReaderPresentationSettings) => {
      const nextSettings = adaptPresentationForColumnChange(presentationRef.current, settings);
      presentationRef.current = nextSettings;
      setPresentation(nextSettings);
      writeStoredPresentation(nextSettings);
      if (nextSettings.columnCount === 1 || nextSettings.columnCount === 2) {
        writeStoredColumnCount(nextSettings.columnCount);
      }
      if (typeof nextSettings.theme === "string" && nextSettings.theme in READER_THEMES) {
        writeStoredTheme(nextSettings.theme as keyof typeof READER_THEMES);
      }
      const engine = engineRef.current;
      if (!engine) {
        return;
      }
      speed.notifyReflow();
      try {
        await engine.applyPresentation(nextSettings);
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      }
    },
    [engineRef, speed],
  );

  const setZoom = useCallback(
    async (nextZoom: PdfZoomMode) => {
      zoomRef.current = nextZoom;
      setZoomState(nextZoom);
      writeStoredZoom(nextZoom);
      const engine = engineRef.current;
      if (!engine || !isZoomableEngine(engine)) {
        return;
      }
      try {
        await engine.setZoom(nextZoom);
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      }
    },
    [engineRef],
  );

  // Mirror locator in ref so stepPage maintains a stable identity across page turns (RD-14).
  const stepPage = useCallback(
    async (delta: -1 | 1) => {
      const engine = engineRef.current;
      if (!engine) {
        return;
      }
      if (isStepPageEngine(engine)) {
        try {
          await engine.stepPage(delta);
        } catch (error) {
          setErrorMessage(toSafeImportErrorMessage(error));
        }
        return;
      }
      const currentLocator = locatorRef.current;
      if (!currentLocator) {
        return;
      }
      if (currentLocator.native.kind === "pdf") {
        const nextPage = Math.max(1, currentLocator.native.page + delta);
        await goTo({ format: "pdf", version: 1, payload: { kind: "pdf", page: nextPage } });
      } else if (currentLocator.native.kind === "epub") {
        const nextProg = Math.max(0, Math.min(1, currentLocator.progression + delta * 0.05));
        await goTo({
          format: "epub",
          version: 1,
          payload: { kind: "epub", progression: nextProg },
        });
      }
    },
    [engineRef, goTo],
  );

  const clearSelection = useCallback(() => {
    clearAllReaderTextSelections(mountElRef.current);
    setSelection(null);
  }, []);

  const clearActiveDecorationClick = useCallback(() => {
    setActiveDecorationClick(null);
  }, []);

  const clearActiveReference = useCallback(() => {
    setActiveReference(null);
  }, []);

  const clearCloudSyncConflict = useCallback(() => {
    setCloudSyncConflict(null);
  }, []);

  const applyDecorations = useCallback(
    async (decorations: readonly ReaderDecoration[]) => {
      try {
        await applyEngineDecorations(engineRef.current, decorations);
      } catch (error) {
        setErrorMessage(toSafeImportErrorMessage(error));
      }
    },
    [engineRef],
  );

  const registerFontFace = useCallback(
    async (family: string, data: Blob | ArrayBuffer, descriptors?: FontFaceDescriptors) => {
      const engine = engineRef.current;
      if (!isFontCapableEngine(engine)) {
        return;
      }
      await engine.registerFontFace(family, data, descriptors);
    },
    [engineRef],
  );

  const getReadableContent = useCallback(async (): Promise<ReadableReaderContent | null> => {
    const engine = engineRef.current;
    if (!engine || !("getReadableContent" in engine)) {
      return null;
    }
    const fn = (
      engine as {
        getReadableContent?: () => Promise<ReadableReaderContent | null>;
      }
    ).getReadableContent;
    if (typeof fn !== "function") {
      return null;
    }
    try {
      return await fn.call(engine);
    } catch {
      return null;
    }
  }, [engineRef]);

  const revealReadableRange = useCallback(
    async (range: unknown): Promise<void> => {
      const engine = engineRef.current;
      if (!engine || !("revealReadableRange" in engine)) {
        return;
      }
      const fn = (
        engine as {
          revealReadableRange?: (r: unknown) => Promise<void>;
        }
      ).revealReadableRange;
      if (typeof fn === "function") {
        try {
          await fn.call(engine, range);
        } catch {
          // Ignore reveal errors on detached docs.
        }
      }
    },
    [engineRef],
  );

  const controls = useMemo(() => deriveControlVisibility(capabilities), [capabilities]);

  return useMemo(
    () => ({
      status,
      missingFile: status === "missing_file" || status === "download_error",
      downloadProgress,
      capabilities,
      controls,
      locator,
      progress,
      metricsIndex,
      positionMetrics,
      readingSpeed: speed.readingSpeed,
      resetReadingSpeed: speed.resetReadingSpeed,
      applyReadingSpeedSnapshot: speed.applyReadingSpeedSnapshot,
      toc,
      selection,
      activeDecorationClick,
      activeReference,
      cloudSyncConflict,
      presentation,
      zoom,
      errorMessage,
      mountRef,
      open,
      close,
      cancelDownload: fileResolver.cancelDownload,
      reselectFile,
      goTo,
      applyPresentation,
      setZoom,
      stepPage,
      clearSelection,
      clearActiveDecorationClick,
      clearActiveReference,
      clearCloudSyncConflict,
      applyDecorations,
      registerFontFace,
      getReadableContent,
      revealReadableRange,
    }),
    [
      activeDecorationClick,
      activeReference,
      applyDecorations,
      applyPresentation,
      capabilities,
      clearActiveDecorationClick,
      clearActiveReference,
      clearCloudSyncConflict,
      clearSelection,
      close,
      cloudSyncConflict,
      controls,
      downloadProgress,
      errorMessage,
      fileResolver.cancelDownload,
      getReadableContent,
      goTo,
      locator,
      metricsIndex,
      mountRef,
      open,
      positionMetrics,
      presentation,
      progress,
      registerFontFace,
      reselectFile,
      revealReadableRange,
      selection,
      setZoom,
      speed.applyReadingSpeedSnapshot,
      speed.readingSpeed,
      speed.resetReadingSpeed,
      status,
      stepPage,
      toc,
      zoom,
    ],
  );
}
