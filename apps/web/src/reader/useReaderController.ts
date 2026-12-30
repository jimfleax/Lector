import type { BookRecord, ReadingProgress, UpsertReadingProgressRequest } from "@lector/contracts";
import {
  type BookMetricsIndex,
  type DecoratableReaderEngine,
  type MetricsCapableReaderEngine,
  type NavigableReaderEngine,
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
  type ReadingSpeedEstimator,
  type ReadingSpeedSnapshot,
  type ReadingSpeedState,
  type TocItem,
  ONE_COLUMN_LAYOUT_SCALE,
  TWO_COLUMN_LAYOUT_SCALE,
  type ZoomableReaderEngine,
  adaptPresentationForColumnChange,
  createReadingSpeedEstimator,
} from "@lector/reader-core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LibraryApiClient } from "../library/api.js";
import type { DriveDownloadProgress } from "../drive/drive-downloader.js";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { hasGoogleDriveSource, isPersistentFileStore } from "../library/useBookTransfers.js";
import { toSafeImportErrorMessage } from "../library/useLibrary.js";
import { fromContractAnchor, toContractAnchor } from "./anchor-adapters.js";
import {
  isBrowserOffline,
  isReadingProgressRecord,
  markLocalProgressSynced,
  readLocalProgress,
  reconcileServerProgress,
  toUpsertProgressPayload,
  writeLocalProgress,
} from "./progress-store.js";
import {
  clearBookReadingSpeed,
  readBookReadingSpeed,
  readGlobalReadingSpeedWpm,
  writeBookReadingSpeed,
  writeGlobalReadingSpeedWpm,
} from "./reading-speed-store.js";
import {
  type CloudProgressConflict,
  type ReturnAnchor,
  detectCloudProgressConflict,
  resolveProgressToPersist,
} from "./return-anchor-store.js";
import {
  type CreateEngineForFormatOptions,
  createEngineForFormat,
  createReadableBinarySourceFromFile,
} from "./createEngineForFormat.js";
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

const LIVE_PROGRESS_TIMEOUT_MS = 3000;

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
          const guardedProgress = resolveProgressToPersist(
            event.locator.progression,
            activeReturn,
          );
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

function isNavigableEngine(engine: ReaderEngine): engine is NavigableReaderEngine {
  return "getToc" in engine && typeof (engine as NavigableReaderEngine).getToc === "function";
}

