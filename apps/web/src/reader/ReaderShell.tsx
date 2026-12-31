import type {
  AiTask,
  AnnotationRecord,
  BookRecord,
  BookReview,
  CreateVocabularyRequest,
  UpsertBookReviewRequest,
} from "@lector/contracts";
import {
  DEFAULT_SELECTION_CONTEXT_CHARS,
  type ProgressDisplayMetric,
  type ReaderAnchor,
  type ReaderDecoration,
  type ReadingSpeedSnapshot,
  type SelectionViewportRect,
  extractSelectionContextFromDomText,
  formatProgressMetric,
  getNextProgressMetric,
  normalizeViewportRect,
} from "@lector/reader-core";
import {
  Bookmark,
  BookmarkPlus,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Compass,
  Copy,
  Highlighter,
  Keyboard,
  Languages,
  List,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  Sparkles,
  Star,
  Type,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  type ChangeEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ActivityApiClient } from "../activity/api.js";
import {
  AUTO_LOOKUP_DEBOUNCE_MS,
  clampLookupContext,
  classifySelectionTask,
  readStoredTranslateLanguage,
  writeStoredTranslateLanguage,
} from "../ai/auto-lookup.js";
import type { AiDraftRequest, RequestAiOptions, UseAiResult } from "../ai/useAi.js";
import { copyTextToClipboard } from "../lib/clipboard.js";
import { AnnotationPanel } from "../annotations/AnnotationPanel.js";
import type { QuoteCardPayload } from "../annotations/quote-card-renderer.js";
import {
  HIGHLIGHT_COLOR_STYLES,
  type SelectableHighlightColor,
  SelectionPopover,
  type SelectionPopoverLookupProps,
  computeFloatingLookupPosition,
} from "../annotations/SelectionPopover.js";
import type { AnnotationsApiClient } from "../annotations/api.js";
import { type UseAnnotationsResult, useAnnotations } from "../annotations/useAnnotations.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { SplashLoadingBar } from "../SplashScreen.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { PortalContainerProvider } from "../components/ui/portal-container.js";
import { TooltipProvider } from "../components/ui/tooltip.js";
import type { DriveDownloadProgress } from "../drive/drive-downloader.js";
import { useLoaderWakeLock } from "../lib/useLoaderWakeLock.js";
import type { LibraryApiClient } from "../library/api.js";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { BookReviewCard } from "../reviews/BookReviewCard.js";
import { TtsMiniPlayer } from "../tts/TtsMiniPlayer.js";
import { useTts } from "../tts/useTts.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";
import { type UseVocabularyResult, useVocabulary } from "../vocabulary/useVocabulary.js";
import { CatchUpPanel } from "./CatchUpPanel.js";
import { FontPickerPopover } from "./FontPickerPopover.js";
import { FootnotePopover } from "./FootnotePopover.js";
import { ReaderBottomBar } from "./ReaderBottomBar.js";
import { CloudSyncConflictBanner } from "./ReturnPositionPill.js";
import {
  type JumpDot,
  type ReturnAnchorState,
  type ReturnJumpSource,
  commitStayHere,
  declineCloudSync,
  loadReturnState,
  recordTemporaryJump,
  resolveReturnToOrigin,
} from "./return-anchor-store.js";
import type { SearchableSegment } from "./spoiler-free-search.js";
import { syncReadingSpeedToServer } from "./book-preferences-sync.js";
import { JumpToLocationDialog } from "./JumpToLocationDialog.js";
import { ReaderDisplayPopover, type ReaderDisplayTab } from "./ReaderDisplayPopover.js";
import type { ReaderLookupState, ReaderSidebarTab } from "./ReaderLookupSidebar.js";
import { ReaderMissingFilePanel } from "./ReaderMissingFilePanel.js";
import { ReaderShortcutsDialog } from "./ReaderShortcutsDialog.js";
import { ReaderSidebarHost } from "./ReaderSidebarHost.js";
import { ReaderTocSheet } from "./ReaderTocSheet.js";
import { ReaderTopBar } from "./ReaderTopBar.js";
import { BUNDLED_DEFAULT_FONT } from "./font-catalog-service.js";
import { buildReaderMoreActionDescriptors } from "./reader-actions.js";
import {
  READER_PRESENTATION_BOUNDS,
  anchorsEqual,
  clampNumber,
  clearAllReaderTextSelections,
  useReaderMediaQuery,
} from "./reader-ui-constants.js";
import { type ReaderThemeId, getReaderThemeCssVars, resolveReaderTheme } from "./reader-themes.js";
import { ScreenAwakePromptDialog } from "./ScreenAwakePromptDialog.js";
import { useReaderBookPrefsSync } from "./hooks/useReaderBookPrefsSync.js";
import { useReaderFontRegistration } from "./hooks/useReaderFontRegistration.js";
import { useReaderIframeContextMenu } from "./hooks/useReaderIframeContextMenu.js";
import { useReaderInteractionListeners } from "./hooks/useReaderInteractionListeners.js";
import { isBrowserOffline, writeLocalProgress } from "./progress-store.js";
import { resolveFullscreenPortalContainer, useFullscreen } from "./useFullscreen.js";
import { useScreenAwake } from "./useScreenAwake.js";
import {
  type ReaderActivityEvent,
  type UseReaderControllerResult,
  fromContractAnchor,
  toContractAnchor,
  useReaderController,
} from "./useReaderController.js";
import { useReaderFonts } from "./useReaderFonts.js";
import { useReaderPreferences } from "./useReaderPreferences.js";
import { useReaderShortcuts } from "./useReaderShortcuts.js";
import {
  DEFAULT_VERTICAL_ZONE_RATIO,
  isTouchNavInteractiveTarget,
  resolveEdgeTapRatio,
  useReaderTouchNav,
} from "./useReaderTouchNav.js";

export { clearAllReaderTextSelections };

const NOOP_ANNOTATIONS_API: AnnotationsApiClient = {
  listAnnotations: async () => ({ items: [], nextCursor: null }),
  listBookAnnotations: async () => ({ items: [], nextCursor: null }),
  createAnnotation: async () => {
    throw new Error("Annotations API not configured");
  },
  updateAnnotation: async () => {
    throw new Error("Annotations API not configured");
  },
  deleteAnnotation: async () => {
    throw new Error("Annotations API not configured");
  },
};

const NOOP_VOCABULARY_API: VocabularyApiClient = {
  listVocabulary: async () => ({ items: [], nextCursor: null }),
  createVocabularyEntry: async () => {
    throw new Error("Vocabulary API not configured");
  },
  updateVocabularyEntry: async () => {
    throw new Error("Vocabulary API not configured");
  },
  deleteVocabularyEntry: async () => {
    throw new Error("Vocabulary API not configured");
  },
};

const HIGHLIGHT_MENU_COLORS: readonly SelectableHighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

interface NoteDraft {
  readonly location: AnnotationRecord["location"];
  readonly selectedText?: string;
}

const MAX_VOCAB_TERM_LENGTH = 200;
const MAX_VOCAB_CONTEXT_LENGTH = 500;
const MAX_VOCAB_AI_DEF_LENGTH = 2000;

export function buildQuickSaveVocabPayload(input: {
  readonly term: string;
  readonly bookId: string;
  readonly context?: string | undefined;
  readonly aiDefinition?: string | undefined;
  readonly sourceAnnotationId?: string | undefined;
}): CreateVocabularyRequest | null {
  const trimmedTerm = input.term.trim().slice(0, MAX_VOCAB_TERM_LENGTH);
  if (trimmedTerm.length === 0) {
    return null;
  }
  const trimmedContext = input.context?.trim().slice(0, MAX_VOCAB_CONTEXT_LENGTH);
  const trimmedAiDef = input.aiDefinition?.trim().slice(0, MAX_VOCAB_AI_DEF_LENGTH);
  return {
    bookId: input.bookId,
    term: trimmedTerm,
    ...(trimmedContext && trimmedContext.length > 0 ? { context: trimmedContext } : {}),
    ...(trimmedAiDef && trimmedAiDef.length > 0 ? { aiDefinition: trimmedAiDef } : {}),
    ...(input.sourceAnnotationId !== undefined
      ? { sourceAnnotationId: input.sourceAnnotationId }
      : {}),
    reviewStatus: "new",
  };
}

function clampFontSize(value: number): number {
  return clampNumber(
    Math.round(value),
    READER_PRESENTATION_BOUNDS.fontSize.min,
    READER_PRESENTATION_BOUNDS.fontSize.max,
  );
}

function hasFontFaceHook(controller: UseReaderControllerResult): boolean {
  return "registerFontFace" in controller && typeof controller.registerFontFace === "function";
}

function resolveAnnotationProgress(
  annotation: AnnotationRecord,
  totalPdfPages: number | undefined,
): number | null {
  if (
    annotation.location.kind === "epub" &&
    typeof annotation.location.progression === "number" &&
    Number.isFinite(annotation.location.progression)
  ) {
    return Math.max(0, Math.min(1, annotation.location.progression));
  }
  if (
    annotation.location.kind === "pdf" &&
    typeof annotation.location.page === "number" &&
    Number.isFinite(annotation.location.page) &&
    totalPdfPages !== undefined &&
    totalPdfPages > 0
  ) {
    return totalPdfPages <= 1
      ? 0
      : Math.max(0, Math.min(1, (annotation.location.page - 1) / (totalPdfPages - 1)));
  }
  // Never fall back to current reader progress — unverified locations could leak spoilers (RD-17).
  return null;
}

export interface ReaderShellProps {
  readonly book: BookRecord;
  readonly accountId?: string | null;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress"> &
    Partial<Pick<LibraryApiClient, "getBookPreferences" | "updateBookPreferences">>;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly onBack: () => void;
  readonly pdfWorkerSrc?: string;
  readonly driveConnected?: boolean;
  readonly driveLoading?: boolean;
  readonly driveError?: string | null;
  readonly onRetryDrive?: () => void;
  readonly onDownloadFromDrive?: (
    book: BookRecord,
    signal: AbortSignal,
    onProgress: (progress: DriveDownloadProgress) => void,
  ) => Promise<File | null>;
  readonly onBookOpened?: (book: BookRecord) => void;
  readonly onFileAttached?: (book: BookRecord, file: File) => void;
  readonly onConnectDrive?: () => void;
  readonly coverUrl?: string | null | undefined;
  /** Optional anchor to jump to once when the reader becomes ready. */
  readonly initialAnchor?: ReaderAnchor | undefined;
  /** Optional externally-managed controller result for tests or custom shells. */
  readonly controller?: UseReaderControllerResult;
  readonly annotationsApi?: AnnotationsApiClient;
  readonly vocabularyApi?: VocabularyApiClient;
  readonly activityApi?: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  /** Called after the activity tracker flushes a session on reader close/unmount. */
  readonly onActivityFlushed?: () => void;
  /** Optional externally-managed annotations hook result for tests or custom shells. */
  readonly annotations?: UseAnnotationsResult;
  /** Optional externally-managed vocabulary hook result for tests or custom shells. */
  readonly vocabulary?: UseVocabularyResult;
  /** Defaults to false so callers opt in to fetching annotations on mount. */
  readonly autoLoadAnnotations?: boolean;
  /** Optional initial visibility for the annotations drawer. */
  readonly defaultShowAnnotations?: boolean;
  /** Optional AI lookup trigger for selected text. */
  readonly onRequestAi?: (draft: AiDraftRequest, options?: RequestAiOptions) => void;
  /** Optional full AI controller result powering the unified right Lookup sidebar. */
  readonly ai?: UseAiResult;
  /** Whether an AI lookup is currently in flight. */
  readonly aiBusy?: boolean;
  /** Optional AI definition to pre-fill SaveVocabForm. */
  readonly defaultAiDefinition?: string;
  /** Optional private book review for the active book. */
  readonly review?: BookReview | null;
  readonly reviewSaving?: boolean;
  readonly reviewError?: string | null;
  readonly onLoadReview?: (bookId: string) => void;
  readonly onSaveReview?: (bookId: string, input: UpsertBookReviewRequest) => void;
  /** Optional callback notifying the workspace shell when Reader Mode changes. */
  readonly onReaderModeChange?: (active: boolean) => void;
  /** Optional synced progress metric preference from the authenticated user profile. */
  readonly remoteProgressMetric?: ProgressDisplayMetric | undefined;
  /** Optional synced global baseline WPM from the authenticated user profile. */
  readonly remoteReadingSpeedWpm?: number | undefined;
  /** Optional callback to persist synced user-level reading preferences via PATCH /users/me. */
  readonly onSyncUserReadingPreferences?:
    | ((patch: {
        readonly progressMetric?: ProgressDisplayMetric;
        readonly readingSpeedWpm?: number;
      }) => void)
    | undefined;
  /** Optional handler to open the shareable quote card modal. */
  readonly onShareQuote?: ((payload: QuoteCardPayload) => void) | undefined;
}

export interface OutsidePointerDismissInput {
  readonly inOverlayPortal: boolean;
  readonly inHighlightMark: boolean;
  readonly inSelectionStrip: boolean;
  readonly inSidebar: boolean;
  readonly inNoteDraft: boolean;
  readonly inVocabDraft: boolean;
  readonly inSidebarToggle: boolean;
}

export interface OutsidePointerDismissResult {
  readonly dismissStrip: boolean;
  readonly dismissSidebar: boolean;
  readonly dismissNoteDraft: boolean;
  readonly dismissVocabDraft: boolean;
}

/**
 * Pure policy determining which reader overlays dismiss on an outside pointerdown event.
 * Keeps Radix portals, interactive panels, highlight marks, and sidebar toggles stable.
 */
export function resolveOutsidePointerDismiss(
  input: OutsidePointerDismissInput,
): OutsidePointerDismissResult {
  if (input.inOverlayPortal) {
    return {
      dismissStrip: false,
      dismissSidebar: false,
      dismissNoteDraft: false,
      dismissVocabDraft: false,
    };
  }
  const inInteractivePanel =
    input.inSelectionStrip || input.inSidebar || input.inNoteDraft || input.inVocabDraft;
  return {
    dismissStrip: !inInteractivePanel && !input.inHighlightMark,
    dismissSidebar: !inInteractivePanel && !input.inSidebarToggle,
    dismissNoteDraft: !input.inNoteDraft,
    dismissVocabDraft: !input.inVocabDraft,
  };
}

