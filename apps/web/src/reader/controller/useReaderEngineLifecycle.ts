import type { BookRecord, ReadingProgress } from "@lector/contracts";
import type {
  BookMetricsIndex,
  MetricsCapableReaderEngine,
  NavigableReaderEngine,
  PdfZoomMode,
  PositionMetrics,
  ReaderCapabilities,
  ReaderDecorationClick,
  ReaderEngine,
  ReaderLocator,
  ReaderPresentationSettings,
  ReaderReferencePreview,
  ReaderSelection,
  TocItem,
  ZoomableReaderEngine,
} from "@lector/reader-core";
import { useCallback, useEffect, useRef } from "react";
import type { DriveDownloadProgress } from "../../drive/drive-downloader.js";
import type { LibraryApiClient } from "../../library/api.js";
import type { PersistentFileStore } from "../../library/persistent-file-store.js";
import type { SessionFileStore } from "../../library/session-file-store.js";
import { hasGoogleDriveSource } from "../../lib/book-sources.js";
import { isPersistentFileStore } from "../../library/useBookTransfers.js";
import { toSafeImportErrorMessage } from "../../library/useLibrary.js";
import { fromContractAnchor } from "../anchor-adapters.js";
import {
  type CreateEngineForFormatOptions,
  createEngineForFormatAsync,
  createReadableBinarySourceFromFile,
} from "../createEngineForFormat.js";
import {
  isBrowserOffline,
  readLocalProgress,
  reconcileServerProgress,
  toUpsertProgressPayload,
} from "../progress-store.js";
import { BUNDLED_DEFAULT_FONT } from "../font-catalog-service.js";
import { canonicalJson, prefetchBundledFontBuffers } from "../reader-ui-constants.js";
import {
  type CloudProgressConflict,
  type ReturnAnchor,
  detectCloudProgressConflict,
} from "../return-anchor-store.js";
import type { UseReaderFileResolverResult } from "./useReaderFileResolver.js";
import type { ProgressSyncScheduler, ReaderActivityEvent, ReaderStatus } from "./types.js";

const LIVE_PROGRESS_TIMEOUT_MS = 3000;

export function isMetricsCapableEngine(engine: ReaderEngine): engine is MetricsCapableReaderEngine {
  return (
    "getMetricsIndex" in engine &&
    typeof (engine as MetricsCapableReaderEngine).getMetricsIndex === "function"
  );
}

export function isNavigableEngine(engine: ReaderEngine): engine is NavigableReaderEngine {
  return "getToc" in engine && typeof (engine as NavigableReaderEngine).getToc === "function";
}

export function isZoomableEngine(engine: ReaderEngine): engine is ZoomableReaderEngine {
  return "setZoom" in engine && typeof (engine as ZoomableReaderEngine).setZoom === "function";
}