function isZoomableEngine(engine: ReaderEngine): engine is ZoomableReaderEngine {
  return "setZoom" in engine && typeof (engine as ZoomableReaderEngine).setZoom === "function";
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

export interface UseReaderControllerResult {
  readonly status:
    | "idle"
    | "loading"
    | "waiting_for_drive"
    | "downloading"
    | "download_error"
    | "ready"
    | "missing_file"
    | "error";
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
  setPageTurnAnimated?(animated: boolean): void;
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
    engineFactory = createEngineForFormat,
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
  } = options;

  const onReadingSpeedUpdatedRef = useRef(onReadingSpeedUpdated);
  onReadingSpeedUpdatedRef.current = onReadingSpeedUpdated;
  const onReadingSpeedResetRef = useRef(onReadingSpeedReset);
  onReadingSpeedResetRef.current = onReadingSpeedReset;
  const remoteGlobalWpmRef = useRef(remoteGlobalReadingSpeedWpm);
  remoteGlobalWpmRef.current = remoteGlobalReadingSpeedWpm;

  const engineRef = useRef<ReaderEngine | null>(null);
  const pageTurnAnimatedRef = useRef(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const mountElRef = useRef<HTMLElement | null>(null);
  const schedulerRef = useRef<ProgressSyncScheduler | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const isRestoringProgressRef = useRef(false);
  const openSeqRef = useRef(0);
  const hasResolvedLocalFileRef = useRef(false);
  const onActivityEventRef = useRef(onActivityEvent);
  onActivityEventRef.current = onActivityEvent;
  const onDownloadFromDriveRef = useRef(onDownloadFromDrive);
  onDownloadFromDriveRef.current = onDownloadFromDrive;
  const onBookOpenedRef = useRef(onBookOpened);
  onBookOpenedRef.current = onBookOpened;
  const getReturnAnchorRef = useRef(options.getReturnAnchor);
  getReturnAnchorRef.current = options.getReturnAnchor;
  const onFileAttachedRef = useRef(onFileAttached);
  onFileAttachedRef.current = onFileAttached;
  const driveConnectedRef = useRef(driveConnected);
  driveConnectedRef.current = driveConnected;
  const driveLoadingRef = useRef(driveLoading);
  driveLoadingRef.current = driveLoading;
  const driveErrorRef = useRef(driveError);
  driveErrorRef.current = driveError;

  const [status, setStatus] = useState<UseReaderControllerResult["status"]>(() => {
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
  const [progress, setProgress] = useState(
    () => readLocalProgress(book.publicId, accountId)?.progress ?? 0,
  );
  const [metricsIndex, setMetricsIndex] = useState<BookMetricsIndex | null>(null);
  const [positionMetrics, setPositionMetrics] = useState<PositionMetrics | null>(null);
  const speedEstimatorRef = useRef<ReadingSpeedEstimator | null>(null);
  const speedEstimatorKeyRef = useRef<string | null>(null);
  const estimatorKey = `${accountId ?? ""}:${book.publicId}`;
  const createEstimatorForBook = useCallback(() => {
    const snapshot = readBookReadingSpeed(book.publicId, accountId);
    const localGlobal = readGlobalReadingSpeedWpm(accountId);
    const globalBaselineWpm = localGlobal ?? remoteGlobalWpmRef.current;
    return createReadingSpeedEstimator({
      ...(snapshot ? { snapshot } : {}),
      ...(globalBaselineWpm !== undefined ? { globalBaselineWpm } : {}),
    });
  }, [accountId, book.publicId]);
  if (speedEstimatorRef.current === null) {
    speedEstimatorRef.current = createEstimatorForBook();
    speedEstimatorKeyRef.current = estimatorKey;
  }
  const [readingSpeed, setReadingSpeed] = useState<ReadingSpeedState>(() =>
    (speedEstimatorRef.current as ReadingSpeedEstimator).getState(),
  );
  useEffect(() => {
    if (speedEstimatorKeyRef.current === estimatorKey && speedEstimatorRef.current !== null) {
      return;
    }
    const nextEstimator = createEstimatorForBook();
    speedEstimatorRef.current = nextEstimator;
    speedEstimatorKeyRef.current = estimatorKey;
    setReadingSpeed(nextEstimator.getState());
  }, [createEstimatorForBook, estimatorKey]);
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

  const mountRef = useCallback((element: HTMLElement | null) => {
    mountElRef.current = element;
  }, []);

  const cancelDownload = useCallback(() => {
    downloadAbortRef.current?.abort();
  }, []);

  const close = useCallback(async () => {
    downloadAbortRef.current?.abort();
    downloadAbortRef.current = null;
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
    const seq = ++openSeqRef.current;
    await close();
    if (seq !== openSeqRef.current) {
      return;
    }
    setErrorMessage(null);
    setDownloadProgress(null);

    // 1. Check in-memory session cache first.
    let resolvedFile: File | null = fileStore.get(book.publicId) ?? null;

    // 2. Check OPFS persistent storage next (survives reloads).
    if (!resolvedFile && isPersistentFileStore(fileStore)) {
      setStatus("loading");
      resolvedFile = (await fileStore.getFileAsync(book.publicId).catch(() => undefined)) ?? null;
    }

    // 3. Wait for Google Drive connection if still loading asynchronously.
    if (
      !resolvedFile &&
      hasGoogleDriveSource(book) &&
      onDownloadFromDriveRef.current &&
      driveLoadingRef.current
    ) {
      hasResolvedLocalFileRef.current = false;
      setStatus("waiting_for_drive");
      setCapabilities(EMPTY_CAPABILITIES);
      return;
    }

    // 4. Auto-download from Google Drive when missing locally.
    if (
      !resolvedFile &&
      driveConnectedRef.current &&
      hasGoogleDriveSource(book) &&
      onDownloadFromDriveRef.current
    ) {
      const controller = new AbortController();
      downloadAbortRef.current = controller;
      setStatus("downloading");
      setDownloadProgress({ loadedBytes: 0, totalBytes: book.fileSizeBytes ?? null, fraction: 0 });
      try {
        resolvedFile = await onDownloadFromDriveRef.current(book, controller.signal, (progress) => {
          if (!controller.signal.aborted && seq === openSeqRef.current) {
            setDownloadProgress(progress);
          }
        });
      } catch (err) {
        if (seq !== openSeqRef.current) {
          return;
        }
        if (controller.signal.aborted) {
          setDownloadProgress(null);
          setStatus("missing_file");
          setCapabilities(EMPTY_CAPABILITIES);
          return;
        }
        setDownloadProgress(null);
        setStatus("download_error");
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : "Couldn't download this book from Google Drive. Check your connection and try again.",
        );
        return;
      } finally {
        if (downloadAbortRef.current === controller) {
          downloadAbortRef.current = null;
        }
        if (seq === openSeqRef.current) {
          setDownloadProgress(null);
        }
      }
      if (seq !== openSeqRef.current) {
        return;
      }
      if (controller.signal.aborted) {
        setStatus("missing_file");
        setCapabilities(EMPTY_CAPABILITIES);
        return;
      }
    }

    if (!resolvedFile) {
      hasResolvedLocalFileRef.current = false;
      setStatus("missing_file");
      setCapabilities(EMPTY_CAPABILITIES);
      return;
    }

    hasResolvedLocalFileRef.current = true;
    setStatus("loading");

    const scheduler = createProgressSyncScheduler(api, debounceMs, undefined, accountId);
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
    if ("setPageTurnAnimated" in engine) {
      const setAnimated = (engine as { setPageTurnAnimated?: (animated: boolean) => void })
        .setPageTurnAnimated;
      if (typeof setAnimated === "function") {
        setAnimated.call(engine, pageTurnAnimatedRef.current);
      }
    }

    isRestoringProgressRef.current = true;
    unsubscribeRef.current = bindReaderEngineEvents({
      bookId: book.publicId,
      accountId,
      engine,
      scheduler,
      onCapabilitiesChange: setCapabilities,
      onLocatorChange: setLocator,
      onProgressChange: setProgress,
      onSelectionChange: setSelection,
      onDecorationClick: setActiveDecorationClick,
      onReferenceClick: setActiveReference,
      onError: setErrorMessage,
      onMetricsChange: setPositionMetrics,
      onReadingSpeedPosition: (metrics, timestampMs) => {
        const estimator = speedEstimatorRef.current;
        if (!estimator) return;
        const result = estimator.recordPosition({
          timestampMs,
          wordOffset: metrics.wordOffset,
          sectionIndex: metrics.sectionIndex,
        });
        if (!result.accepted) return;
        const nextState = estimator.getState();
        const snapshot = estimator.toSnapshot();
        writeBookReadingSpeed(book.publicId, snapshot, accountId);
        let calibratedGlobalWpm: number | undefined;
        if (nextState.status === "calibrated") {
          const prevGlobal = readGlobalReadingSpeedWpm(accountId);
          calibratedGlobalWpm =
            prevGlobal !== null
              ? Math.round(prevGlobal * 0.7 + nextState.effectiveWpm * 0.3)
              : nextState.effectiveWpm;
          writeGlobalReadingSpeedWpm(calibratedGlobalWpm, accountId);
        }
        setReadingSpeed(nextState);
        onReadingSpeedUpdatedRef.current?.(snapshot, calibratedGlobalWpm);
      },
      shouldSyncProgress: () => !isRestoringProgressRef.current,
      getReturnAnchor: () => getReturnAnchorRef.current?.(),
      onActivityEvent: (event) => {
        onActivityEventRef.current?.(event);
      },
    });

    try {
      const source = createReadableBinarySourceFromFile(resolvedFile, book.contentFingerprint);
      const localSaved = readLocalProgress(book.publicId, accountId);
      if (localSaved) {
        setProgress(localSaved.progress);
      }

      // Start live fetch in parallel with engine open so both settle together.
      const liveFetchPromise: Promise<
        { readonly ok: true; readonly record: ReadingProgress | null } | { readonly ok: false }
      > = isBrowserOffline()
        ? Promise.resolve({ ok: false })
        : api.getProgress(book.publicId).then(
            (record) => ({ ok: true as const, record }),
            () => ({ ok: false as const }),
          );

      await engine.open(source);
      if (seq !== openSeqRef.current) {
        await engine.close().catch(() => {});
        return;
      }
      setCapabilities(engine.capabilities);
      setMetricsIndex(isMetricsCapableEngine(engine) ? engine.getMetricsIndex() : null);

      if (isNavigableEngine(engine)) {
        const nextToc = await engine.getToc().catch(() => []);
        if (seq !== openSeqRef.current) {
          void engine.close().catch(() => {});
          return;
        }
        setToc(nextToc);
      } else {
        setToc([]);
      }

      let liveOutcome:
        | { readonly ok: true; readonly record: ReadingProgress | null }
        | { readonly ok: false };
      if (localSaved?.anchor !== undefined) {
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        liveOutcome = await Promise.race([
          liveFetchPromise,
          new Promise<{ readonly ok: false }>((resolve) => {
            timeoutId = setTimeout(() => resolve({ ok: false }), LIVE_PROGRESS_TIMEOUT_MS);
          }),
        ]);
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
        // If we timed out and fell back to local, still reconcile in the background
        // when the live fetch resolves (timestamp-guarded so newer turns aren't clobbered).
        if (!liveOutcome.ok && !isBrowserOffline()) {
          void liveFetchPromise.then((late) => {
            if (!late.ok || seq !== openSeqRef.current) {
              return;
            }
            const reconciledLate = reconcileServerProgress(book.publicId, late.record, accountId);
            if (reconciledLate.winner === "local" && reconciledLate.shouldPush) {
              scheduler.schedule(book.publicId, toUpsertProgressPayload(reconciledLate.snapshot));
            }
          });
        }
      } else {
        liveOutcome = await liveFetchPromise;
      }
      if (seq !== openSeqRef.current) return;

      let anchorToRestore = localSaved?.anchor;
      let progressToRestore = localSaved?.progress;
      setCloudSyncConflict(null);
      if (liveOutcome.ok) {
        const reconciled = reconcileServerProgress(book.publicId, liveOutcome.record, accountId);
        if (
          reconciled.winner === "server" &&
          reconciled.snapshot &&
          localSaved &&
          localSaved.progress > 0
        ) {
          const conflict = detectCloudProgressConflict(
            {
              progress: localSaved.progress,
              locator: localSaved.anchor ? JSON.stringify(localSaved.anchor) : undefined,
            },
            {
              progress: reconciled.snapshot.progress,
              locator: reconciled.snapshot.anchor
                ? JSON.stringify(reconciled.snapshot.anchor)
                : undefined,
            },
          );
          if (conflict) {
            setCloudSyncConflict(conflict);
          } else {
            anchorToRestore = reconciled.snapshot?.anchor;
            progressToRestore = reconciled.snapshot?.progress;
          }
        } else {
          anchorToRestore = reconciled.snapshot?.anchor;
          progressToRestore = reconciled.snapshot?.progress;
          if (reconciled.winner === "local" && reconciled.shouldPush) {
            scheduler.schedule(book.publicId, toUpsertProgressPayload(reconciled.snapshot));
          }
        }
      }

      // Apply presentation (font size, line height, margins, theme) BEFORE restoring anchor
      // so page breaks match the saved fraction and reopen lands on the exact page.
      await engine.applyPresentation(presentationRef.current);
      if (isZoomableEngine(engine)) {
        await engine.setZoom(zoomRef.current).catch(() => {});
      }

      if (anchorToRestore) {
        await engine.goTo(fromContractAnchor(anchorToRestore)).catch(() => {});
      }

      const current = await engine.getCurrentLocation();
      setLocator(current);
      const initialMetrics = current ? resolveEnginePositionMetrics(engine, current) : null;
      setPositionMetrics(initialMetrics);
      if (initialMetrics?.hasWordCounts && speedEstimatorRef.current) {
        speedEstimatorRef.current.pause();
        speedEstimatorRef.current.recordPosition({
          timestampMs: Date.now(),
          wordOffset: initialMetrics.wordOffset,
          sectionIndex: initialMetrics.sectionIndex,
        });
      }
      setProgress(progressToRestore ?? current?.progression ?? 0);
      isRestoringProgressRef.current = false;
      setStatus("ready");
      if (isPersistentFileStore(fileStore)) {
        void fileStore.touchLastOpened(book.publicId).catch(() => {});
      }
      onBookOpenedRef.current?.(book);
    } catch (error) {
      if (seq !== openSeqRef.current) {
        return;
      }
      isRestoringProgressRef.current = false;
      setStatus("error");
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, [accountId, api, book, close, debounceMs, engineFactory, fileStore, pdfWorkerSrc]);

  // When Google Drive finishes loading asynchronously and the book has no local copy,
  // automatically re-run open() so it downloads and opens seamlessly.
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    if (hasResolvedLocalFileRef.current) {
      return;
    }
    if (!hasGoogleDriveSource(book) || !onDownloadFromDriveRef.current) {
      return;
    }
    const currentStatus = statusRef.current;
    if (currentStatus === "waiting_for_drive" && !driveLoading) {
      void open();
    } else if (
      driveConnected &&
      (currentStatus === "missing_file" || currentStatus === "download_error")
    ) {
      void open();
    }
  }, [book, driveConnected, driveError, driveLoading, open]);

  useEffect(() => {
    void open();
    const handleFlush = () => {
      void schedulerRef.current?.flush();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        speedEstimatorRef.current?.pause();
        handleFlush();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", handleFlush);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", handleFlush);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      openSeqRef.current += 1;
      downloadAbortRef.current?.abort();
      downloadAbortRef.current = null;
      void schedulerRef.current?.flush();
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
      if (isPersistentFileStore(fileStore)) {
        await fileStore.saveFile(book.publicId, file);
      } else {
        fileStore.set(book.publicId, file);
      }
      onFileAttachedRef.current?.(book, file);
      await open();
    },
    [book, fileStore, open],
  );

  const goTo = useCallback(async (anchor: ReaderAnchor) => {
    const engine = engineRef.current;
    if (!engine) {
      return;
    }
    speedEstimatorRef.current?.notifyJump();
    try {
      await engine.goTo(anchor);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  const applyPresentation = useCallback(async (settings: ReaderPresentationSettings) => {
    const nextSettings = adaptPresentationForColumnChange(presentationRef.current, settings);
    presentationRef.current = nextSettings;
    setPresentation(nextSettings);
    writeStoredPresentation(nextSettings);
    if (nextSettings.columnCount === 1 || nextSettings.columnCount === 2) {
      writeStoredColumnCount(nextSettings.columnCount);
    }
    if (
      nextSettings.theme === "warm-paper" ||
      nextSettings.theme === "crisp-daylight" ||
      nextSettings.theme === "sepia-paper" ||
      nextSettings.theme === "soft-sage" ||
      nextSettings.theme === "matte-charcoal" ||
      nextSettings.theme === "night-amber"
    ) {
      writeStoredTheme(nextSettings.theme);
    }
    const engine = engineRef.current;
    if (!engine) {
      return;
    }
    speedEstimatorRef.current?.notifyReflow();
    try {
      await engine.applyPresentation(nextSettings);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  const setZoom = useCallback(async (nextZoom: PdfZoomMode) => {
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
  }, []);

  const stepPage = useCallback(
    async (delta: -1 | 1) => {
      const engine = engineRef.current;
      if (!engine) {
        return;
      }
      if (
        "stepPage" in engine &&
        typeof (engine as { stepPage?: (d: -1 | 1) => Promise<void> }).stepPage === "function"
      ) {
        try {
          await (engine as { stepPage: (d: -1 | 1) => Promise<void> }).stepPage(delta);
        } catch (error) {
          setErrorMessage(toSafeImportErrorMessage(error));
        }
        return;
      }
      if (!locator) {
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
    if (typeof window !== "undefined") {
      try {
        window.getSelection?.()?.removeAllRanges();
      } catch {
        // Ignore selection errors.
      }
    }
    const host = mountElRef.current;
    if (host) {
      const visit = (node: ParentNode) => {
        const iframes = node.querySelectorAll?.("iframe") ?? [];
        for (let i = 0; i < iframes.length; i += 1) {
          const iframe = iframes[i] as HTMLIFrameElement | undefined;
          try {
            iframe?.contentDocument?.getSelection?.()?.removeAllRanges();
          } catch {
            // Ignore sandboxed / opaque-origin iframe errors.
          }
        }
        const elements = node.querySelectorAll?.("*") ?? [];
        for (let i = 0; i < elements.length; i += 1) {
          const shadow = (elements[i] as { shadowRoot?: ShadowRoot | null } | undefined)
            ?.shadowRoot;
          if (shadow) {
            visit(shadow);
          }
        }
      };
      visit(host);
    }
    setSelection(null);
  }, []);

  const clearActiveDecorationClick = useCallback(() => {
    setActiveDecorationClick(null);
  }, []);

  const clearActiveReference = useCallback(() => {
    setActiveReference(null);
  }, []);

  const applyDecorations = useCallback(async (decorations: readonly ReaderDecoration[]) => {
    try {
      await applyEngineDecorations(engineRef.current, decorations);
    } catch (error) {
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, []);

  const setPageTurnAnimated = useCallback((animated: boolean) => {
    pageTurnAnimatedRef.current = animated;
    const engine = engineRef.current;
    if (!engine || !("setPageTurnAnimated" in engine)) {
      return;
    }
    const fn = (engine as { setPageTurnAnimated?: (value: boolean) => void }).setPageTurnAnimated;
    if (typeof fn === "function") {
      fn.call(engine, animated);
    }
  }, []);

  const registerFontFace = useCallback(
    async (family: string, data: Blob | ArrayBuffer, descriptors?: FontFaceDescriptors) => {
      const engine = engineRef.current;
      if (!engine || !("registerFontFace" in engine)) {
        return;
      }
      const fn = (
        engine as {
          registerFontFace?: (
            family: string,
            data: Blob | ArrayBuffer,
            descriptors?: FontFaceDescriptors,
          ) => Promise<void>;
        }
      ).registerFontFace;
      if (typeof fn === "function") {
        await fn.call(engine, family, data, descriptors);
      }
    },
    [],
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
  }, []);

  const revealReadableRange = useCallback(async (range: unknown): Promise<void> => {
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
  }, []);

  const resetReadingSpeed = useCallback(() => {
    clearBookReadingSpeed(book.publicId, accountId);
    const estimator = speedEstimatorRef.current;
    if (estimator) {
      estimator.reset();
      setReadingSpeed(estimator.getState());
    }
    onReadingSpeedResetRef.current?.();
  }, [accountId, book.publicId]);

  const applyReadingSpeedSnapshot = useCallback(
    (snapshot: ReadingSpeedSnapshot) => {
      writeBookReadingSpeed(book.publicId, snapshot, accountId);
      const nextEstimator = createReadingSpeedEstimator({
        snapshot,
        ...(snapshot.globalBaselineWpm !== null
          ? { globalBaselineWpm: snapshot.globalBaselineWpm }
          : {}),
      });
      speedEstimatorRef.current = nextEstimator;
      setReadingSpeed(nextEstimator.getState());
    },
    [accountId, book.publicId],
  );

  return {
    status,
    missingFile: status === "missing_file" || status === "download_error",
    downloadProgress,
    capabilities,
    controls: deriveControlVisibility(capabilities),
    locator,
    progress,
    metricsIndex,
    positionMetrics,
    readingSpeed,
    resetReadingSpeed,
    applyReadingSpeedSnapshot,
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
    cancelDownload,
    reselectFile,
    goTo,
    applyPresentation,
    setZoom,
    stepPage,
    clearSelection,
    clearActiveDecorationClick,
    clearActiveReference,
    clearCloudSyncConflict: () => setCloudSyncConflict(null),
    applyDecorations,
    registerFontFace,
    setPageTurnAnimated,
    getReadableContent,
    revealReadableRange,
  };
}