export function ReaderShell(props: ReaderShellProps) {
  const {
    book,
    accountId = null,
    api,
    fileStore,
    onBack,
    pdfWorkerSrc,
    driveConnected = false,
    driveLoading = false,
    driveError = null,
    onRetryDrive,
    onDownloadFromDrive,
    onBookOpened,
    onFileAttached,
    onConnectDrive,
    coverUrl = null,
    initialAnchor,
    controller: externalController,
    annotationsApi,
    vocabularyApi,
    activityApi,
    onActivityFlushed,
    annotations: externalAnnotations,
    vocabulary: externalVocabulary,
    autoLoadAnnotations = false,
    defaultShowAnnotations = false,
    onRequestAi,
    ai,
    aiBusy = false,
    defaultAiDefinition,
    review = null,
    reviewSaving = false,
    reviewError = null,
    onLoadReview,
    onSaveReview,
    onReaderModeChange,
    remoteProgressMetric,
    remoteReadingSpeedWpm,
    onSyncUserReadingPreferences,
    onShareQuote,
  } = props;

  const readerRootRef = useRef<HTMLElement | null>(null);
  const { openContextMenu, openContextMenuAt } = useContextMenu();
  const prefs = useReaderPreferences();
  const fullscreen = useFullscreen(readerRootRef);
  const themePalette = useMemo(
    () => resolveReaderTheme(prefs.theme, prefs.prefersDark),
    [prefs.prefersDark, prefs.theme],
  );
  const themeVars = useMemo(
    () => getReaderThemeCssVars(prefs.theme, prefs.prefersDark),
    [prefs.prefersDark, prefs.theme],
  );

  const [topBarRevealed, setTopBarRevealed] = useState(false);
  const [bottomBarRevealed, setBottomBarRevealed] = useState(false);
  const [shellErrorMessage, setShellErrorMessage] = useState<string | null>(null);
  const lastTouchZoneAtRef = useRef(0);

  useEffect(() => {
    onReaderModeChange?.(prefs.readerMode);
    if (!prefs.readerMode) {
      setTopBarRevealed(false);
      setBottomBarRevealed(false);
    }
  }, [onReaderModeChange, prefs.readerMode]);

  const annotationsEnabled = externalAnnotations !== undefined || annotationsApi !== undefined;
  const vocabularyEnabled = externalVocabulary !== undefined || vocabularyApi !== undefined;

  const internalAnnotations = useAnnotations(annotationsApi ?? NOOP_ANNOTATIONS_API, {
    bookId: book.publicId,
    autoLoad: annotationsEnabled && externalAnnotations === undefined ? autoLoadAnnotations : false,
  });
  const annotations = externalAnnotations ?? internalAnnotations;

  const internalVocabulary = useVocabulary(vocabularyApi ?? NOOP_VOCABULARY_API, {
    autoLoad: false,
    initialBookId: book.publicId,
  });
  const vocabulary = externalVocabulary ?? internalVocabulary;

  const [timerPausedForIdle, setTimerPausedForIdle] = useState(false);
  const [screenAwakeIdle, setScreenAwakeIdle] = useState(false);
  const screenAwake = useScreenAwake({ isIdle: timerPausedForIdle || screenAwakeIdle });
  const screenAwakeWatchActive = screenAwake.prefs.enabled && screenAwake.prefs.autoReleaseOnIdle;

  const { trackerRef, idleWatchdogRef, lastPdfPageRef } = useReaderInteractionListeners({
    bookId: book.publicId,
    activityApi,
    screenAwakeWatchActive,
    idleTimeoutMs: screenAwake.idleTimeoutMs,
    onActivityFlushed,
    onTimerPausedForIdleChange: setTimerPausedForIdle,
    onScreenAwakeIdleChange: setScreenAwakeIdle,
  });

  const handleActivityEvent = useCallback(
    (event: ReaderActivityEvent) => {
      if (event.type === "locationchange") {
        idleWatchdogRef.current?.recordActivity(true);
      }
      const tracker = trackerRef.current;
      if (!tracker) {
        return;
      }
      if (event.type === "locationchange") {
        let pagesDelta: number | undefined;
        if (event.locator.native.kind === "pdf") {
          const currentPage = event.locator.native.page;
          if (lastPdfPageRef.current !== null && currentPage > lastPdfPageRef.current) {
            pagesDelta = currentPage - lastPdfPageRef.current;
          }
          lastPdfPageRef.current = currentPage;
        }
        tracker.recordEvent(event.locator.progression, pagesDelta, { isNavigation: true });
      } else if (event.type === "selectionchange" && event.selection !== null) {
        tracker.recordEvent(event.selection.locator.progression, undefined, {
          isNavigation: false,
        });
      }
    },
    [idleWatchdogRef, lastPdfPageRef, trackerRef],
  );

  const speedSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSyncUserReadingPrefsRef = useRef(onSyncUserReadingPreferences);
  onSyncUserReadingPrefsRef.current = onSyncUserReadingPreferences;

  const handleReadingSpeedUpdated = useCallback(
    (snapshot: ReadingSpeedSnapshot, calibratedGlobalWpm?: number) => {
      if (calibratedGlobalWpm !== undefined) {
        onSyncUserReadingPrefsRef.current?.({ readingSpeedWpm: calibratedGlobalWpm });
      }
      if (typeof api.updateBookPreferences !== "function") {
        return;
      }
      if (speedSyncTimerRef.current !== null) {
        clearTimeout(speedSyncTimerRef.current);
      }
      const updateBookPrefs = api.updateBookPreferences.bind(api);
      speedSyncTimerRef.current = setTimeout(() => {
        speedSyncTimerRef.current = null;
        void syncReadingSpeedToServer(
          { updateBookPreferences: updateBookPrefs },
          book.publicId,
          snapshot,
        );
      }, 2_000);
    },
    [api, book.publicId],
  );

  const handleReadingSpeedReset = useCallback(() => {
    if (speedSyncTimerRef.current !== null) {
      clearTimeout(speedSyncTimerRef.current);
      speedSyncTimerRef.current = null;
    }
    if (typeof api.updateBookPreferences === "function") {
      void syncReadingSpeedToServer(
        { updateBookPreferences: api.updateBookPreferences.bind(api) },
        book.publicId,
        null,
      );
    }
  }, [api, book.publicId]);

  useEffect(() => {
    return () => {
      if (speedSyncTimerRef.current !== null) {
        clearTimeout(speedSyncTimerRef.current);
        speedSyncTimerRef.current = null;
      }
    };
  }, []);

  const [returnState, setReturnState] = useState<ReturnAnchorState>(() =>
    loadReturnState(book.publicId),
  );
  const activeReturnAnchorRef = useRef(returnState.active);
  activeReturnAnchorRef.current = returnState.active;

  useEffect(() => {
    setReturnState(loadReturnState(book.publicId));
  }, [book.publicId]);

  const internalController = useReaderController({
    book,
    accountId,
    api,
    fileStore,
    onActivityEvent: handleActivityEvent,
    driveConnected,
    driveLoading,
    driveError,
    remoteGlobalReadingSpeedWpm: remoteReadingSpeedWpm,
    onReadingSpeedUpdated: handleReadingSpeedUpdated,
    onReadingSpeedReset: handleReadingSpeedReset,
    getReturnAnchor: () => activeReturnAnchorRef.current,
    ...(onDownloadFromDrive !== undefined ? { onDownloadFromDrive } : {}),
    ...(onBookOpened !== undefined ? { onBookOpened } : {}),
    ...(onFileAttached !== undefined ? { onFileAttached } : {}),
    ...(pdfWorkerSrc !== undefined ? { pdfWorkerSrc } : {}),
  });
  const controller = externalController ?? internalController;

  // Destructure stable controller callbacks so effects don't re-run on wrapper changes (RD-16).
  const {
    applyPresentation: applyPresentationFn,
    goTo: goToFn,
    stepPage: stepPageFn,
    clearSelection: clearSelectionFn,
    clearActiveDecorationClick: clearActiveDecorationClickFn,
    clearActiveReference: clearActiveReferenceFn,
    clearCloudSyncConflict: clearCloudSyncConflictFn,
    applyDecorations: applyDecorationsFn,
    registerFontFace: registerFontFaceFn,
    mountRef: controllerMountRef,
    reselectFile: reselectFileFn,
    open: openControllerFn,
    cancelDownload: cancelDownloadFn,
    setZoom: setZoomFn,
    status: controllerStatus,
  } = controller;

  useLoaderWakeLock(controllerStatus === "downloading");

  // Jump to optional initialAnchor once per book open when ready (US-42 compatibility).
  const appliedInitialAnchorForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialAnchor || controllerStatus !== "ready") {
      return;
    }
    const key = `${book.publicId}:${JSON.stringify(initialAnchor)}`;
    if (appliedInitialAnchorForRef.current === key) {
      return;
    }
    appliedInitialAnchorForRef.current = key;
    void goToFn(initialAnchor);
  }, [book.publicId, controllerStatus, goToFn, initialAnchor]);

  const lastHydratedRemoteMetricRef = useRef<ProgressDisplayMetric | undefined>(undefined);
  const setProgressMetric = prefs.setProgressMetric;
  const currentProgressMetric = prefs.progressMetric;
  useEffect(() => {
    if (
      remoteProgressMetric !== undefined &&
      remoteProgressMetric !== lastHydratedRemoteMetricRef.current
    ) {
      lastHydratedRemoteMetricRef.current = remoteProgressMetric;
      if (remoteProgressMetric !== currentProgressMetric) {
        setProgressMetric(remoteProgressMetric);
      }
    }
  }, [currentProgressMetric, remoteProgressMetric, setProgressMetric]);

  const handleSelectProgressMetric = useCallback(
    (nextMetric: ProgressDisplayMetric) => {
      lastHydratedRemoteMetricRef.current = nextMetric;
      setProgressMetric(nextMetric);
      onSyncUserReadingPrefsRef.current?.({ progressMetric: nextMetric });
    },
    [setProgressMetric],
  );

  const lastSyncedThemeRef = useRef<ReaderThemeId | null>(
    controller.presentation.theme ? resolveReaderTheme(controller.presentation.theme).id : null,
  );
  useEffect(() => {
    if (lastSyncedThemeRef.current === prefs.theme) {
      return;
    }
    lastSyncedThemeRef.current = prefs.theme;
    void applyPresentationFn({ theme: prefs.theme });
  }, [applyPresentationFn, prefs.theme]);

  const lastSyncedColumnCountRef = useRef<1 | 2 | null>(
    controller.presentation.columnCount ?? null,
  );
  useEffect(() => {
    if (lastSyncedColumnCountRef.current === prefs.columnCount) {
      return;
    }
    lastSyncedColumnCountRef.current = prefs.columnCount;
    void applyPresentationFn({ columnCount: prefs.columnCount });
  }, [applyPresentationFn, prefs.columnCount]);

  useReaderBookPrefsSync({
    bookId: book.publicId,
    accountId,
    api,
    enabled: externalController === undefined,
    presentation: controller.presentation,
    theme: prefs.theme,
    prefersDark: prefs.prefersDark,
    setTheme: prefs.setTheme,
    applyPresentation: applyPresentationFn,
    applyReadingSpeedSnapshot: controller.applyReadingSpeedSnapshot,
    lastSyncedThemeRef,
  });

  const handleApplyFont = useCallback(
    (fontFamily: string | undefined) => {
      void applyPresentationFn({
        fontFamily: fontFamily ?? BUNDLED_DEFAULT_FONT.family,
      });
    },
    [applyPresentationFn],
  );

  const fonts = useReaderFonts({ onApplyFont: handleApplyFont });

  const { fontReadyBookId } = useReaderFontRegistration({
    bookId: book.publicId,
    controllerStatus,
    selectedFont: fonts.selectedFont,
    applyPresentation: applyPresentationFn,
    registerFontFace: hasFontFaceHook(controller) ? registerFontFaceFn : undefined,
  });

  const [tocOpen, setTocOpen] = useState(false);
  const [displayPopoverOpen, setDisplayPopoverOpen] = useState(false);
  const [displayPopoverDefaultTab, setDisplayPopoverDefaultTab] =
    useState<ReaderDisplayTab>("theme");
  const [fontPopoverOpen, setFontPopoverOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(defaultShowAnnotations);
  const [sidebarTab, setSidebarTab] = useState<ReaderSidebarTab>(
    defaultShowAnnotations ? "annotations" : "lookup",
  );
  const [popoverLookupOpen, setPopoverLookupOpen] = useState(false);
  const [popoverMeasuredHeight, setPopoverMeasuredHeight] = useState<number | undefined>(undefined);
  const [viewportSize, setViewportSize] = useState<{
    readonly width: number;
    readonly height: number;
  }>(() => {
    if (typeof window === "undefined") {
      return { width: 1280, height: 800 };
    }
    return { width: window.innerWidth, height: window.innerHeight };
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [jumpDialogOpen, setJumpDialogOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [noteText, setNoteText] = useState("");
  const [vocabNotice, setVocabNotice] = useState<{
    readonly kind: "saved" | "error";
    readonly message: string;
  } | null>(null);
  const vocabNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectionStripRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLDivElement | null>(null);
  const lockedPlacementRef = useRef<{
    readonly key: string;
    readonly placement: "above" | "below";
  } | null>(null);
  const sidebarTabRef = useRef<ReaderSidebarTab>(sidebarTab);
  sidebarTabRef.current = sidebarTab;
  const [translateTarget, setTranslateTarget] = useState<string>(() =>
    readStoredTranslateLanguage(),
  );
  const [domSelection, setDomSelection] = useState<{
    readonly text: string;
    readonly prefix?: string | undefined;
    readonly suffix?: string | undefined;
    readonly rect?: SelectionViewportRect | undefined;
  } | null>(null);
  const [lookupSelection, setLookupSelection] = useState<{
    readonly text: string;
    readonly prefix?: string | undefined;
    readonly suffix?: string | undefined;
  } | null>(null);
  const [activeLookupTask, setActiveLookupTask] = useState<AiTask>("define");
  const isDesktopViewport = useReaderMediaQuery("(min-width: 1024px)", true);
  const autoLookupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoLookupKeyRef = useRef<string | null>(null);
  const lookupSuppressedKeyRef = useRef<string | null>(null);

  const hasAiIntegration = ai !== undefined || onRequestAi !== undefined;
  const effectiveAiBusy = ai?.loading ?? aiBusy;
  const showAnnotations = sidebarOpen && sidebarTab === "annotations";

  const activeSelectionText = controller.selection?.text ?? domSelection?.text ?? null;
  const activeSelectionPrefix = controller.selection?.prefix ?? domSelection?.prefix;
  const activeSelectionSuffix = controller.selection?.suffix ?? domSelection?.suffix;
  const activeSelectionRect = controller.selection?.rect ?? domSelection?.rect;

  // Derive bookmarked state from persisted annotations at the current locator (RD-44).
  const bookmarked = useMemo(() => {
    if (!annotationsEnabled || !controller.locator) {
      return false;
    }
    const currentContract = toContractAnchor(controller.locator.native);
    return annotations.items.some(
      (item) =>
        item.type === "bookmark" &&
        !item.deletedAt &&
        item.bookId === book.publicId &&
        anchorsEqual(item.location, currentContract),
    );
  }, [annotations.items, annotationsEnabled, book.publicId, controller.locator]);

  const activeHighlight = useMemo(() => {
    const click = controller.activeDecorationClick;
    if (!click || !annotationsEnabled) {
      return null;
    }
    const found = annotations.items.find(
      (item) =>
        item.publicId === click.decorationId && item.type === "highlight" && item.color !== "none",
    );
    return found ?? null;
  }, [annotations.items, annotationsEnabled, controller.activeDecorationClick]);

  const activeHighlightColor: SelectableHighlightColor | undefined =
    activeHighlight && activeHighlight.color !== "none" ? activeHighlight.color : undefined;
  const isEditingHighlight = activeSelectionText === null && activeHighlight !== null;
  const stripText = activeSelectionText ?? activeHighlight?.selectedText ?? null;
  const stripPrefix = activeSelectionText !== null ? activeSelectionPrefix : undefined;
  const stripSuffix = activeSelectionText !== null ? activeSelectionSuffix : undefined;
  const stripRect =
    activeSelectionText !== null ? activeSelectionRect : controller.activeDecorationClick?.rect;

  const showVocabNotice = useCallback((kind: "saved" | "error", message: string) => {
    if (vocabNoticeTimerRef.current !== null) {
      clearTimeout(vocabNoticeTimerRef.current);
    }
    setVocabNotice({ kind, message });
    vocabNoticeTimerRef.current = setTimeout(
      () => {
        vocabNoticeTimerRef.current = null;
        setVocabNotice(null);
      },
      kind === "saved" ? 2400 : 4000,
    );
  }, []);

  useEffect(() => {
    return () => {
      if (vocabNoticeTimerRef.current !== null) {
        clearTimeout(vocabNoticeTimerRef.current);
      }
    };
  }, []);

  const cancelPendingAutoLookup = useCallback(() => {
    if (autoLookupTimerRef.current !== null) {
      clearTimeout(autoLookupTimerRef.current);
      autoLookupTimerRef.current = null;
    }
    if (activeSelectionText !== null) {
      lookupSuppressedKeyRef.current = activeSelectionText.trim();
    }
    ai?.cancelActiveRequest();
  }, [activeSelectionText, ai]);

  const sidebarOpenRef = useRef(false);
  sidebarOpenRef.current = sidebarOpen;

  const dispatchAiRequest = useCallback(
    (task: AiTask, text: string, prefix?: string, suffix?: string, options?: RequestAiOptions) => {
      const trimmed = text.trim();
      if (trimmed === "") {
        return;
      }
      const context = clampLookupContext(prefix, suffix);
      const draft: AiDraftRequest = {
        task,
        selectedText: trimmed,
        ...context,
        ...(task === "translate" ? { targetLanguage: translateTarget.trim() || "es" } : {}),
      };
      setLookupSelection({
        text: trimmed,
        prefix: context.contextBefore,
        suffix: context.contextAfter,
      });
      setActiveLookupTask(task);
      if (ai !== undefined) {
        if (!(sidebarOpenRef.current && sidebarTabRef.current === "lookup")) {
          setPopoverLookupOpen(true);
        }
        void ai.requestWithConsent(draft, options);
        return;
      }
      onRequestAi?.(draft, options);
    },
    [ai, onRequestAi, translateTarget],
  );

  const handleExpandLookupToSidebar = useCallback(() => {
    setPopoverLookupOpen(false);
    setSidebarTab("lookup");
    setSidebarOpen(true);
  }, []);

  const readHostDomSelection = useCallback(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    const host = document.getElementById("lector-book-content");
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setDomSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!host?.contains(range.commonAncestorContainer)) {
      return;
    }
    const text = sel.toString().trim();
    if (text === "") {
      setDomSelection(null);
      return;
    }
    const rect = normalizeViewportRect(range.getBoundingClientRect());
    let context: { prefix?: string | undefined; suffix?: string | undefined } = {};
    try {
      const container = range.commonAncestorContainer;
      const scope =
        container.nodeType === 1 ? (container as Element) : (container.parentElement ?? host);
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(scope);
      beforeRange.setEnd(range.startContainer, range.startOffset);
      const afterRange = document.createRange();
      afterRange.selectNodeContents(scope);
      afterRange.setStart(range.endContainer, range.endOffset);
      context = extractSelectionContextFromDomText(
        beforeRange.toString(),
        afterRange.toString(),
        DEFAULT_SELECTION_CONTEXT_CHARS,
      );
    } catch {
      context = {};
    }
    setDomSelection({
      text,
      ...(context.prefix !== undefined ? { prefix: context.prefix } : {}),
      ...(context.suffix !== undefined ? { suffix: context.suffix } : {}),
      ...(rect !== undefined ? { rect } : {}),
    });
  }, []);

  useEffect(() => {
    if (!hasAiIntegration || typeof document === "undefined") {
      return;
    }
    const onSettle = () => {
      setTimeout(readHostDomSelection, 0);
    };
    document.addEventListener("mouseup", onSettle);
    document.addEventListener("touchend", onSettle);
    document.addEventListener("keyup", onSettle);
    return () => {
      document.removeEventListener("mouseup", onSettle);
      document.removeEventListener("touchend", onSettle);
      document.removeEventListener("keyup", onSettle);
    };
  }, [hasAiIntegration, readHostDomSelection]);

  const dismissSelectionStrip = useCallback(() => {
    cancelPendingAutoLookup();
    lookupSuppressedKeyRef.current = null;
    lockedPlacementRef.current = null;
    setPopoverLookupOpen(false);
    setPopoverMeasuredHeight(undefined);
    clearAllReaderTextSelections();
    clearSelectionFn();
    clearActiveDecorationClickFn?.();
    setDomSelection(null);
  }, [cancelPendingAutoLookup, clearActiveDecorationClickFn, clearSelectionFn]);

  useEffect(() => {
    if (isEditingHighlight) {
      setPopoverLookupOpen(false);
    }
  }, [isEditingHighlight]);

  const hasStripVisibleRef = useRef(false);
  hasStripVisibleRef.current = stripText !== null && stripText.trim() !== "";
  const isDesktopViewportRef = useRef(isDesktopViewport);
  isDesktopViewportRef.current = isDesktopViewport;

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onResize = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const isInsideOverlayPortal = (element: Element): boolean =>
      element.closest(
        '[data-radix-popper-content-wrapper], [role="menu"], [role="dialog"], [role="listbox"]',
      ) !== null;

    const handleHostPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      const element = target instanceof Element ? target : target.parentElement;
      const decision = resolveOutsidePointerDismiss({
        inOverlayPortal: element !== null && isInsideOverlayPortal(element),
        inHighlightMark:
          element !== null && element.closest("mark[data-lector-highlight-id]") !== null,
        inSelectionStrip: Boolean(selectionStripRef.current?.contains(target)),
        inSidebar: Boolean(sidebarRef.current?.contains(target)),
        inNoteDraft: Boolean(sidebarRef.current?.contains(target)),
        inVocabDraft: false,
        inSidebarToggle: element !== null && element.closest("[data-sidebar-toggle]") !== null,
      });
      if (decision.dismissStrip) {
        if (hasStripVisibleRef.current) {
          dismissSelectionStrip();
        } else {
          clearAllReaderTextSelections();
        }
      }
      if (decision.dismissSidebar && sidebarOpenRef.current && isDesktopViewportRef.current) {
        setSidebarOpen(false);
      }
    };
    const handleIframePointerDown = () => {
      setDisplayPopoverOpen(false);
      setFontPopoverOpen(false);
      setMoreMenuOpen(false);
      setShortcutsOpen(false);
      if (hasStripVisibleRef.current) {
        dismissSelectionStrip();
      } else {
        clearAllReaderTextSelections();
        clearActiveDecorationClickFn?.();
      }
      if (sidebarOpenRef.current && isDesktopViewportRef.current) {
        setSidebarOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleHostPointerDown, true);
    window.addEventListener("lector-reader-iframe-pointerdown", handleIframePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handleHostPointerDown, true);
      window.removeEventListener("lector-reader-iframe-pointerdown", handleIframePointerDown);
    };
  }, [clearActiveDecorationClickFn, dismissSelectionStrip]);

  useEffect(() => {
    if (autoLookupTimerRef.current !== null) {
      clearTimeout(autoLookupTimerRef.current);
      autoLookupTimerRef.current = null;
    }
    if (!hasAiIntegration || !prefs.autoLookup || activeSelectionText === null) {
      if (activeSelectionText === null) {
        lastAutoLookupKeyRef.current = null;
        lookupSuppressedKeyRef.current = null;
      }
      return;
    }
    const trimmed = activeSelectionText.trim();
    if (trimmed === "") {
      return;
    }
    if (lookupSuppressedKeyRef.current === trimmed || lastAutoLookupKeyRef.current === trimmed) {
      return;
    }
    const inferredTask = classifySelectionTask(trimmed);
    const contextPrefix = activeSelectionPrefix;
    const contextSuffix = activeSelectionSuffix;
    autoLookupTimerRef.current = setTimeout(() => {
      autoLookupTimerRef.current = null;
      if (lookupSuppressedKeyRef.current === trimmed) {
        return;
      }
      lastAutoLookupKeyRef.current = trimmed;
      dispatchAiRequest(inferredTask, trimmed, contextPrefix, contextSuffix, {
        allowRememberedConsent: true,
      });
    }, AUTO_LOOKUP_DEBOUNCE_MS);

    return () => {
      if (autoLookupTimerRef.current !== null) {
        clearTimeout(autoLookupTimerRef.current);
        autoLookupTimerRef.current = null;
      }
    };
  }, [
    activeSelectionPrefix,
    activeSelectionSuffix,
    activeSelectionText,
    dispatchAiRequest,
    hasAiIntegration,
    prefs.autoLookup,
  ]);

  const handleBack = useCallback(() => {
    const tracker = trackerRef.current;
    if (tracker) {
      void tracker.dispose().catch(() => {});
    }
    if (prefs.readerMode) {
      onReaderModeChange?.(false);
    }
    onBack();
  }, [onBack, onReaderModeChange, prefs.readerMode, trackerRef]);

  const handleReselect = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) {
        return;
      }
      setShellErrorMessage(null);
      void reselectFileFn(file).catch((error) => {
        setShellErrorMessage(
          error instanceof Error && error.message
            ? error.message
            : "Couldn’t save that file on this device. Please try again.",
        );
      });
    },
    [reselectFileFn],
  );

  const setTheme = prefs.setTheme;
  const handleThemeChange = useCallback(
    (nextTheme: ReaderThemeId) => {
      setTheme(nextTheme);
      lastSyncedThemeRef.current = nextTheme;
      void applyPresentationFn({ theme: nextTheme });
    },
    [applyPresentationFn, setTheme],
  );

  const showFontControls = controller.controls.showFontControls;
  const currentFontSize = controller.presentation.fontSize ?? 18;
  const adjustFontSize = useCallback(
    (delta: number) => {
      if (!showFontControls) {
        return;
      }
      void applyPresentationFn({ fontSize: clampFontSize(currentFontSize + delta) });
    },
    [applyPresentationFn, currentFontSize, showFontControls],
  );

  const highlightDecorations = useMemo<readonly ReaderDecoration[]>(() => {
    if (!annotationsEnabled) {
      return [];
    }
    const list: ReaderDecoration[] = [];
    for (const item of annotations.items) {
      if (item.type !== "highlight" || item.color === "none") {
        continue;
      }
      if (item.location.kind === "normalized") {
        continue;
      }
      if (item.bookId !== book.publicId) {
        continue;
      }
      const anchor = fromContractAnchor(item.location);
      const quote =
        anchor.payload.textQuote ??
        (item.selectedText !== undefined && item.selectedText.trim() !== ""
          ? { exact: item.selectedText }
          : undefined);
      const enrichedAnchor =
        quote !== undefined
          ? {
              ...anchor,
              payload: {
                ...anchor.payload,
                textQuote: quote,
              },
            }
          : anchor;
      list.push({
        id: item.publicId,
        anchor: enrichedAnchor,
        kind: "highlight",
        color: item.color,
        ...(item.anchorState !== undefined ? { anchorState: item.anchorState } : {}),
      });
    }
    return list;
  }, [annotations.items, annotationsEnabled, book.publicId]);

  useEffect(() => {
    if (controllerStatus !== "ready") {
      return;
    }
    void applyDecorationsFn(highlightDecorations);
  }, [applyDecorationsFn, controllerStatus, highlightDecorations]);

  const handleBookmark = useCallback(() => {
    if (!annotationsEnabled || !controller.locator) {
      return;
    }
    const exactQuote = controller.locator.native.textQuote?.exact;
    void annotations
      .createAnnotation({
        bookId: book.publicId,
        type: "bookmark",
        color: "none",
        location: toContractAnchor(controller.locator.native),
        ...(exactQuote !== undefined && exactQuote !== "" ? { selectedText: exactQuote } : {}),
      })
      .then((created) => {
        if (created !== null) {
          showVocabNotice("saved", "Location bookmarked");
        } else {
          showVocabNotice("error", "Couldn’t save bookmark. Please try again.");
        }
      })
      .catch(() => {
        showVocabNotice("error", "Couldn’t save bookmark. Please try again.");
      });
  }, [annotations, annotationsEnabled, book.publicId, controller.locator, showVocabNotice]);

  const handleHighlight = (color: SelectableHighlightColor) => {
    if (!annotationsEnabled) {
      return;
    }
    cancelPendingAutoLookup();
    setPopoverLookupOpen(false);
    if (controller.selection) {
      const selection = controller.selection;
      void annotations
        .createAnnotation({
          bookId: book.publicId,
          type: "highlight",
          color,
          location: toContractAnchor(selection.locator.native),
          ...(selection.text !== "" ? { selectedText: selection.text } : {}),
        })
        .then((created) => {
          if (created !== null) {
            clearSelectionFn();
            setDomSelection(null);
          }
        });
      return;
    }
    if (activeHighlight) {
      if (activeHighlight.color === color) {
        void annotations.deleteAnnotation(activeHighlight.publicId).then((ok) => {
          if (ok) {
            clearActiveDecorationClickFn?.();
          }
        });
        return;
      }
      void annotations.updateAnnotation(activeHighlight.publicId, {
        color,
        baseRevision: activeHighlight.revision,
      });
    }
  };

  const handleDeleteActiveHighlight = () => {
    if (!annotationsEnabled || !activeHighlight) {
      return;
    }
    void annotations.deleteAnnotation(activeHighlight.publicId).then((ok) => {
      if (ok) {
        clearActiveDecorationClickFn?.();
      }
    });
  };

  const handleStartNote = () => {
    if (!annotationsEnabled) {
      return;
    }
    cancelPendingAutoLookup();
    setPopoverLookupOpen(false);
    let nextDraft: NoteDraft | null = null;
    let initialNoteText = "";
    if (controller.selection) {
      nextDraft = {
        location: toContractAnchor(controller.selection.locator.native),
        ...(controller.selection.text !== "" ? { selectedText: controller.selection.text } : {}),
      };
      clearSelectionFn();
      setDomSelection(null);
    } else if (activeHighlight) {
      nextDraft = {
        location: activeHighlight.location,
        ...(activeHighlight.selectedText !== undefined
          ? { selectedText: activeHighlight.selectedText }
          : {}),
      };
      initialNoteText = activeHighlight.note ?? "";
      clearActiveDecorationClickFn?.();
    } else if (stripText !== null && stripText.trim() !== "" && controller.locator) {
      nextDraft = {
        location: toContractAnchor(controller.locator.native),
        selectedText: stripText.trim(),
      };
      setDomSelection(null);
    }
    if (nextDraft !== null) {
      setNoteDraft(nextDraft);
      setNoteText(initialNoteText);
      setSidebarTab("annotations");
      setSidebarOpen(true);
      if (externalAnnotations === undefined) {
        void annotations.load();
      }
    }
  };

  const handleSaveNote = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!noteDraft) {
        return;
      }
      const trimmed = noteText.trim();
      if (trimmed === "") {
        return;
      }
      void annotations
        .createAnnotation({
          bookId: book.publicId,
          type: "note",
          color: "none",
          location: noteDraft.location,
          ...(noteDraft.selectedText !== undefined ? { selectedText: noteDraft.selectedText } : {}),
          note: trimmed,
        })
        .then((created) => {
          if (created !== null) {
            setNoteDraft(null);
            setNoteText("");
          }
        });
    },
    [annotations, book.publicId, noteDraft, noteText],
  );

  const quickSaveWord = useCallback(
    (input: {
      readonly term: string;
      readonly context?: string | undefined;
      readonly aiDefinition?: string | undefined;
      readonly sourceAnnotationId?: string | undefined;
    }) => {
      if (!vocabularyEnabled) {
        return;
      }
      const payload = buildQuickSaveVocabPayload({
        bookId: book.publicId,
        term: input.term,
        context: input.context,
        aiDefinition: input.aiDefinition ?? defaultAiDefinition,
        sourceAnnotationId: input.sourceAnnotationId,
      });
      if (!payload) {
        return;
      }
      void vocabulary
        .createEntry(payload)
        .then((created) => {
          if (created !== null) {
            const label = payload.term.length > 36 ? `${payload.term.slice(0, 35)}…` : payload.term;
            showVocabNotice("saved", `Saved “${label}”`);
          } else {
            showVocabNotice("error", "Couldn't save that word. Please try again.");
          }
        })
        .catch(() => {
          showVocabNotice("error", "Couldn't save that word. Please try again.");
        });
    },
    [book.publicId, defaultAiDefinition, showVocabNotice, vocabulary, vocabularyEnabled],
  );

  const handleStartSaveWord = () => {
    if (!vocabularyEnabled) {
      return;
    }
    cancelPendingAutoLookup();
    if (controller.selection) {
      const ctxParts = [
        controller.selection.prefix,
        controller.selection.text,
        controller.selection.suffix,
      ]
        .filter((part): part is string => part !== undefined && part.trim() !== "")
        .join(" ");
      const term = controller.selection.text;
      clearSelectionFn();
      setDomSelection(null);
      quickSaveWord({ term, context: ctxParts || term });
      return;
    }
    if (activeHighlight?.selectedText) {
      const term = activeHighlight.selectedText;
      const sourceAnnotationId = activeHighlight.publicId;
      clearActiveDecorationClickFn?.();
      quickSaveWord({ term, context: term, sourceAnnotationId });
    }
  };

  const handleSaveWordFromLookup = useCallback(
    (term: string, aiDef?: string) => {
      if (!vocabularyEnabled) {
        return;
      }
      const ctxParts = [lookupSelection?.prefix, term, lookupSelection?.suffix]
        .filter((part): part is string => part !== undefined && part.trim() !== "")
        .join(" ");
      quickSaveWord({
        term,
        context: ctxParts || term,
        ...(aiDef !== undefined ? { aiDefinition: aiDef } : {}),
      });
    },
    [lookupSelection, quickSaveWord, vocabularyEnabled],
  );

  const handleChangeTranslateLanguage = useCallback(
    (nextLang: string) => {
      setTranslateTarget(nextLang);
      writeStoredTranslateLanguage(nextLang);
      if (ai !== undefined && lookupSelection && activeLookupTask === "translate") {
        const context = clampLookupContext(lookupSelection.prefix, lookupSelection.suffix);
        void ai.requestWithConsent(
          {
            task: "translate",
            selectedText: lookupSelection.text,
            ...context,
            targetLanguage: nextLang,
          },
          { allowRememberedConsent: true },
        );
      }
    },
    [activeLookupTask, ai, lookupSelection],
  );

  const handleToggleAnnotations = useCallback(() => {
    setSidebarOpen((prevOpen) => {
      const opening = !(prevOpen && sidebarTab === "annotations");
      if (opening) {
        setSidebarTab("annotations");
        if (annotationsEnabled && externalAnnotations === undefined) {
          void annotations.load();
        }
      }
      return opening;
    });
  }, [annotations, annotationsEnabled, externalAnnotations, sidebarTab]);

  const handleToggleToc = useCallback(() => {
    if (controller.controls.showToc && controller.toc.length > 0) {
      setTocOpen((prev) => !prev);
    }
  }, [controller.controls.showToc, controller.toc.length]);

  const handleOpenReview = useCallback(() => {
    setSidebarTab("review");
    setSidebarOpen(true);
    onLoadReview?.(book.publicId);
  }, [book.publicId, onLoadReview]);

  const handleSidebarTabChange = useCallback(
    (nextTab: ReaderSidebarTab) => {
      setSidebarTab(nextTab);
      if (nextTab === "annotations" && annotationsEnabled && externalAnnotations === undefined) {
        void annotations.load();
      }
      if (nextTab === "review") {
        onLoadReview?.(book.publicId);
      }
    },
    [annotations, annotationsEnabled, book.publicId, externalAnnotations, onLoadReview],
  );

  const handleCloseSidebar = useCallback(() => setSidebarOpen(false), []);

  const handleEscape = useCallback(() => {
    if (shortcutsOpen) {
      setShortcutsOpen(false);
      return;
    }
    if (noteDraft !== null) {
      setNoteDraft(null);
      setNoteText("");
      return;
    }
    if (popoverLookupOpen) {
      cancelPendingAutoLookup();
      setPopoverLookupOpen(false);
      return;
    }
    if (activeHighlight !== null) {
      clearActiveDecorationClickFn?.();
      return;
    }
    if (sidebarOpen) {
      setSidebarOpen(false);
      return;
    }
    if (tocOpen) {
      setTocOpen(false);
      return;
    }
    if (prefs.readerMode && (topBarRevealed || bottomBarRevealed)) {
      setTopBarRevealed(false);
      setBottomBarRevealed(false);
      return;
    }
    if (prefs.readerMode) {
      prefs.setReaderMode(false);
    }
  }, [
    activeHighlight,
    bottomBarRevealed,
    cancelPendingAutoLookup,
    clearActiveDecorationClickFn,
    noteDraft,
    popoverLookupOpen,
    prefs,
    shortcutsOpen,
    sidebarOpen,
    tocOpen,
    topBarRevealed,
  ]);

  const hasToc = controller.controls.showToc && controller.toc.length > 0;
  const firstTocItem = hasToc ? controller.toc[0] : undefined;
  const lastTocItem = hasToc ? controller.toc[controller.toc.length - 1] : undefined;

  const currentChapterLabel = useMemo(() => {
    if (controller.toc.length === 0) {
      return undefined;
    }
    const native = controller.locator?.native;
    if (native?.kind === "epub" && native.href) {
      const match = controller.toc.find(
        (item) =>
          item.anchor.payload.kind === "epub" &&
          item.anchor.payload.href !== undefined &&
          native.href?.includes(item.anchor.payload.href),
      );
      if (match) {
        return match.label;
      }
    }
    return controller.toc[0]?.label;
  }, [controller.locator, controller.toc]);

  const resolveSerializedCurrentLocator = useCallback((): string | undefined => {
    if (!controller.locator) {
      return undefined;
    }
    try {
      return JSON.stringify(toContractAnchor(controller.locator.native));
    } catch {
      return undefined;
    }
  }, [controller.locator]);

  const parseStoredAnchor = useCallback((serialized: string | undefined): ReaderAnchor | null => {
    if (!serialized) {
      return null;
    }
    try {
      return fromContractAnchor(JSON.parse(serialized) as Parameters<typeof fromContractAnchor>[0]);
    } catch {
      return null;
    }
  }, []);

  const recordJumpAndGoTo = useCallback(
    (
      destinationAnchor: ReaderAnchor,
      destinationProgress: number,
      source: ReturnJumpSource,
      destinationLabel?: string,
    ) => {
      const originLocator = resolveSerializedCurrentLocator();
      let destinationLocator: string | undefined;
      try {
        destinationLocator = JSON.stringify(toContractAnchor(destinationAnchor.payload));
      } catch {
        destinationLocator = undefined;
      }
      const nextState = recordTemporaryJump(book.publicId, {
        origin: {
          progress: controller.progress,
          locator: originLocator,
          chapterLabel: currentChapterLabel,
          pageNumber: controller.positionMetrics?.page,
        },
        destination: {
          progress: destinationProgress,
          locator: destinationLocator,
          label: destinationLabel,
        },
        source,
      });
      setReturnState(nextState);
      void goToFn(destinationAnchor);
    },
    [
      book.publicId,
      controller.positionMetrics?.page,
      controller.progress,
      currentChapterLabel,
      goToFn,
      resolveSerializedCurrentLocator,
    ],
  );

  const handleSeekProgress = useMemo(() => {
    if (controller.locator?.native.kind !== "epub") {
      return undefined;
    }
    return (progression: number) => {
      recordJumpAndGoTo(
        {
          format: "epub",
          version: 1,
          payload: { kind: "epub", progression },
        },
        progression,
        "scrub",
      );
    };
  }, [controller.locator?.native.kind, recordJumpAndGoTo]);

  const availableProgressMetrics = useMemo<readonly ProgressDisplayMetric[]>(() => {
    const metrics: ProgressDisplayMetric[] = ["percentage"];
    const pm = controller.positionMetrics;
    const idx = controller.metricsIndex;
    if ((pm && pm.totalLocations > 0) || (idx && idx.totalLocations > 0)) {
      metrics.push("location");
    }
    if (pm?.hasWordCounts || idx?.hasWordCounts) {
      metrics.push("time-left-in-chapter", "time-left-in-book");
    }
    if (
      (pm?.totalPages !== undefined && pm.totalPages > 0) ||
      (idx?.totalPages !== undefined && idx.totalPages > 0)
    ) {
      metrics.push("page");
    }
    return metrics;
  }, [controller.metricsIndex, controller.positionMetrics]);

  const formattedProgressMetric = useMemo(() => {
    const pm = controller.positionMetrics;
    const speed = controller.readingSpeed;
    return formatProgressMetric(prefs.progressMetric, {
      progress: controller.progress,
      location: pm?.location,
      totalLocations: pm?.totalLocations ?? controller.metricsIndex?.totalLocations,
      chapterWordsRemaining: pm?.chapterWordsRemaining,
      bookWordsRemaining: pm?.bookWordsRemaining,
      wpm: speed?.effectiveWpm,
      speedStatus: speed?.status,
      page: pm?.page,
      totalPages: pm?.totalPages ?? controller.metricsIndex?.totalPages,
    });
  }, [
    controller.metricsIndex?.totalLocations,
    controller.metricsIndex?.totalPages,
    controller.positionMetrics,
    controller.progress,
    controller.readingSpeed,
    prefs.progressMetric,
  ]);

  const handleCycleProgressMetric = useCallback(() => {
    const next = getNextProgressMetric(prefs.progressMetric, availableProgressMetrics);
    handleSelectProgressMetric(next);
  }, [availableProgressMetrics, handleSelectProgressMetric, prefs.progressMetric]);

  const isTopBarOverlay = prefs.readerMode && !prefs.pinPrefs.pinTopBar;
  const isBottomBarOverlay = prefs.readerMode && !prefs.pinPrefs.pinBottomBar;
  const showTopBar = !isTopBarOverlay || topBarRevealed;
  const showBottomBar = !isBottomBarOverlay || bottomBarRevealed;
  const hasReaderModeZoneBars = isTopBarOverlay || isBottomBarOverlay;
  const showEdgeNav =
    controller.controls.showPagination &&
    (controller.presentation.layout ?? "paginated") === "paginated" &&
    !controller.missingFile;

  const hasOpenOverlay =
    tocOpen ||
    displayPopoverOpen ||
    fontPopoverOpen ||
    moreMenuOpen ||
    sidebarOpen ||
    shortcutsOpen ||
    jumpDialogOpen ||
    noteDraft !== null;

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const handleSurfaceRef = useCallback(
    (element: HTMLDivElement | null) => {
      surfaceRef.current = element;
      controllerMountRef(element);
    },
    [controllerMountRef],
  );

  const tts = useTts({
    surfaceRef,
    isReady: controllerStatus === "ready" && !controller.missingFile,
    bookId: book.publicId,
    chapterKey: currentChapterLabel,
    progress: controller.progress,
    accentHex: themePalette.accent,
    isDark: themePalette.isDark,
    getReadableContent: controller.getReadableContent,
    revealReadableRange: controller.revealReadableRange,
    onAdvancePage: controller.controls.showPagination ? () => stepPageFn(1) : undefined,
  });

  const lastSnippetErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (tts.channel === "snippet" && tts.status === "error" && tts.error) {
      if (lastSnippetErrorRef.current !== tts.error.message) {
        lastSnippetErrorRef.current = tts.error.message;
        showVocabNotice("error", tts.error.message);
      }
    } else if (tts.status !== "error") {
      lastSnippetErrorRef.current = null;
    }
  }, [showVocabNotice, tts.channel, tts.error, tts.status]);

  useEffect(() => {
    if (tts.channel !== "book" || tts.status !== "speaking" || !tts.prefs.keepScreenAwake) {
      return;
    }
    setScreenAwakeIdle(false);
    idleWatchdogRef.current?.reset();
    const timer = setInterval(() => {
      idleWatchdogRef.current?.recordActivity(false);
    }, 15_000);
    return () => clearInterval(timer);
  }, [idleWatchdogRef, tts.channel, tts.prefs.keepScreenAwake, tts.status]);

  useReaderShortcuts({
    onNextPage: controller.controls.showPagination ? () => void stepPageFn(1) : undefined,
    onPrevPage: controller.controls.showPagination ? () => void stepPageFn(-1) : undefined,
    onGoStart: firstTocItem ? () => void goToFn(firstTocItem.anchor) : undefined,
    onGoEnd: lastTocItem ? () => void goToFn(lastTocItem.anchor) : undefined,
    onGoToLocation: controller.metricsIndex ? () => setJumpDialogOpen(true) : undefined,
    onToggleReaderMode: prefs.toggleReaderMode,
    onToggleFullscreen: () => void fullscreen.toggleFullscreen(),
    onToggleToc: hasToc ? handleToggleToc : undefined,
    onToggleAnnotations: annotationsEnabled ? handleToggleAnnotations : undefined,
    onToggleReadAloud:
      tts.supported && !controller.missingFile ? tts.toggleBookReadAloud : undefined,
    onBookmark: annotationsEnabled ? handleBookmark : undefined,
    onDecreaseFontSize: showFontControls ? () => adjustFontSize(-1) : undefined,
    onIncreaseFontSize: showFontControls ? () => adjustFontSize(1) : undefined,
    onToggleShortcuts: () => setShortcutsOpen((prev) => !prev),
    onEscape: handleEscape,
  });

  const handleTopZoneToggle = useCallback(() => {
    if (!isTopBarOverlay) return;
    lastTouchZoneAtRef.current = Date.now();
    setTopBarRevealed((prev) => !prev);
  }, [isTopBarOverlay]);

  const handleBottomZoneToggle = useCallback(() => {
    if (!isBottomBarOverlay) return;
    lastTouchZoneAtRef.current = Date.now();
    setBottomBarRevealed((prev) => !prev);
  }, [isBottomBarOverlay]);

  const handleCenterZoneDismiss = useCallback(() => {
    if (!hasReaderModeZoneBars) return;
    lastTouchZoneAtRef.current = Date.now();
    setTopBarRevealed(false);
    setBottomBarRevealed(false);
  }, [hasReaderModeZoneBars]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !hasReaderModeZoneBars || hasOpenOverlay) {
      return undefined;
    }
    const handleViewportClick = (event: MouseEvent) => {
      if (event.defaultPrevented || Date.now() - lastTouchZoneAtRef.current < 450) {
        return;
      }
      if (isTouchNavInteractiveTarget(event.target)) {
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (
        targetEl?.closest?.(
          '[data-slot="reader-top-bar"], [data-slot="reader-bottom-bar"], [data-slot="reader-bottom-bar-container"]',
        )
      ) {
        return;
      }
      const selection = typeof window !== "undefined" ? window.getSelection?.() : null;
      if (selection && selection.toString().trim().length > 0) {
        return;
      }
      const rect = viewport.getBoundingClientRect();
      if (rect.height <= 0) {
        return;
      }
      const y = event.clientY - rect.top;
      const zonePx = rect.height * DEFAULT_VERTICAL_ZONE_RATIO;
      if (y <= zonePx) {
        handleTopZoneToggle();
      } else if (y >= rect.height - zonePx) {
        handleBottomZoneToggle();
      } else if (topBarRevealed || bottomBarRevealed) {
        setTopBarRevealed(false);
        setBottomBarRevealed(false);
      }
    };
    viewport.addEventListener("click", handleViewportClick);
    return () => {
      viewport.removeEventListener("click", handleViewportClick);
    };
  }, [
    bottomBarRevealed,
    handleBottomZoneToggle,
    handleTopZoneToggle,
    hasOpenOverlay,
    hasReaderModeZoneBars,
    topBarRevealed,
  ]);

  useReaderTouchNav(surfaceRef, {
    enabled: (showEdgeNav || hasReaderModeZoneBars) && !hasOpenOverlay,
    enableVerticalZones: hasReaderModeZoneBars,
    verticalZoneRatio: DEFAULT_VERTICAL_ZONE_RATIO,
    edgeRatio: resolveEdgeTapRatio(prefs.edgeTapThreshold),
    onPrevPage: showEdgeNav ? () => void stepPageFn(-1) : undefined,
    onNextPage: showEdgeNav ? () => void stepPageFn(1) : undefined,
    onTopTap: isTopBarOverlay ? handleTopZoneToggle : undefined,
    onBottomTap: isBottomBarOverlay ? handleBottomZoneToggle : undefined,
    onCenterTap:
      hasReaderModeZoneBars && (topBarRevealed || bottomBarRevealed)
        ? handleCenterZoneDismiss
        : undefined,
  });

  const showSelectionPopover =
    (annotationsEnabled || vocabularyEnabled || hasAiIntegration) &&
    !(sidebarOpen && sidebarTab === "lookup") &&
    ((stripText !== null && stripText.trim() !== "") || isEditingHighlight);
  const showAiActions = hasAiIntegration && stripText !== null && stripText.trim() !== "";
  const inferredSelectionTask = useMemo(
    () => (stripText ? classifySelectionTask(stripText) : "define"),
    [stripText],
  );
  const isPopoverLookupExpanded = ai !== undefined && popoverLookupOpen && !isEditingHighlight;
  const popoverSelectionKey = isEditingHighlight
    ? `hl-${activeHighlight?.publicId ?? ""}`
    : stripText
      ? `sel-${stripText.trim().slice(0, 48)}`
      : "";

  const handleAiAction = (task: AiDraftRequest["task"]) => {
    if (!stripText) {
      return;
    }
    lastAutoLookupKeyRef.current = stripText.trim();
    dispatchAiRequest(task, stripText, stripPrefix, stripSuffix, {
      allowRememberedConsent: true,
    });
  };

  useEffect(() => {
    if (!showSelectionPopover) {
      setPopoverMeasuredHeight(undefined);
      lockedPlacementRef.current = null;
      return;
    }
    const el = selectionStripRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.height > 0) {
        setPopoverMeasuredHeight(Math.round(entry.contentRect.height));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [showSelectionPopover]);

  const floatingLookupPos = useMemo(() => {
    if (!stripRect || viewportSize.width <= 0 || viewportSize.height <= 0) {
      return undefined;
    }
    const locked =
      isPopoverLookupExpanded &&
      lockedPlacementRef.current !== null &&
      lockedPlacementRef.current.key === popoverSelectionKey
        ? lockedPlacementRef.current.placement
        : undefined;
    const pos = computeFloatingLookupPosition({
      rect: stripRect,
      viewportWidth: viewportSize.width,
      viewportHeight: viewportSize.height,
      expanded: isPopoverLookupExpanded,
      measuredHeight: popoverMeasuredHeight,
      lockedPlacement: locked,
    });
    if (isPopoverLookupExpanded && popoverSelectionKey) {
      lockedPlacementRef.current = { key: popoverSelectionKey, placement: pos.placement };
    }
    return pos;
  }, [
    isPopoverLookupExpanded,
    popoverMeasuredHeight,
    popoverSelectionKey,
    stripRect,
    viewportSize.height,
    viewportSize.width,
  ]);

  const floatingStripStyle = useMemo(() => {
    if (!floatingLookupPos) {
      return undefined;
    }
    return {
      position: "fixed" as const,
      top: `${floatingLookupPos.top}px`,
      left: `${floatingLookupPos.left}px`,
      zIndex: 40,
    };
  }, [floatingLookupPos]);

  // Single shared base lookup state reused by both popover & sidebar (RD-11).
  const baseLookupState = useMemo(() => {
    if (ai === undefined) {
      return undefined;
    }
    return {
      activeTask: activeLookupTask,
      translateLanguage: translateTarget,
      result: ai.result,
      streamingText: ai.streamingText,
      error: ai.error,
      loading: ai.loading,
      pendingConsent: ai.pendingConsent,
      acceptedConsentVersion: ai.acceptedConsentVersion,
      autoLookup: prefs.autoLookup,
      onChangeAutoLookup: prefs.setAutoLookup,
      onChangeTranslateLanguage: handleChangeTranslateLanguage,
      onConfirmConsent: () => void ai.confirmConsentAndSend(),
      onRevokeConsent: () => ai.revokeConsent(),
    };
  }, [
    activeLookupTask,
    ai,
    handleChangeTranslateLanguage,
    prefs.autoLookup,
    prefs.setAutoLookup,
    translateTarget,
  ]);

  const popoverLookupProps = useMemo<SelectionPopoverLookupProps | undefined>(() => {
    if (ai === undefined || baseLookupState === undefined) {
      return undefined;
    }
    return {
      ...baseLookupState,
      expanded: isPopoverLookupExpanded,
      onSelectTask: (task: AiTask) => {
        const text = stripText ?? lookupSelection?.text;
        if (text) {
          dispatchAiRequest(
            task,
            text,
            stripPrefix ?? lookupSelection?.prefix,
            stripSuffix ?? lookupSelection?.suffix,
            { allowRememberedConsent: true },
          );
        } else {
          setActiveLookupTask(task);
        }
      },
      onCancelConsent: () => {
        ai.cancelConsent();
        setPopoverLookupOpen(false);
      },
      onRetry: () => {
        const text = stripText ?? lookupSelection?.text;
        if (text) {
          dispatchAiRequest(
            activeLookupTask,
            text,
            stripPrefix ?? lookupSelection?.prefix,
            stripSuffix ?? lookupSelection?.suffix,
            { allowRememberedConsent: true },
          );
        } else {
          void ai.confirmConsentAndSend();
        }
      },
      onCancelLoading: () => {
        ai.cancelActiveRequest();
        setPopoverLookupOpen(false);
      },
      onExpandToPanel: handleExpandLookupToSidebar,
      isSpeaking:
        tts.channel === "snippet" &&
        tts.status === "speaking" &&
        Boolean(stripText && tts.speakingSnippetText === stripText.trim()),
      onSpeak: tts.supported && stripText ? () => tts.toggleSnippet(stripText) : undefined,
      onSaveWordWithDef: vocabularyEnabled
        ? (aiDef?: string) => {
            const term = stripText ?? lookupSelection?.text;
            if (term) {
              handleSaveWordFromLookup(term, aiDef);
            }
          }
        : undefined,
    };
  }, [
    activeLookupTask,
    ai,
    baseLookupState,
    dispatchAiRequest,
    handleExpandLookupToSidebar,
    handleSaveWordFromLookup,
    isPopoverLookupExpanded,
    lookupSelection,
    stripPrefix,
    stripSuffix,
    stripText,
    tts,
    vocabularyEnabled,
  ]);

  const lookupSidebarState = useMemo<ReaderLookupState | undefined>(() => {
    if (ai === undefined || baseLookupState === undefined) {
      return undefined;
    }
    const targetText = lookupSelection?.text ?? activeSelectionText;
    return {
      ...baseLookupState,
      selectedText: targetText,
      onSelectTask: (task: AiTask) => {
        if (targetText) {
          dispatchAiRequest(
            task,
            targetText,
            lookupSelection?.prefix ?? activeSelectionPrefix,
            lookupSelection?.suffix ?? activeSelectionSuffix,
            { allowRememberedConsent: true },
          );
        } else {
          setActiveLookupTask(task);
        }
      },
      onCancelConsent: () => ai.cancelConsent(),
      onRetry: () => {
        if (targetText) {
          dispatchAiRequest(
            activeLookupTask,
            targetText,
            lookupSelection?.prefix ?? activeSelectionPrefix,
            lookupSelection?.suffix ?? activeSelectionSuffix,
            { allowRememberedConsent: true },
          );
        } else {
          void ai.confirmConsentAndSend();
        }
      },
      onCancelLoading: () => ai.cancelActiveRequest(),
      onSaveWord: vocabularyEnabled ? handleSaveWordFromLookup : undefined,
      isSpeaking:
        tts.channel === "snippet" &&
        tts.status === "speaking" &&
        Boolean(targetText && tts.speakingSnippetText === targetText.trim()),
      onSpeak: tts.supported ? (text: string) => tts.toggleSnippet(text) : undefined,
    };
  }, [
    activeLookupTask,
    activeSelectionPrefix,
    activeSelectionSuffix,
    activeSelectionText,
    ai,
    baseLookupState,
    dispatchAiRequest,
    handleSaveWordFromLookup,
    lookupSelection,
    tts,
    vocabularyEnabled,
  ]);

  const selectionMenuActionsRef = useRef({
    handleHighlight,
    handleStartNote,
    handleStartSaveWord,
  });
  selectionMenuActionsRef.current = {
    handleHighlight,
    handleStartNote,
    handleStartSaveWord,
  };

  const buildReaderCanvasMenuItems = useCallback(
    (selectedText: string | null): ContextMenuItemDef[] => {
      const trimmed = selectedText?.trim() ?? "";
      const items: ContextMenuItemDef[] = [];

      if (trimmed !== "") {
        if (annotationsEnabled && (controller.selection !== null || isEditingHighlight)) {
          items.push({
            kind: "submenu",
            id: "reader-highlight-submenu",
            label: "Highlight",
            icon: <Highlighter className="size-4" strokeWidth={1.9} />,
            items: HIGHLIGHT_MENU_COLORS.map((color) => ({
              kind: "action" as const,
              id: `reader-highlight-${color}`,
              label: color.charAt(0).toUpperCase() + color.slice(1),
              icon: (
                <span
                  aria-hidden="true"
                  className={`size-2.5 rounded-full ${HIGHLIGHT_COLOR_STYLES[color].dot}`}
                />
              ),
              checked: isEditingHighlight && activeHighlightColor === color,
              onSelect: () => selectionMenuActionsRef.current.handleHighlight(color),
            })),
          });
          items.push({
            kind: "action",
            id: "reader-add-note",
            label: "Add note",
            icon: <MessageSquarePlus className="size-4" strokeWidth={1.9} />,
            onSelect: () => selectionMenuActionsRef.current.handleStartNote(),
          });
        }
        if (
          vocabularyEnabled &&
          (controller.selection !== null || Boolean(activeHighlight?.selectedText))
        ) {
          items.push({
            kind: "action",
            id: "reader-save-word",
            label: "Save word",
            icon: <BookmarkPlus className="size-4" strokeWidth={1.9} />,
            onSelect: () => selectionMenuActionsRef.current.handleStartSaveWord(),
          });
        }
        if (hasAiIntegration) {
          items.push(
            {
              kind: "action",
              id: "reader-ai-define",
              label: "Define",
              icon: <BookOpen className="size-4" strokeWidth={1.9} />,
              onSelect: () =>
                dispatchAiRequest("define", trimmed, activeSelectionPrefix, activeSelectionSuffix, {
                  allowRememberedConsent: true,
                }),
            },
            {
              kind: "action",
              id: "reader-ai-explain",
              label: "Explain",
              icon: <Sparkles className="size-4" strokeWidth={1.9} />,
              onSelect: () =>
                dispatchAiRequest(
                  "explain",
                  trimmed,
                  activeSelectionPrefix,
                  activeSelectionSuffix,
                  { allowRememberedConsent: true },
                ),
            },
            {
              kind: "action",
              id: "reader-ai-translate",
              label: "Translate",
              icon: <Languages className="size-4" strokeWidth={1.9} />,
              onSelect: () =>
                dispatchAiRequest(
                  "translate",
                  trimmed,
                  activeSelectionPrefix,
                  activeSelectionSuffix,
                  { allowRememberedConsent: true },
                ),
            },
            {
              kind: "action",
              id: "reader-ai-summarize",
              label: "Summarize",
              icon: <Sparkles className="size-4" strokeWidth={1.9} />,
              onSelect: () =>
                dispatchAiRequest(
                  "summarize",
                  trimmed,
                  activeSelectionPrefix,
                  activeSelectionSuffix,
                  { allowRememberedConsent: true },
                ),
            },
          );
        }
        items.push({
          kind: "action",
          id: "copy-selection",
          label: "Copy",
          icon: <Copy className="size-4" strokeWidth={1.9} />,
          shortcut: "Ctrl+C",
          onSelect: () => {
            cancelPendingAutoLookup();
            void copyTextToClipboard(trimmed);
          },
        });
        items.push({ kind: "separator", id: "reader-selection-sep" });
      }

      if (annotationsEnabled) {
        items.push({
          kind: "action",
          id: "reader-bookmark-location",
          label: "Bookmark location",
          icon: <Bookmark className="size-4" strokeWidth={1.9} />,
          onSelect: handleBookmark,
        });
      }
      if (controller.metricsIndex) {
        items.push({
          kind: "action",
          id: "reader-jump-location",
          label: book.format === "pdf" ? "Go to page…" : "Go to location…",
          icon: <Compass className="size-4" strokeWidth={1.9} />,
          onSelect: () => setJumpDialogOpen(true),
        });
      }
      items.push({
        kind: "action",
        id: "reader-toggle-mode",
        label: prefs.readerMode ? "Exit Reader Mode" : "Reader Mode",
        icon: <Minimize2 className="size-4" strokeWidth={1.9} />,
        checked: prefs.readerMode,
        onSelect: prefs.toggleReaderMode,
      });
      if (fullscreen.isSupported) {
        items.push({
          kind: "action",
          id: "reader-toggle-fullscreen",
          label: fullscreen.isFullscreen ? "Exit Fullscreen" : "Fullscreen",
          icon: <Maximize2 className="size-4" strokeWidth={1.9} />,
          checked: fullscreen.isFullscreen,
          onSelect: () => {
            void fullscreen.toggleFullscreen();
          },
        });
      }
      if (hasToc) {
        items.push({
          kind: "action",
          id: "reader-toggle-toc",
          label: "Table of contents",
          icon: <List className="size-4" strokeWidth={1.9} />,
          checked: tocOpen,
          onSelect: handleToggleToc,
        });
      }
      if (annotationsEnabled) {
        items.push({
          kind: "action",
          id: "reader-toggle-annotations",
          label: "Annotations",
          icon: <Highlighter className="size-4" strokeWidth={1.9} />,
          checked: showAnnotations,
          onSelect: handleToggleAnnotations,
        });
      }
      items.push({
        kind: "action",
        id: "reader-shortcuts",
        label: "Shortcuts",
        icon: <Keyboard className="size-4" strokeWidth={1.9} />,
        onSelect: () => setShortcutsOpen(true),
      });

      return items;
    },
    [
      activeHighlight?.selectedText,
      activeHighlightColor,
      activeSelectionPrefix,
      activeSelectionSuffix,
      annotationsEnabled,
      book.format,
      cancelPendingAutoLookup,
      controller.metricsIndex,
      controller.selection,
      dispatchAiRequest,
      fullscreen,
      handleBookmark,
      handleToggleAnnotations,
      handleToggleToc,
      hasAiIntegration,
      hasToc,
      isEditingHighlight,
      prefs.readerMode,
      prefs.toggleReaderMode,
      showAnnotations,
      tocOpen,
      vocabularyEnabled,
    ],
  );

  const buildReaderCanvasMenuItemsRef = useRef(buildReaderCanvasMenuItems);
  buildReaderCanvasMenuItemsRef.current = buildReaderCanvasMenuItems;
  const activeSelectionTextRef = useRef<string | null>(stripText);
  activeSelectionTextRef.current = stripText;

  const handleSurfaceContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (shouldAllowNativeContextMenu(event.target)) {
        return;
      }
      const hostSelection =
        typeof window !== "undefined" ? (window.getSelection?.()?.toString().trim() ?? "") : "";
      const selectedText = hostSelection || activeSelectionTextRef.current;
      const items = buildReaderCanvasMenuItems(selectedText);
      openContextMenu(event, { items, label: "Reader" });
    },
    [buildReaderCanvasMenuItems, openContextMenu],
  );

  useReaderIframeContextMenu({
    surfaceRef,
    buildMenuItemsRef: buildReaderCanvasMenuItemsRef,
    activeSelectionTextRef,
    openContextMenuAt,
  });

  const handleShareQuoteWithBook = useMemo(() => {
    if (!onShareQuote) {
      return undefined;
    }
    return (payload: QuoteCardPayload) => {
      onShareQuote({
        text: payload.text,
        bookTitle: payload.bookTitle ?? book.title,
        author: payload.author ?? book.authors[0],
      });
    };
  }, [book.authors, book.title, onShareQuote]);

  // Spoiler-safe catch-up segments (RD-17): never assign controller.progress to unverified annotations.
  const catchUpSegments = useMemo<SearchableSegment[]>(() => {
    const segments: SearchableSegment[] = [];
    const totalToc = controller.toc.length;
    for (let i = 0; i < totalToc; i += 1) {
      const item = controller.toc[i];
      if (!item) continue;
      const estimatedProgress = totalToc > 1 ? i / (totalToc - 1) : 0;
      let serializedAnchor: string | undefined;
      try {
        serializedAnchor = JSON.stringify(toContractAnchor(item.anchor.payload));
      } catch {
        serializedAnchor = undefined;
      }
      segments.push({
        id: `toc-${item.id}`,
        label: item.label,
        text: item.label,
        progress: estimatedProgress,
        anchor: serializedAnchor,
      });
    }
    const totalPdfPages = controller.metricsIndex?.totalPages;
    for (const annotation of annotations.items) {
      if (annotation.deletedAt) continue;
      const parts = [annotation.selectedText, annotation.note].filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      );
      if (parts.length === 0) continue;
      const prog = resolveAnnotationProgress(annotation, totalPdfPages);
      if (prog === null) {
        continue;
      }
      let serializedAnchor: string | undefined;
      if (annotation.location.kind !== "normalized") {
        try {
          serializedAnchor = JSON.stringify(annotation.location);
        } catch {
          serializedAnchor = undefined;
        }
      }
      segments.push({
        id: `ann-${annotation.publicId}`,
        label: annotation.type === "note" ? "Note" : "Highlight",
        text: parts.join(" — "),
        progress: prog,
        anchor: serializedAnchor,
      });
    }
    return segments;
  }, [annotations.items, controller.metricsIndex?.totalPages, controller.toc]);

  const catchUpPanelNode = useMemo(
    () => (
      <CatchUpPanel
        bookId={book.publicId}
        currentProgress={controller.progress}
        segments={catchUpSegments}
        onJumpToMatch={(match) => {
          const parsed = parseStoredAnchor(match.anchor);
          if (parsed) {
            recordJumpAndGoTo(parsed, match.progress, "catch-up", match.label);
          } else if (controller.locator?.native.kind === "epub") {
            recordJumpAndGoTo(
              {
                format: "epub",
                version: 1,
                payload: { kind: "epub", progression: match.progress },
              },
              match.progress,
              "catch-up",
              match.label,
            );
          }
          if (!isDesktopViewport) {
            setSidebarOpen(false);
          }
        }}
      />
    ),
    [
      book.publicId,
      catchUpSegments,
      controller.locator?.native.kind,
      controller.progress,
      isDesktopViewport,
      parseStoredAnchor,
      recordJumpAndGoTo,
    ],
  );

  const handleReturnToPrevious = useCallback(() => {
    const result = resolveReturnToOrigin(book.publicId);
    setReturnState(result.state);
    if (!result.anchor) {
      return;
    }
    const parsed = parseStoredAnchor(result.anchor.locator);
    if (parsed) {
      void goToFn(parsed);
    } else if (controller.locator?.native.kind === "epub") {
      void goToFn({
        format: "epub",
        version: 1,
        payload: { kind: "epub", progression: result.anchor.progress },
      });
    }
  }, [book.publicId, controller.locator?.native.kind, goToFn, parseStoredAnchor]);

  // Queue offline "Stay here" updates into local progress store so they sync later (RD-43).
  const handleStayHere = useCallback(() => {
    const result = commitStayHere(book.publicId, returnState.active);
    setReturnState(result.state);
    if (!result.mutateCloud || !controller.locator) {
      return;
    }
    const nowIso = new Date().toISOString();
    const contractAnchor = toContractAnchor(controller.locator.native);
    const persistPendingLocal = () => {
      writeLocalProgress(
        book.publicId,
        {
          progress: controller.progress,
          anchor: contractAnchor,
          clientTimestamp: nowIso,
          lastReadAt: nowIso,
          pendingSync: true,
        },
        accountId,
      );
    };
    if (isBrowserOffline() || typeof api.upsertProgress !== "function") {
      persistPendingLocal();
      return;
    }
    void api
      .upsertProgress(book.publicId, {
        progress: controller.progress,
        anchor: contractAnchor,
        clientTimestamp: nowIso,
      })
      .catch(() => {
        persistPendingLocal();
      });
  }, [accountId, api, book.publicId, controller.locator, controller.progress, returnState.active]);

  const handleJumpToDot = useCallback(
    (dot: JumpDot) => {
      const parsed = parseStoredAnchor(dot.locator);
      if (parsed) {
        recordJumpAndGoTo(parsed, dot.progress, "dot", dot.label);
      } else if (controller.locator?.native.kind === "epub") {
        recordJumpAndGoTo(
          {
            format: "epub",
            version: 1,
            payload: { kind: "epub", progression: dot.progress },
          },
          dot.progress,
          "dot",
          dot.label,
        );
      }
    },
    [controller.locator?.native.kind, parseStoredAnchor, recordJumpAndGoTo],
  );

  const annotationsPanelNode = useMemo(
    () =>
      annotationsEnabled ? (
        <AnnotationPanel
          items={annotations.items}
          loading={annotations.loading}
          busy={annotations.busy}
          errorMessage={annotations.errorMessage}
          nextCursor={annotations.nextCursor}
          loadingMore={annotations.loadingMore}
          draft={
            noteDraft !== null
              ? {
                  selectedText: noteDraft.selectedText,
                  text: noteText,
                  onChangeText: setNoteText,
                  onSave: handleSaveNote,
                  onCancel: () => {
                    setNoteDraft(null);
                    setNoteText("");
                  },
                }
              : undefined
          }
          onRefresh={() => annotations.load()}
          onLoadMore={() => annotations.loadMore()}
          onJumpToAnchor={(annotation) => {
            if (annotation.location.kind !== "normalized") {
              void goToFn(fromContractAnchor(annotation.location));
              if (!isDesktopViewport) {
                setSidebarOpen(false);
              }
            }
          }}
          onUpdateNote={(annotationId, note, baseRevision) =>
            annotations.updateAnnotation(annotationId, { note, baseRevision })
          }
          onDelete={(annotationId) => annotations.deleteAnnotation(annotationId)}
          onShareQuote={handleShareQuoteWithBook}
        />
      ) : null,
    [
      annotations,
      annotationsEnabled,
      goToFn,
      handleSaveNote,
      handleShareQuoteWithBook,
      isDesktopViewport,
      noteDraft,
      noteText,
    ],
  );

  const reviewPanelNode = useMemo(
    () =>
      onSaveReview !== undefined ? (
        <div className="flex flex-col gap-3">
          {onLoadReview !== undefined && (
            <div>
              <Button variant="ghost" size="sm" onClick={() => onLoadReview(book.publicId)}>
                Load review
              </Button>
            </div>
          )}
          <BookReviewCard
            bookId={book.publicId}
            initialReview={review}
            saving={reviewSaving}
            error={reviewError}
            onSave={onSaveReview}
          />
        </div>
      ) : null,
    [book.publicId, onLoadReview, onSaveReview, review, reviewError, reviewSaving],
  );

  const screenAwakeNotice =
    screenAwake.prefs.enabled &&
    (screenAwake.snapshot.pauseReason === "low-battery" ||
      screenAwake.snapshot.pauseReason === "system-override")
      ? screenAwake.snapshot.pauseReason
      : null;

  const displayPopover = useMemo(
    () => (
      <ReaderDisplayPopover
        open={displayPopoverOpen}
        onOpenChange={(open) => {
          setDisplayPopoverOpen(open);
          if (!open) {
            setDisplayPopoverDefaultTab("theme");
          }
        }}
        defaultTab={displayPopoverDefaultTab}
        capabilities={controller.capabilities}
        presentation={controller.presentation}
        zoom={controller.zoom}
        theme={prefs.theme}
        prefersDark={prefs.prefersDark}
        pinPrefs={prefs.pinPrefs}
        edgeTapThreshold={prefs.edgeTapThreshold}
        onChangeEdgeTapThreshold={prefs.setEdgeTapThreshold}
        autoLookup={hasAiIntegration ? prefs.autoLookup : undefined}
        onChangeAutoLookup={hasAiIntegration ? prefs.setAutoLookup : undefined}
        screenAwake={{
          supported: screenAwake.snapshot.supported,
          enabled: screenAwake.prefs.enabled,
          status: screenAwake.snapshot.status,
          pauseReason: screenAwake.snapshot.pauseReason,
          batteryLevel: screenAwake.snapshot.batteryLevel,
          autoReleaseOnIdle: screenAwake.prefs.autoReleaseOnIdle,
          idleTimeoutMinutes: screenAwake.prefs.idleTimeoutMinutes,
          onChangeEnabled: (enabled) => {
            if (enabled) {
              setScreenAwakeIdle(false);
              idleWatchdogRef.current?.reset();
            }
            screenAwake.setEnabled(enabled);
          },
          onChangeAutoReleaseOnIdle: (enabled) => {
            if (!enabled) {
              setScreenAwakeIdle(false);
              idleWatchdogRef.current?.reset();
            }
            screenAwake.setAutoReleaseOnIdle(enabled);
          },
          onChangeIdleTimeoutMinutes: screenAwake.setIdleTimeoutMinutes,
          onRetry: () => {
            setScreenAwakeIdle(false);
            idleWatchdogRef.current?.reset();
            void screenAwake.retry();
          },
        }}
        progressMetric={prefs.progressMetric}
        availableProgressMetrics={availableProgressMetrics}
        onChangeProgressMetric={handleSelectProgressMetric}
        readingSpeed={
          controller.metricsIndex?.hasWordCounts || controller.positionMetrics?.hasWordCounts
            ? controller.readingSpeed
            : undefined
        }
        onResetReadingSpeed={controller.resetReadingSpeed}
        onChangePresentation={(settings) => {
          if (settings.columnCount === 1 || settings.columnCount === 2) {
            prefs.setColumnCount(settings.columnCount);
            lastSyncedColumnCountRef.current = settings.columnCount;
          }
          void applyPresentationFn(settings);
        }}
        onChangeZoom={(zoom) => void setZoomFn(zoom)}
        onChangeTheme={handleThemeChange}
        onChangePinPref={prefs.setPinPref}
      />
    ),
    [
      applyPresentationFn,
      availableProgressMetrics,
      controller.capabilities,
      controller.metricsIndex?.hasWordCounts,
      controller.positionMetrics?.hasWordCounts,
      controller.presentation,
      controller.readingSpeed,
      controller.resetReadingSpeed,
      controller.zoom,
      displayPopoverDefaultTab,
      displayPopoverOpen,
      handleSelectProgressMetric,
      handleThemeChange,
      hasAiIntegration,
      idleWatchdogRef,
      prefs,
      screenAwake,
      setZoomFn,
    ],
  );

  const fontPopover = useMemo(
    () => (
      <FontPickerPopover
        mode={isDesktopViewport ? "popover" : "sheet"}
        open={fontPopoverOpen}
        onOpenChange={setFontPopoverOpen}
        fontsState={fonts}
        currentFontFamily={controller.presentation.fontFamily ?? fonts.selectedFont.family}
        onApplyFont={handleApplyFont}
        themeVars={themeVars}
        triggerClassName="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] focus-visible:outline-[var(--reader-accent)]"
      />
    ),
    [
      controller.presentation.fontFamily,
      fontPopoverOpen,
      fonts,
      handleApplyFont,
      isDesktopViewport,
      themeVars,
    ],
  );

  const moreMenuActions = useMemo(
    () =>
      buildReaderMoreActionDescriptors({
        format: book.format,
        hasMetricsIndex: Boolean(controller.metricsIndex),
        hasReview: onSaveReview !== undefined,
        onOpenJumpDialog: () => setJumpDialogOpen(true),
        onOpenReview: handleOpenReview,
        onOpenShortcuts: () => setShortcutsOpen(true),
        icons: {
          jump: <Compass className="size-4" strokeWidth={1.75} aria-hidden="true" />,
          review: <Star className="size-4" strokeWidth={1.75} aria-hidden="true" />,
          shortcuts: <Keyboard className="size-4" strokeWidth={1.75} aria-hidden="true" />,
        },
      }),
    [book.format, controller.metricsIndex, handleOpenReview, onSaveReview],
  );

  const mobileMenuExtras = useMemo(
    () => (
      <>
        <DropdownMenuItem
          onSelect={() => setFontPopoverOpen(true)}
          className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
        >
          <Type className="size-4" strokeWidth={1.75} aria-hidden="true" />
          <span>Fonts</span>
        </DropdownMenuItem>
        {moreMenuActions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            onSelect={action.onSelect}
            className={
              action.hideOnCoarseNoHover
                ? "gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)] [@media(hover:none)_and_(pointer:coarse)]:hidden"
                : "gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
            }
          >
            {action.icon}
            <span>{action.label}</span>
          </DropdownMenuItem>
        ))}
      </>
    ),
    [moreMenuActions],
  );

  const moreMenu = useMemo(
    () => (
      <DropdownMenu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="More reader options"
            className="size-8 rounded-[10px] text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)]"
          >
            <MoreHorizontal className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          style={themeVars}
          className="min-w-44 border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
        >
          {moreMenuActions.map((action) => (
            <DropdownMenuItem
              key={action.id}
              onSelect={action.onSelect}
              className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
            >
              {action.icon}
              <span>{action.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ),
    [moreMenuActions, moreMenuOpen, themeVars],
  );

  const portalContainer = resolveFullscreenPortalContainer(
    fullscreen.fullscreenElement,
    readerRootRef.current,
    typeof document !== "undefined" ? document.documentElement : null,
  );

  const combinedErrorMessage = controller.errorMessage ?? shellErrorMessage;

  return (
    <section
      ref={readerRootRef}
      aria-label={`Reader: ${book.title}`}
      data-reader-theme={prefs.theme}
      data-reader-mode={prefs.readerMode ? "true" : "false"}
      style={themeVars}
      className={
        prefs.readerMode
          ? "relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[var(--reader-canvas)] text-[var(--reader-ink)] transition-colors duration-200"
          : "lector-reader-shell relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[var(--reader-canvas)] text-[var(--reader-ink)] transition-colors duration-200 md:rounded-[18px] md:border md:border-[var(--reader-border)]"
      }
    >
      <TooltipProvider delayDuration={300}>
        <PortalContainerProvider container={portalContainer}>
          <a
            href="#lector-book-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[10px] focus:bg-[var(--reader-surface)] focus:px-3 focus:py-2 focus:font-sans focus:text-[0.8125rem] focus:font-medium focus:text-[var(--reader-ink)] focus:outline-2 focus:outline-[var(--reader-accent)]"
          >
            Skip to content
          </a>

          <AnimatePresence initial={false}>
            {showTopBar ? (
              <motion.div
                key="reader-top-bar"
                data-slot="reader-top-bar-wrapper"
                initial={isTopBarOverlay ? { y: "-100%", opacity: 0 } : false}
                animate={{ y: 0, opacity: 1 }}
                {...(isTopBarOverlay ? { exit: { y: "-100%", opacity: 0 } } : {})}
                transition={{ duration: 0.22, ease: NEO_SWISS_EASE }}
                className={
                  isTopBarOverlay
                    ? "fixed inset-x-0 top-0 z-30 shrink-0"
                    : "sticky top-0 z-20 shrink-0"
                }
              >
                <ReaderTopBar
                  title={book.title}
                  coverUrl={coverUrl}
                  onBack={handleBack}
                  showToc={hasToc}
                  tocOpen={tocOpen}
                  onToggleToc={handleToggleToc}
                  displayPopover={displayPopover}
                  fontPopover={fontPopover}
                  lookupOpen={sidebarOpen && sidebarTab === "lookup"}
                  onToggleLookup={
                    ai !== undefined
                      ? () => {
                          setSidebarOpen((prevOpen) => {
                            const opening = !(prevOpen && sidebarTab === "lookup");
                            if (opening) {
                              setSidebarTab("lookup");
                            }
                            return opening;
                          });
                        }
                      : undefined
                  }
                  annotationsOpen={showAnnotations}
                  onToggleAnnotations={annotationsEnabled ? handleToggleAnnotations : undefined}
                  ttsActive={
                    tts.channel === "book" && (tts.status === "speaking" || tts.status === "paused")
                  }
                  onToggleReadAloud={
                    tts.supported && !controller.missingFile ? tts.toggleBookReadAloud : undefined
                  }
                  bookmarked={bookmarked}
                  onBookmark={annotationsEnabled ? handleBookmark : undefined}
                  readerMode={prefs.readerMode}
                  onToggleReaderMode={prefs.toggleReaderMode}
                  compactMode={isTopBarOverlay}
                  onExitReaderMode={() => prefs.setReaderMode(false)}
                  isFullscreen={fullscreen.isFullscreen}
                  fullscreenSupported={fullscreen.isSupported}
                  onToggleFullscreen={() => void fullscreen.toggleFullscreen()}
                  moreMenu={moreMenu}
                  mobileMenuExtras={mobileMenuExtras}
                  themeVars={themeVars}
                />
              </motion.div>
            ) : null}
          </AnimatePresence>

          {combinedErrorMessage !== null && (
            <div
              role="alert"
              className="mx-2.5 mt-2 rounded-[12px] border border-[var(--destructive)]/30 bg-[var(--destructive-soft)] px-3 py-2 font-sans text-[0.8125rem] text-[var(--destructive)] sm:mx-4 sm:mt-3 sm:px-4 sm:py-2.5"
            >
              {combinedErrorMessage}
            </div>
          )}

          {annotationsEnabled && !showAnnotations && annotations.errorMessage !== null && (
            <div
              role="alert"
              className="mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-[12px] border border-[var(--destructive)]/30 bg-[var(--destructive-soft)] px-3 py-2 font-sans text-[0.8125rem] text-[var(--destructive)] sm:mx-4 sm:mt-3 sm:gap-3 sm:px-4 sm:py-2.5"
            >
              <span>{annotations.errorMessage}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => annotations.clearError()}
                className="h-7 shrink-0 px-2 text-[0.75rem] text-[var(--destructive)] hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)]"
              >
                Dismiss
              </Button>
            </div>
          )}

          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <div
              ref={viewportRef}
              data-testid="reader-viewport"
              className="relative box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden py-[clamp(8px,1.5vh,14px)] pl-[max(clamp(8px,2.5vw,16px),env(safe-area-inset-left))] pr-[max(clamp(8px,2.5vw,16px),env(safe-area-inset-right))] md:px-0 md:py-[clamp(20px,3vh,32px)]"
            >
              {(controllerStatus === "waiting_for_drive" ||
                controllerStatus === "downloading" ||
                controller.missingFile) && (
                <ReaderMissingFilePanel
                  book={book}
                  status={controllerStatus}
                  downloadProgress={controller.downloadProgress}
                  driveConnected={driveConnected}
                  driveError={driveError}
                  onRetryDrive={onRetryDrive}
                  onConnectDrive={onConnectDrive}
                  onRetryDownload={() => void openControllerFn()}
                  onCancelDownload={cancelDownloadFn}
                  onReselectFile={handleReselect}
                />
              )}

              {(controllerStatus === "idle" ||
                controllerStatus === "loading" ||
                (controllerStatus === "ready" &&
                  hasFontFaceHook(controller) &&
                  fontReadyBookId !== book.publicId)) && (
                <div
                  role="status"
                  className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                >
                  <SplashLoadingBar
                    label="Loading book…"
                    color="var(--reader-accent)"
                    trackColor="var(--reader-border)"
                    labelColor="var(--reader-muted)"
                  />
                </div>
              )}

              {showEdgeNav && (
                <>
                  <button
                    type="button"
                    aria-label="Previous page"
                    onClick={() => void stepPageFn(-1)}
                    className="group absolute inset-y-0 left-0 z-10 hidden w-12 cursor-pointer items-center justify-center border-0 bg-transparent text-[var(--reader-muted)] opacity-0 transition-opacity hover:bg-[var(--reader-surface)]/30 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--reader-accent)] sm:flex"
                  >
                    <ChevronLeft className="size-5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next page"
                    onClick={() => void stepPageFn(1)}
                    className="group absolute inset-y-0 right-0 z-10 hidden w-12 cursor-pointer items-center justify-center border-0 bg-transparent text-[var(--reader-muted)] opacity-0 transition-opacity hover:bg-[var(--reader-surface)]/30 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--reader-accent)] sm:flex"
                  >
                    <ChevronRight className="size-5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </>
              )}

              {/* Keep embedded EPUB/PDF surface isolated from Tailwind resets */}
              {/* biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu handler for reader surface */}
              <div
                ref={handleSurfaceRef}
                id="lector-book-content"
                data-testid="reader-surface"
                data-selectable="true"
                hidden={controller.missingFile}
                onContextMenu={handleSurfaceContextMenu}
                className="select-text touch-pan-y"
                style={{
                  flex: 1,
                  minHeight: 0,
                  height: "100%",
                  width: "100%",
                  boxSizing: "border-box",
                  overflow: controller.presentation.layout === "scroll" ? "auto" : "hidden",
                  overflowWrap: "break-word",
                  backgroundColor: "var(--reader-canvas)",
                  color: "var(--reader-ink)",
                }}
              />

              <AnimatePresence>
                {showSelectionPopover && (
                  <div
                    key="lector-selection-popover"
                    ref={selectionStripRef}
                    style={floatingStripStyle}
                    className={
                      floatingStripStyle
                        ? "pointer-events-auto"
                        : "pointer-events-none fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom)+8px)] z-40 flex justify-center px-3"
                    }
                  >
                    <motion.div
                      initial={{
                        opacity: 0,
                        y: (floatingLookupPos?.placement ?? "above") === "above" ? 6 : -6,
                        scale: 0.96,
                      }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{
                        opacity: 0,
                        scale: 0.97,
                        transition: { duration: 0.12, ease: NEO_SWISS_EASE },
                      }}
                      transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.8 }}
                      style={{
                        transformOrigin:
                          (floatingLookupPos?.placement ?? "above") === "above"
                            ? "50% 100%"
                            : "50% 0%",
                      }}
                      className="pointer-events-auto"
                    >
                      <SelectionPopover
                        selectedText={stripText ?? undefined}
                        activeColor={isEditingHighlight ? activeHighlightColor : undefined}
                        defaultAiTask={inferredSelectionTask}
                        placement={floatingLookupPos?.placement ?? "above"}
                        arrowLeft={floatingLookupPos?.arrowLeft}
                        maxBodyHeight={floatingLookupPos?.maxBodyHeight}
                        disabled={annotations.busy || vocabulary.busy}
                        aiBusy={effectiveAiBusy}
                        showAnnotations={
                          annotationsEnabled &&
                          (controller.selection !== null || isEditingHighlight)
                        }
                        showVocabulary={
                          vocabularyEnabled &&
                          (controller.selection !== null || Boolean(activeHighlight?.selectedText))
                        }
                        themeVars={themeVars}
                        lookup={popoverLookupProps}
                        isSpeaking={
                          tts.channel === "snippet" &&
                          tts.status === "speaking" &&
                          Boolean(stripText && tts.speakingSnippetText === stripText.trim())
                        }
                        onHighlight={handleHighlight}
                        onDelete={isEditingHighlight ? handleDeleteActiveHighlight : undefined}
                        onAddNote={handleStartNote}
                        onSaveWord={handleStartSaveWord}
                        onShareQuote={handleShareQuoteWithBook}
                        onSpeak={
                          tts.supported && stripText
                            ? () => tts.toggleSnippet(stripText)
                            : undefined
                        }
                        onDefine={showAiActions ? () => handleAiAction("define") : undefined}
                        onExplain={showAiActions ? () => handleAiAction("explain") : undefined}
                        onTranslate={showAiActions ? () => handleAiAction("translate") : undefined}
                        onSummarize={showAiActions ? () => handleAiAction("summarize") : undefined}
                        onExpandToPanel={ai !== undefined ? handleExpandLookupToSidebar : undefined}
                        onCopy={() => {
                          cancelPendingAutoLookup();
                          if (stripText) {
                            void copyTextToClipboard(stripText).then((ok) => {
                              if (!ok) {
                                showVocabNotice("error", "Couldn’t copy selected text.");
                              }
                            });
                          }
                        }}
                      />
                    </motion.div>
                  </div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {tts.channel === "book" && (
                  <div
                    key="lector-tts-mini-player"
                    className="pointer-events-none fixed inset-x-0 bottom-[calc(3.25rem+env(safe-area-inset-bottom))] z-30 flex justify-center px-3"
                  >
                    <TtsMiniPlayer
                      status={tts.status}
                      error={tts.error}
                      providers={tts.providers}
                      activeProvider={tts.activeProvider}
                      voices={tts.voices}
                      activeVoice={tts.activeVoice}
                      prefs={tts.prefs}
                      sleepTimerMode={tts.sleepTimerMode}
                      sleepRemainingSeconds={tts.sleepRemainingSeconds}
                      currentSentenceIndex={tts.currentSentenceIndex}
                      totalSentences={tts.totalSentences}
                      themeVars={themeVars}
                      onPlayPause={tts.toggleBookReadAloud}
                      onPrevSentence={tts.prevSentence}
                      onNextSentence={tts.nextSentence}
                      onStop={tts.stopAll}
                      onRetry={tts.startBookReadAloud}
                      onChangeRate={tts.setRate}
                      onChangeVoiceId={tts.setVoiceId}
                      onChangeProviderId={tts.setProviderId}
                      onChangeHighlightMode={tts.setHighlightMode}
                      onChangeAutoAdvance={tts.setAutoAdvancePages}
                      onChangeKeepScreenAwake={tts.setKeepScreenAwake}
                      onChangeSleepTimer={tts.setSleepTimer}
                    />
                  </div>
                )}
              </AnimatePresence>

              {vocabNotice !== null && (
                <div className="pointer-events-none fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 flex justify-center px-2.5 sm:px-4">
                  <div
                    role="status"
                    aria-live="polite"
                    className={
                      vocabNotice.kind === "saved"
                        ? "rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface)] px-4 py-1.5 font-sans text-[0.8125rem] font-medium text-[var(--reader-ink)] shadow-sm"
                        : "rounded-full border border-[var(--destructive)]/40 bg-[var(--destructive-soft)] px-4 py-1.5 font-sans text-[0.8125rem] font-medium text-[var(--destructive)] shadow-sm"
                    }
                  >
                    {vocabNotice.message}
                  </div>
                </div>
              )}
            </div>

            <ReaderSidebarHost
              open={sidebarOpen}
              isDesktopViewport={isDesktopViewport}
              activeTab={sidebarTab}
              onChangeTab={handleSidebarTabChange}
              onClose={handleCloseSidebar}
              onOpenChange={setSidebarOpen}
              showLookupTab={ai !== undefined}
              showAnnotationsTab={annotationsEnabled}
              showReviewTab={onSaveReview !== undefined}
              showCatchUpTab={true}
              lookup={lookupSidebarState}
              annotationsContent={annotationsPanelNode}
              reviewContent={reviewPanelNode}
              catchUpContent={catchUpPanelNode}
              themeVars={themeVars}
              sidebarRef={sidebarRef}
            />
          </div>

          <AnimatePresence initial={false}>
            {showBottomBar ? (
              <motion.div
                key="reader-bottom-bar"
                data-slot="reader-bottom-bar-wrapper"
                initial={isBottomBarOverlay ? { y: "100%", opacity: 0 } : false}
                animate={{ y: 0, opacity: 1 }}
                {...(isBottomBarOverlay ? { exit: { y: "100%", opacity: 0 } } : {})}
                transition={{ duration: 0.22, ease: NEO_SWISS_EASE }}
                className={
                  isBottomBarOverlay
                    ? "fixed inset-x-0 bottom-0 z-30 shrink-0 pb-[env(safe-area-inset-bottom)]"
                    : "sticky bottom-0 z-20 shrink-0 pb-[env(safe-area-inset-bottom)]"
                }
              >
                {controller.cloudSyncConflict && (
                  <CloudSyncConflictBanner
                    conflict={controller.cloudSyncConflict}
                    onMoveToSynced={() => {
                      const conflict = controller.cloudSyncConflict;
                      clearCloudSyncConflictFn?.();
                      if (!conflict) return;
                      const parsed = parseStoredAnchor(conflict.cloud.locator);
                      if (parsed) {
                        void goToFn(parsed);
                      } else if (controller.locator?.native.kind === "epub") {
                        void goToFn({
                          format: "epub",
                          version: 1,
                          payload: { kind: "epub", progression: conflict.cloud.progress },
                        });
                      }
                    }}
                    onStayHere={() => {
                      const conflict = controller.cloudSyncConflict;
                      clearCloudSyncConflictFn?.();
                      if (!conflict) return;
                      setReturnState(declineCloudSync(book.publicId, conflict.cloud));
                    }}
                  />
                )}
                <ReaderBottomBar
                  progress={controller.progress}
                  chapterLabel={currentChapterLabel}
                  displayLabel={formattedProgressMetric.label}
                  displayTitle={
                    availableProgressMetrics.length > 1
                      ? formattedProgressMetric.detail
                        ? `${formattedProgressMetric.detail} · Click to switch progress display`
                        : "Click to switch progress display"
                      : formattedProgressMetric.detail
                  }
                  onCycleMetric={
                    availableProgressMetrics.length > 1 ? handleCycleProgressMetric : undefined
                  }
                  pausedForIdle={timerPausedForIdle}
                  screenAwakeNotice={screenAwakeNotice}
                  onOpenScreenSettings={() => {
                    setDisplayPopoverDefaultTab("controls");
                    setDisplayPopoverOpen(true);
                  }}
                  showPagination={controller.controls.showPagination && !controller.missingFile}
                  onPrevPage={() => void stepPageFn(-1)}
                  onNextPage={() => void stepPageFn(1)}
                  canPrev={controller.progress > 0}
                  canNext={controller.progress < 1}
                  onSeekProgress={handleSeekProgress}
                  onOpenShortcuts={() => setShortcutsOpen(true)}
                  returnAnchor={returnState.active}
                  recentJumpDots={returnState.recentDots}
                  onReturnToPrevious={handleReturnToPrevious}
                  onStayHere={handleStayHere}
                  onJumpToDot={handleJumpToDot}
                  onExitReaderMode={prefs.readerMode ? () => prefs.setReaderMode(false) : undefined}
                />
              </motion.div>
            ) : (
              !controller.missingFile && (
                <span
                  data-slot="reader-mode-progress"
                  aria-live="polite"
                  title={formattedProgressMetric.detail}
                  className="pointer-events-none fixed right-4 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-20 select-none font-sans text-[0.6875rem] leading-none tracking-[0.01em] text-[var(--reader-muted)] tabular-nums"
                >
                  {formattedProgressMetric.label}
                </span>
              )
            )}
          </AnimatePresence>

          <ReaderTocSheet
            open={tocOpen && hasToc}
            onOpenChange={setTocOpen}
            toc={controller.toc}
            currentProgress={controller.progress}
            themeVars={themeVars}
            onSelectItem={(anchor, est, label) => recordJumpAndGoTo(anchor, est, "toc", label)}
          />

          <ReaderShortcutsDialog
            open={shortcutsOpen}
            onOpenChange={setShortcutsOpen}
            themeVars={themeVars}
          />
          <ScreenAwakePromptDialog
            open={
              screenAwake.snapshot.supported &&
              !screenAwake.prefs.hasAsked &&
              controllerStatus === "ready" &&
              !controller.missingFile
            }
            onRespond={screenAwake.respondToPrompt}
            themeVars={themeVars}
          />
          <JumpToLocationDialog
            open={jumpDialogOpen}
            onOpenChange={setJumpDialogOpen}
            format={book.format}
            metricsIndex={controller.metricsIndex}
            currentLocation={controller.positionMetrics?.location}
            currentPage={controller.positionMetrics?.page}
            onJump={(anchor) => {
              const est =
                anchor.payload.kind === "epub" && typeof anchor.payload.progression === "number"
                  ? anchor.payload.progression
                  : controller.progress;
              recordJumpAndGoTo(anchor, est, "jump-dialog");
            }}
            themeVars={themeVars}
          />
          {controller.activeReference && (
            <FootnotePopover
              reference={controller.activeReference}
              onGoTo={(anchor) => {
                const est =
                  anchor.payload.kind === "epub" && typeof anchor.payload.progression === "number"
                    ? anchor.payload.progression
                    : controller.progress;
                recordJumpAndGoTo(anchor, est, "footnote", controller.activeReference?.label);
                clearActiveReferenceFn?.();
              }}
              onClose={() => clearActiveReferenceFn?.()}
              themeVars={themeVars}
            />
          )}
        </PortalContainerProvider>
      </TooltipProvider>
    </section>
  );
}