export interface UseReaderEngineLifecycleOptions {
  readonly book: BookRecord;
  readonly accountId: string | null;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress">;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly debounceMs: number;
  readonly engineFactory?:
    | ((format: BookRecord["format"], options?: CreateEngineForFormatOptions) => ReaderEngine)
    | undefined;
  readonly pdfWorkerSrc?: string | undefined;
  readonly driveConnected: boolean;
  readonly driveLoading: boolean;
  readonly driveError: string | null;
  readonly onDownloadFromDrive?:
    | ((
        book: BookRecord,
        signal: AbortSignal,
        onProgress: (progress: DriveDownloadProgress) => void,
      ) => Promise<File | null>)
    | undefined;
  readonly onBookOpened?: ((book: BookRecord) => void) | undefined;
  readonly onActivityEvent?: ((event: ReaderActivityEvent) => void) | undefined;
  readonly getReturnAnchor?: (() => ReturnAnchor | null | undefined) | undefined;
  readonly onReadingSpeedPosition: (metrics: PositionMetrics, timestampMs: number) => void;
  readonly seedInitialPosition: (metrics: PositionMetrics, timestampMs: number) => void;
  readonly pauseEstimator: () => void;
  readonly fileResolver: UseReaderFileResolverResult;
  readonly mountElRef: React.MutableRefObject<HTMLElement | null>;
  readonly presentationRef: React.MutableRefObject<ReaderPresentationSettings>;
  readonly zoomRef: React.MutableRefObject<PdfZoomMode>;
  readonly emptyCapabilities: ReaderCapabilities;
  readonly status: ReaderStatus;
  readonly setStatus: (status: ReaderStatus) => void;
  readonly setDownloadProgress: (progress: DriveDownloadProgress | null) => void;
  readonly setCapabilities: (capabilities: ReaderCapabilities) => void;
  readonly setLocator: (locator: ReaderLocator | null) => void;
  readonly setProgress: (progress: number) => void;
  readonly setMetricsIndex: (index: BookMetricsIndex | null) => void;
  readonly setPositionMetrics: (metrics: PositionMetrics | null) => void;
  readonly setToc: (toc: readonly TocItem[]) => void;
  readonly setSelection: (selection: ReaderSelection | null) => void;
  readonly setActiveDecorationClick: (click: ReaderDecorationClick | null) => void;
  readonly setActiveReference: (ref: ReaderReferencePreview | null) => void;
  readonly setCloudSyncConflict: (conflict: CloudProgressConflict | null) => void;
  readonly setErrorMessage: (message: string | null) => void;
  readonly createScheduler: (
    api: Pick<LibraryApiClient, "upsertProgress">,
    debounceMs: number,
    onError: undefined,
    accountId: string | null,
  ) => ProgressSyncScheduler;
  readonly bindEvents: (options: {
    readonly bookId: string;
    readonly accountId: string | null;
    readonly engine: ReaderEngine;
    readonly scheduler: ProgressSyncScheduler;
    readonly onCapabilitiesChange: (capabilities: ReaderCapabilities) => void;
    readonly onLocatorChange: (locator: ReaderLocator) => void;
    readonly onProgressChange: (progress: number) => void;
    readonly onSelectionChange: (selection: ReaderSelection | null) => void;
    readonly onDecorationClick: (click: ReaderDecorationClick | null) => void;
    readonly onReferenceClick: (reference: ReaderReferencePreview | null) => void;
    readonly onError: (message: string) => void;
    readonly onMetricsChange: (metrics: PositionMetrics | null) => void;
    readonly onReadingSpeedPosition: (metrics: PositionMetrics, timestampMs: number) => void;
    readonly shouldSyncProgress: () => boolean;
    readonly getReturnAnchor: () => ReturnAnchor | null | undefined;
    readonly onActivityEvent: (event: ReaderActivityEvent) => void;
  }) => () => void;
}

export interface UseReaderEngineLifecycleResult {
  readonly engineRef: React.MutableRefObject<ReaderEngine | null>;
  readonly open: () => Promise<void>;
  readonly close: () => Promise<void>;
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

export function useReaderEngineLifecycle(
  opts: UseReaderEngineLifecycleOptions,
): UseReaderEngineLifecycleResult {
  const {
    book,
    accountId,
    api,
    fileStore,
    debounceMs,
    engineFactory,
    pdfWorkerSrc,
    driveConnected,
    driveLoading,
    onDownloadFromDrive,
    onBookOpened,
    onActivityEvent,
    getReturnAnchor,
    onReadingSpeedPosition,
    seedInitialPosition,
    pauseEstimator,
    fileResolver,
    mountElRef,
    presentationRef,
    zoomRef,
    emptyCapabilities,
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
    createScheduler,
    bindEvents,
  } = opts;

  // Store object props in refs so parent re-renders passing cloned book/api/fileStore
  // never tear down and re-open the reader engine (RD-39).
  const bookRef = useRef(book);
  bookRef.current = book;
  const apiRef = useRef(api);
  apiRef.current = api;
  const fileStoreRef = useRef(fileStore);
  fileStoreRef.current = fileStore;
  const engineFactoryRef = useRef(engineFactory);
  engineFactoryRef.current = engineFactory;
  const onActivityEventRef = useRef(onActivityEvent);
  onActivityEventRef.current = onActivityEvent;
  const onDownloadFromDriveRef = useRef(onDownloadFromDrive);
  onDownloadFromDriveRef.current = onDownloadFromDrive;
  const onBookOpenedRef = useRef(onBookOpened);
  onBookOpenedRef.current = onBookOpened;
  const getReturnAnchorRef = useRef(getReturnAnchor);
  getReturnAnchorRef.current = getReturnAnchor;
  const onReadingSpeedPositionRef = useRef(onReadingSpeedPosition);
  onReadingSpeedPositionRef.current = onReadingSpeedPosition;
  const seedInitialPositionRef = useRef(seedInitialPosition);
  seedInitialPositionRef.current = seedInitialPosition;
  const pauseEstimatorRef = useRef(pauseEstimator);
  pauseEstimatorRef.current = pauseEstimator;
  const driveConnectedRef = useRef(driveConnected);
  driveConnectedRef.current = driveConnected;
  const driveLoadingRef = useRef(driveLoading);
  driveLoadingRef.current = driveLoading;

  const engineRef = useRef<ReaderEngine | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const schedulerRef = useRef<ProgressSyncScheduler | null>(null);
  const isRestoringProgressRef = useRef(false);
  const openSeqRef = useRef(0);

  const close = useCallback(async () => {
    fileResolver.abortDownload();
    await schedulerRef.current?.flush();
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    const engine = engineRef.current;
    engineRef.current = null;
    if (engine) {
      await engine.close().catch(() => {});
    }
  }, [fileResolver]);

  // Key dependencies strictly on primitive book identity fields (RD-39).
  const bookPublicId = book.publicId;
  const bookFormat = book.format;
  const bookContentFingerprint = book.contentFingerprint;
  const hasDriveSource = hasGoogleDriveSource(book);

  const open = useCallback(async () => {
    const seq = ++openSeqRef.current;
    await close();
    if (seq !== openSeqRef.current) {
      return;
    }
    setErrorMessage(null);
    setDownloadProgress(null);

    const activeBook = bookRef.current;
    const activeApi = apiRef.current;
    const activeFileStore = fileStoreRef.current;

    const resolution = await fileResolver.resolveFile({
      book: activeBook,
      fileStore: activeFileStore,
      driveConnected: driveConnectedRef.current,
      driveLoading: driveLoadingRef.current,
      onDownloadFromDrive: onDownloadFromDriveRef.current,
      isCurrent: () => seq === openSeqRef.current,
      onStatusChange: setStatus,
      onDownloadProgress: setDownloadProgress,
    });

    if (resolution.kind === "stale") {
      return;
    }
    if (resolution.kind === "waiting_for_drive") {
      setStatus("waiting_for_drive");
      setCapabilities(emptyCapabilities);
      return;
    }
    if (resolution.kind === "download_error") {
      setStatus("download_error");
      setErrorMessage(resolution.message);
      return;
    }
    if (resolution.kind === "missing_file") {
      setStatus("missing_file");
      setCapabilities(emptyCapabilities);
      return;
    }

    const resolvedFile = resolution.file;
    setStatus("loading");

    // Kick off bundled default font prefetch concurrently with engine open (RD-41).
    prefetchBundledFontBuffers(BUNDLED_DEFAULT_FONT.family);

    const scheduler = createScheduler(activeApi, debounceMs, undefined, accountId);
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

    const customFactory = engineFactoryRef.current;
    const engine = customFactory
      ? customFactory(bookFormat, engineOptions)
      : await createEngineForFormatAsync(bookFormat, engineOptions);

    if (seq !== openSeqRef.current) {
      await engine.close().catch(() => {});
      return;
    }

    engineRef.current = engine;
    isRestoringProgressRef.current = true;
    unsubscribeRef.current = bindEvents({
      bookId: bookPublicId,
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
      onReadingSpeedPosition: (metrics, timestampMs) =>
        onReadingSpeedPositionRef.current(metrics, timestampMs),
      shouldSyncProgress: () => !isRestoringProgressRef.current,
      getReturnAnchor: () => getReturnAnchorRef.current?.(),
      onActivityEvent: (event) => {
        onActivityEventRef.current?.(event);
      },
    });

    try {
      const source = createReadableBinarySourceFromFile(resolvedFile, bookContentFingerprint);
      const localSaved = readLocalProgress(bookPublicId, accountId);
      if (localSaved) {
        setProgress(localSaved.progress);
      }

      // Start live fetch in parallel with engine open so both settle together.
      const liveFetchPromise: Promise<
        { readonly ok: true; readonly record: ReadingProgress | null } | { readonly ok: false }
      > = isBrowserOffline()
        ? Promise.resolve({ ok: false })
        : activeApi.getProgress(bookPublicId).then(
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
        if (!liveOutcome.ok && !isBrowserOffline()) {
          void liveFetchPromise.then((late) => {
            if (!late.ok || seq !== openSeqRef.current) {
              return;
            }
            const reconciledLate = reconcileServerProgress(bookPublicId, late.record, accountId);
            if (reconciledLate.winner === "local" && reconciledLate.shouldPush) {
              scheduler.schedule(bookPublicId, toUpsertProgressPayload(reconciledLate.snapshot));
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
        const reconciled = reconcileServerProgress(bookPublicId, liveOutcome.record, accountId);
        if (
          reconciled.winner === "server" &&
          reconciled.snapshot &&
          localSaved &&
          localSaved.progress > 0
        ) {
          const conflict = detectCloudProgressConflict(
            {
              progress: localSaved.progress,
              locator: localSaved.anchor ? canonicalJson(localSaved.anchor) : undefined,
            },
            {
              progress: reconciled.snapshot.progress,
              locator: reconciled.snapshot.anchor
                ? canonicalJson(reconciled.snapshot.anchor)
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
            scheduler.schedule(bookPublicId, toUpsertProgressPayload(reconciled.snapshot));
          }
        }
      }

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
      if (initialMetrics?.hasWordCounts) {
        seedInitialPositionRef.current(initialMetrics, Date.now());
      }
      setProgress(progressToRestore ?? current?.progression ?? 0);
      isRestoringProgressRef.current = false;
      setStatus("ready");
      if (isPersistentFileStore(activeFileStore)) {
        void activeFileStore.touchLastOpened(bookPublicId).catch(() => {});
      }
      onBookOpenedRef.current?.(activeBook);
    } catch (error) {
      if (seq !== openSeqRef.current) {
        return;
      }
      isRestoringProgressRef.current = false;
      setStatus("error");
      setErrorMessage(toSafeImportErrorMessage(error));
    }
  }, [
    accountId,
    bindEvents,
    bookContentFingerprint,
    bookFormat,
    bookPublicId,
    close,
    createScheduler,
    debounceMs,
    emptyCapabilities,
    fileResolver,
    mountElRef,
    pdfWorkerSrc,
    presentationRef,
    setActiveDecorationClick,
    setActiveReference,
    setCapabilities,
    setCloudSyncConflict,
    setDownloadProgress,
    setErrorMessage,
    setLocator,
    setMetricsIndex,
    setPositionMetrics,
    setProgress,
    setSelection,
    setStatus,
    setToc,
    zoomRef,
  ]);

  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    if (fileResolver.hasResolvedLocalFileRef.current) {
      return;
    }
    if (!hasDriveSource || !onDownloadFromDriveRef.current) {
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
  }, [driveConnected, driveLoading, fileResolver.hasResolvedLocalFileRef, hasDriveSource, open]);

  useEffect(() => {
    void open();
    const handleFlush = () => {
      void schedulerRef.current?.flush();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        pauseEstimatorRef.current();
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
      fileResolver.abortDownload();
      void schedulerRef.current?.flush();
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      const engine = engineRef.current;
      engineRef.current = null;
      if (engine) {
        void engine.close().catch(() => {});
      }
    };
  }, [fileResolver, open]);

  return { engineRef, open, close };
}
