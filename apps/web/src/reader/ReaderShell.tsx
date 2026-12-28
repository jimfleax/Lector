import type {
  AnnotationRecord,
  BookRecord,
  BookReview,
  CreateVocabularyRequest,
  UpsertBookReviewRequest,
} from "@lector/contracts";
import {
  ChevronLeft,
  ChevronRight,
  Keyboard,
  Minimize2,
  MoreHorizontal,
  Sparkles,
  Star,
} from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ActivityTracker } from "../activity/ActivityTracker.js";
import type { ActivityApiClient } from "../activity/api.js";
import type { AiDraftRequest } from "../ai/useAi.js";
import { AnnotationPanel } from "../annotations/AnnotationPanel.js";
import {
  type SelectableHighlightColor,
  SelectionPopover,
} from "../annotations/SelectionPopover.js";
import type { AnnotationsApiClient } from "../annotations/api.js";
import { type UseAnnotationsResult, useAnnotations } from "../annotations/useAnnotations.js";
import { Button } from "../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { SplashLoadingBar } from "../SplashScreen.js";
import { Input } from "../components/ui/input.js";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../components/ui/sheet.js";
import { Textarea } from "../components/ui/textarea.js";
import type { DriveDownloadProgress } from "../drive/drive-downloader.js";
import type { LibraryApiClient } from "../library/api.js";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { hasGoogleDriveSource } from "../library/useBookTransfers.js";
import { BookReviewCard } from "../reviews/BookReviewCard.js";
import { SaveVocabForm } from "../vocabulary/SaveVocabForm.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";
import { type UseVocabularyResult, useVocabulary } from "../vocabulary/useVocabulary.js";
import { FontPickerPopover } from "./FontPickerPopover.js";
import { ReaderBottomBar } from "./ReaderBottomBar.js";
import { ReaderDisplayPopover } from "./ReaderDisplayPopover.js";
import { ReaderShortcutsDialog } from "./ReaderShortcutsDialog.js";
import { ReaderTopBar } from "./ReaderTopBar.js";
import {
  BUNDLED_DEFAULT_FONT,
  buildFontBinaryKey,
  getCachedFontBlob,
} from "./font-catalog-service.js";
import { type ReaderThemeId, getReaderThemeCssVars } from "./reader-themes.js";
import { useFullscreen } from "./useFullscreen.js";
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

const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 40;

interface NoteDraft {
  readonly location: AnnotationRecord["location"];
  readonly selectedText?: string;
}

interface VocabDraft {
  readonly term: string;
  readonly context: string;
}

interface FontCapableController {
  readonly registerFontFace?: (
    family: string,
    data: Blob | ArrayBuffer,
    descriptors?: FontFaceDescriptors,
  ) => Promise<void>;
}

function clampFontSize(value: number): number {
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(value)));
}

function hasFontFaceHook(
  controller: UseReaderControllerResult,
): controller is UseReaderControllerResult & Required<FontCapableController> {
  return (
    "registerFontFace" in controller &&
    typeof (controller as FontCapableController).registerFontFace === "function"
  );
}

function findBundledFontFaceRules(
  family: string,
): ReadonlyArray<{ readonly url: string; readonly weight: string; readonly style: string }> {
  if (typeof document === "undefined") {
    return [];
  }
  const normalizedTarget = family.replace(/["']/g, "").trim().toLowerCase();
  const matches: Array<{ url: string; weight: string; style: string }> = [];
  for (let i = 0; i < document.styleSheets.length; i += 1) {
    const sheet = document.styleSheets[i];
    if (!sheet) continue;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (let j = 0; j < rules.length; j += 1) {
      const rule = rules[j];
      if (!rule || !(rule instanceof CSSFontFaceRule)) {
        continue;
      }
      const ruleFamily = rule.style.fontFamily.replace(/["']/g, "").trim().toLowerCase();
      if (ruleFamily !== normalizedTarget) {
        continue;
      }
      const src = rule.style.getPropertyValue("src");
      const urlMatch = /url\((?:["']?)([^"')]+)(?:["']?)\)/.exec(src);
      if (!urlMatch?.[1]) {
        continue;
      }
      const weight = rule.style.fontWeight || "400";
      const style = rule.style.fontStyle || "normal";
      matches.push({ url: urlMatch[1], weight, style });
    }
  }
  return matches;
}

export interface ReaderShellProps {
  readonly book: BookRecord;
  readonly accountId?: string | null;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress">;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly onBack: () => void;
  readonly pdfWorkerSrc?: string;
  readonly driveConnected?: boolean;
  readonly onDownloadFromDrive?: (
    book: BookRecord,
    signal: AbortSignal,
    onProgress: (progress: DriveDownloadProgress) => void,
  ) => Promise<File | null>;
  readonly onBookOpened?: (book: BookRecord) => void;
  readonly onFileAttached?: (book: BookRecord, file: File) => void;
  readonly onConnectDrive?: () => void;
  /** Optional externally-managed controller result for tests or custom shells. */
  readonly controller?: UseReaderControllerResult;
  readonly annotationsApi?: AnnotationsApiClient;
  readonly vocabularyApi?: VocabularyApiClient;
  readonly activityApi?: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  /** Optional externally-managed annotations hook result for tests or custom shells. */
  readonly annotations?: UseAnnotationsResult;
  /** Optional externally-managed vocabulary hook result for tests or custom shells. */
  readonly vocabulary?: UseVocabularyResult;
  /** Defaults to false so callers opt in to fetching annotations on mount. */
  readonly autoLoadAnnotations?: boolean;
  /** Optional initial visibility for the annotations drawer. */
  readonly defaultShowAnnotations?: boolean;
  /** Optional AI lookup trigger for selected text. */
  readonly onRequestAi?: (draft: AiDraftRequest) => void;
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
    onDownloadFromDrive,
    onBookOpened,
    onFileAttached,
    onConnectDrive,
    controller: externalController,
    annotationsApi,
    vocabularyApi,
    activityApi,
    annotations: externalAnnotations,
    vocabulary: externalVocabulary,
    autoLoadAnnotations = false,
    defaultShowAnnotations = false,
    onRequestAi,
    aiBusy = false,
    defaultAiDefinition,
    review = null,
    reviewSaving = false,
    reviewError = null,
    onLoadReview,
    onSaveReview,
    onReaderModeChange,
  } = props;

  const readerRootRef = useRef<HTMLElement | null>(null);
  const prefs = useReaderPreferences();
  const fullscreen = useFullscreen(readerRootRef);
  const themeVars = useMemo(
    () => getReaderThemeCssVars(prefs.theme, prefs.prefersDark),
    [prefs.prefersDark, prefs.theme],
  );

  useEffect(() => {
    onReaderModeChange?.(prefs.readerMode);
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

  const trackerRef = useRef<ActivityTracker | null>(null);
  const lastPdfPageRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activityApi) {
      trackerRef.current = null;
      return;
    }
    const tracker = new ActivityTracker({
      api: activityApi,
      bookId: book.publicId,
      source: "web",
    });
    trackerRef.current = tracker;
    lastPdfPageRef.current = null;

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined") {
        tracker.setHidden(document.hidden);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      void tracker.dispose().catch(() => {});
      if (trackerRef.current === tracker) {
        trackerRef.current = null;
      }
    };
  }, [activityApi, book.publicId]);

  const handleActivityEvent = useCallback((event: ReaderActivityEvent) => {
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
      tracker.recordEvent(event.locator.progression, pagesDelta);
    } else if (event.type === "selectionchange" && event.selection !== null) {
      tracker.recordEvent(event.selection.locator.progression);
    }
  }, []);

  const internalController = useReaderController({
    book,
    accountId,
    api,
    fileStore,
    onActivityEvent: handleActivityEvent,
    driveConnected,
    ...(onDownloadFromDrive !== undefined ? { onDownloadFromDrive } : {}),
    ...(onBookOpened !== undefined ? { onBookOpened } : {}),
    ...(onFileAttached !== undefined ? { onFileAttached } : {}),
    ...(pdfWorkerSrc !== undefined ? { pdfWorkerSrc } : {}),
  });
  const controller = externalController ?? internalController;

  const lastSyncedThemeRef = useRef<ReaderThemeId | null>(null);
  useEffect(() => {
    if (lastSyncedThemeRef.current === prefs.theme) {
      return;
    }
    lastSyncedThemeRef.current = prefs.theme;
    void controller.applyPresentation({ theme: prefs.theme });
  }, [controller, prefs.theme]);

  const lastSyncedColumnCountRef = useRef<1 | 2 | null>(null);
  useEffect(() => {
    if (lastSyncedColumnCountRef.current === prefs.columnCount) {
      return;
    }
    lastSyncedColumnCountRef.current = prefs.columnCount;
    void controller.applyPresentation({ columnCount: prefs.columnCount });
  }, [controller, prefs.columnCount]);

  const handleApplyFont = useCallback(
    (fontFamily: string | undefined) => {
      if (fontFamily) {
        void controller.applyPresentation({ fontFamily });
      } else {
        void controller.applyPresentation({ fontFamily: BUNDLED_DEFAULT_FONT.family });
      }
    },
    [controller],
  );

  const fonts = useReaderFonts({ onApplyFont: handleApplyFont });

  const lastSyncedFontKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const selected = fonts.selectedFont;
    if (controller.status !== "ready") {
      return;
    }
    const fontSyncKey = `${book.publicId}:${selected.id}`;
    if (lastSyncedFontKeyRef.current === fontSyncKey) {
      return;
    }
    lastSyncedFontKeyRef.current = fontSyncKey;
    void controller.applyPresentation({ fontFamily: selected.family });

    if (!hasFontFaceHook(controller)) {
      return;
    }

    if (selected.id === BUNDLED_DEFAULT_FONT.id) {
      const faceRules = findBundledFontFaceRules(selected.family);
      for (const rule of faceRules) {
        void fetch(rule.url)
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .then(async (buffer) => {
            if (!buffer) {
              return;
            }
            await controller.registerFontFace(selected.family, buffer, {
              weight: rule.weight,
              style: rule.style,
            });
          })
          .catch(() => {
            // Ignore font registration errors in engines without iframe support.
          });
      }
      return;
    }

    const subset = selected.subset ?? "latin";
    const weight = selected.weight ?? 400;
    const style = selected.style === "italic" ? "italic" : "normal";
    const key = buildFontBinaryKey(selected.id, weight, style, subset);

    void getCachedFontBlob(key)
      .then(async (blob) => {
        if (!blob) {
          return;
        }
        const buffer = await blob.arrayBuffer();
        await controller.registerFontFace(selected.family, buffer, {
          weight: String(weight),
          style,
        });
      })
      .catch(() => {
        // Ignore font registration errors in engines without iframe support.
      });
  }, [book.publicId, controller, fonts.selectedFont]);

  const [tocOpen, setTocOpen] = useState(false);
  const [showAnnotations, setShowAnnotations] = useState(defaultShowAnnotations);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [noteText, setNoteText] = useState("");
  const [vocabDraft, setVocabDraft] = useState<VocabDraft | null>(null);
  const [translateTarget, setTranslateTarget] = useState("es");
  const [domSelection, setDomSelection] = useState<string | null>(null);
  const [bookmarked, setBookmarked] = useState(false);

  const selectedTextForAi = controller.selection?.text ?? domSelection;

  const handleSurfaceMouseUp = useCallback(() => {
    if (!onRequestAi || typeof window === "undefined") {
      return;
    }
    const text = window.getSelection()?.toString().trim() ?? "";
    setDomSelection(text === "" ? null : text);
  }, [onRequestAi]);

  useEffect(() => {
    if (!onRequestAi || typeof document === "undefined") {
      return;
    }
    document.addEventListener("mouseup", handleSurfaceMouseUp);
    return () => {
      document.removeEventListener("mouseup", handleSurfaceMouseUp);
    };
  }, [handleSurfaceMouseUp, onRequestAi]);

  const handleBack = useCallback(() => {
    const tracker = trackerRef.current;
    if (tracker) {
      void tracker.dispose().catch(() => {});
    }
    if (prefs.readerMode) {
      onReaderModeChange?.(false);
    }
    onBack();
  }, [onBack, onReaderModeChange, prefs.readerMode]);

  const handleReselect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void controller.reselectFile(file);
  };

  const handleThemeChange = useCallback(
    (nextTheme: ReaderThemeId) => {
      prefs.setTheme(nextTheme);
      lastSyncedThemeRef.current = nextTheme;
      void controller.applyPresentation({ theme: nextTheme });
    },
    [controller, prefs],
  );

  const adjustFontSize = useCallback(
    (delta: number) => {
      if (!controller.controls.showFontControls) {
        return;
      }
      const currentSize = controller.presentation.fontSize ?? 18;
      void controller.applyPresentation({ fontSize: clampFontSize(currentSize + delta) });
    },
    [controller],
  );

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
          setBookmarked(true);
        }
      });
  }, [annotations, annotationsEnabled, book.publicId, controller.locator]);

  const handleHighlight = (color: SelectableHighlightColor) => {
    if (!annotationsEnabled || !controller.selection) {
      return;
    }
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
          controller.clearSelection();
        }
      });
  };

  const handleStartNote = () => {
    if (!annotationsEnabled || !controller.selection) {
      return;
    }
    setNoteDraft({
      location: toContractAnchor(controller.selection.locator.native),
      ...(controller.selection.text !== "" ? { selectedText: controller.selection.text } : {}),
    });
    setNoteText("");
    controller.clearSelection();
  };

  const handleSaveNote = (event: FormEvent<HTMLFormElement>) => {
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
  };

  const handleStartSaveWord = () => {
    if (!vocabularyEnabled || !controller.selection) {
      return;
    }
    setVocabDraft({
      term: controller.selection.text,
      context: controller.selection.text,
    });
    controller.clearSelection();
  };

  const handleSaveVocab = async (input: CreateVocabularyRequest) => {
    const created = await vocabulary.createEntry(input);
    if (created !== null) {
      setVocabDraft(null);
    }
    return created;
  };

  const handleToggleAnnotations = useCallback(() => {
    setShowAnnotations((prev) => {
      const next = !prev;
      if (next && annotationsEnabled && externalAnnotations === undefined) {
        void annotations.load();
      }
      return next;
    });
  }, [annotations, annotationsEnabled, externalAnnotations]);

  const handleToggleToc = useCallback(() => {
    if (controller.controls.showToc && controller.toc.length > 0) {
      setTocOpen((prev) => !prev);
    }
  }, [controller.controls.showToc, controller.toc.length]);

  const handleOpenReview = useCallback(() => {
    setReviewOpen(true);
    onLoadReview?.(book.publicId);
  }, [book.publicId, onLoadReview]);

  const handleEscape = useCallback(() => {
    if (shortcutsOpen) {
      setShortcutsOpen(false);
      return;
    }
    if (reviewOpen) {
      setReviewOpen(false);
      return;
    }
    if (showAnnotations) {
      setShowAnnotations(false);
      return;
    }
    if (tocOpen) {
      setTocOpen(false);
      return;
    }
    if (noteDraft !== null) {
      setNoteDraft(null);
      setNoteText("");
      return;
    }
    if (vocabDraft !== null) {
      setVocabDraft(null);
      return;
    }
    if (prefs.readerMode) {
      prefs.setReaderMode(false);
    }
  }, [noteDraft, prefs, reviewOpen, shortcutsOpen, showAnnotations, tocOpen, vocabDraft]);

  const hasToc = controller.controls.showToc && controller.toc.length > 0;
  const firstTocItem = hasToc ? controller.toc[0] : undefined;
  const lastTocItem = hasToc ? controller.toc[controller.toc.length - 1] : undefined;

  useReaderShortcuts({
    onNextPage: controller.controls.showPagination ? () => void controller.stepPage(1) : undefined,
    onPrevPage: controller.controls.showPagination ? () => void controller.stepPage(-1) : undefined,
    onGoStart: firstTocItem ? () => void controller.goTo(firstTocItem.anchor) : undefined,
    onGoEnd: lastTocItem ? () => void controller.goTo(lastTocItem.anchor) : undefined,
    onToggleReaderMode: prefs.toggleReaderMode,
    onToggleFullscreen: () => void fullscreen.toggleFullscreen(),
    onToggleToc: hasToc ? handleToggleToc : undefined,
    onToggleAnnotations: annotationsEnabled ? handleToggleAnnotations : undefined,
    onBookmark: annotationsEnabled ? handleBookmark : undefined,
    onDecreaseFontSize: controller.controls.showFontControls ? () => adjustFontSize(-1) : undefined,
    onIncreaseFontSize: controller.controls.showFontControls ? () => adjustFontSize(1) : undefined,
    onToggleShortcuts: () => setShortcutsOpen((prev) => !prev),
    onEscape: handleEscape,
  });

  const handleSeekProgress = useMemo(() => {
    if (controller.locator?.native.kind !== "epub") {
      return undefined;
    }
    return (progression: number) => {
      void controller.goTo({
        format: "epub",
        version: 1,
        payload: { kind: "epub", progression },
      });
    };
  }, [controller]);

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

  const showTopBar = !prefs.readerMode || prefs.pinPrefs.pinTopBar;
  const showBottomBar = !prefs.readerMode || prefs.pinPrefs.pinBottomBar;
  const showEdgeNav =
    controller.controls.showPagination &&
    (controller.presentation.layout ?? "paginated") === "paginated" &&
    !controller.missingFile;

  const showSelectionPopover =
    (annotationsEnabled || vocabularyEnabled) && controller.selection !== null;
  const showAiActions =
    onRequestAi !== undefined && selectedTextForAi !== null && selectedTextForAi.trim() !== "";

  const handleAiAction = (task: AiDraftRequest["task"]) => {
    if (!onRequestAi || selectedTextForAi === null) {
      return;
    }
    const text = selectedTextForAi.trim();
    if (text === "") {
      return;
    }
    if (task === "translate") {
      const targetLanguage = translateTarget.trim() || "es";
      onRequestAi({ task, selectedText: text, targetLanguage });
      return;
    }
    onRequestAi({ task, selectedText: text });
  };

  const displayPopover = (
    <ReaderDisplayPopover
      capabilities={controller.capabilities}
      presentation={controller.presentation}
      zoom={controller.zoom}
      theme={prefs.theme}
      prefersDark={prefs.prefersDark}
      pinPrefs={prefs.pinPrefs}
      onChangePresentation={(settings) => {
        if (settings.columnCount === 1 || settings.columnCount === 2) {
          prefs.setColumnCount(settings.columnCount);
          lastSyncedColumnCountRef.current = settings.columnCount;
        }
        void controller.applyPresentation(settings);
      }}
      onChangeZoom={(zoom) => void controller.setZoom(zoom)}
      onChangeTheme={handleThemeChange}
      onChangePinPref={prefs.setPinPref}
    />
  );

  const fontPopover = (
    <FontPickerPopover
      fontsState={fonts}
      currentFontFamily={controller.presentation.fontFamily ?? fonts.selectedFont.family}
      onApplyFont={handleApplyFont}
      triggerClassName="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] focus-visible:outline-[var(--reader-accent)]"
    />
  );

  const moreMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="More reader options"
          className="size-8 rounded-[10px] text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)]"
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="min-w-44 border border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
      >
        {onSaveReview !== undefined && (
          <DropdownMenuItem
            onSelect={handleOpenReview}
            className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
          >
            <Star className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Book review</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => setShortcutsOpen(true)}
          className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
        >
          <Keyboard className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>Keyboard shortcuts</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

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
          : "relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[18px] border border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)] transition-colors duration-200"
      }
    >
      <a
        href="#lector-book-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[10px] focus:bg-[var(--reader-surface)] focus:px-3 focus:py-2 focus:font-sans focus:text-[0.8125rem] focus:font-medium focus:text-[var(--reader-ink)] focus:outline-2 focus:outline-[var(--reader-accent)]"
      >
        Skip to content
      </a>

      {showTopBar ? (
        <div className="sticky top-0 z-20 shrink-0">
          <ReaderTopBar
            title={book.title}
            onBack={handleBack}
            showToc={hasToc}
            tocOpen={tocOpen}
            onToggleToc={handleToggleToc}
            displayPopover={displayPopover}
            fontPopover={fontPopover}
            annotationsOpen={showAnnotations}
            onToggleAnnotations={annotationsEnabled ? handleToggleAnnotations : undefined}
            bookmarked={bookmarked}
            onBookmark={annotationsEnabled ? handleBookmark : undefined}
            readerMode={prefs.readerMode}
            onToggleReaderMode={prefs.toggleReaderMode}
            isFullscreen={fullscreen.isFullscreen}
            fullscreenSupported={fullscreen.isSupported}
            onToggleFullscreen={() => void fullscreen.toggleFullscreen()}
            moreMenu={moreMenu}
          />
        </div>
      ) : (
        <button
          type="button"
          aria-label="Exit Reader Mode"
          onClick={() => prefs.setReaderMode(false)}
          className="fixed top-3 right-3 z-30 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface)]/90 px-3 font-sans text-[0.75rem] font-medium text-[var(--reader-ink)] opacity-35 backdrop-blur-md transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]"
        >
          <Minimize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>Exit Reader Mode</span>
        </button>
      )}

      {controller.errorMessage !== null && (
        <div
          role="alert"
          className="mx-4 mt-3 rounded-[12px] border border-[var(--destructive)]/30 bg-[var(--destructive-soft)] px-4 py-2.5 font-sans text-[0.8125rem] text-[var(--destructive)]"
        >
          {controller.errorMessage}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {controller.status === "downloading" ? (
          <section
            aria-label="Downloading book from Google Drive"
            className="mx-auto my-auto flex w-full max-w-lg flex-col gap-4 rounded-[20px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-6 text-[var(--reader-ink)] sm:p-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--reader-ink)]">
                Downloading book from Google Drive…
              </p>
              {controller.downloadProgress?.fraction !== null &&
                controller.downloadProgress?.fraction !== undefined && (
                  <span className="font-sans text-[0.8125rem] tabular-nums text-[var(--reader-muted)]">
                    {Math.round(controller.downloadProgress.fraction * 100)}%
                  </span>
                )}
            </div>
            <div
              role="progressbar"
              aria-label="Cloud download progress"
              aria-valuenow={
                controller.downloadProgress?.fraction !== null &&
                controller.downloadProgress?.fraction !== undefined
                  ? Math.round(controller.downloadProgress.fraction * 100)
                  : 0
              }
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2 w-full overflow-hidden rounded-full bg-[var(--reader-border)]"
            >
              <div
                className="h-full rounded-full bg-[var(--reader-accent)] transition-[width] duration-150"
                style={{
                  width: `${
                    controller.downloadProgress?.fraction !== null &&
                    controller.downloadProgress?.fraction !== undefined
                      ? Math.round(controller.downloadProgress.fraction * 100)
                      : 15
                  }%`,
                }}
              />
            </div>
            <div>
              <Button variant="secondary" size="sm" onClick={() => controller.cancelDownload()}>
                Cancel download
              </Button>
            </div>
          </section>
        ) : controller.missingFile ? (
          <section
            aria-label="Re-select local book file"
            className="mx-auto my-auto flex w-full max-w-lg flex-col gap-4 rounded-[20px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-6 text-[var(--reader-ink)] sm:p-8"
          >
            <p className="m-0 font-sans text-[0.9375rem] leading-relaxed text-[var(--reader-ink)]">
              {controller.status === "download_error"
                ? "We couldn't download this book from Google Drive right now. You can retry the download or re-select the local file."
                : hasGoogleDriveSource(book) && !driveConnected
                  ? "This book is backed up in Google Drive. Connect Google Drive to download it automatically, or re-select the local file."
                  : "This book file is not stored on this device. Re-select the local "}
              {controller.status !== "download_error" &&
                !(hasGoogleDriveSource(book) && !driveConnected) && (
                  <>
                    <strong className="font-semibold">{book.format.toUpperCase()}</strong> file to
                    continue reading.
                  </>
                )}
            </p>
            {(controller.status === "download_error" ||
              (hasGoogleDriveSource(book) && !driveConnected && onConnectDrive)) && (
              <div className="flex flex-wrap items-center gap-2">
                {controller.status === "download_error" && (
                  <Button variant="default" size="sm" onClick={() => void controller.open()}>
                    Retry download
                  </Button>
                )}
                {hasGoogleDriveSource(book) && !driveConnected && onConnectDrive && (
                  <Button variant="secondary" size="sm" onClick={onConnectDrive}>
                    Connect Google Drive
                  </Button>
                )}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <label
                htmlFor="lector-reselect-file"
                className="font-sans text-[0.8125rem] font-medium text-[var(--reader-muted)]"
              >
                Choose local file
              </label>
              <Input
                id="lector-reselect-file"
                type="file"
                accept={book.format === "html" ? ".html,.htm" : `.${book.format}`}
                onChange={handleReselect}
                className="h-auto border-[var(--reader-border)] bg-[var(--reader-canvas)] py-2.5 text-[var(--reader-ink)] file:mr-3 file:rounded-[8px] file:bg-[var(--reader-surface)] file:px-3 file:py-1 file:text-[var(--reader-ink)]"
              />
            </div>
          </section>
        ) : null}

        {(controller.status === "idle" || controller.status === "loading") && (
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
              onClick={() => void controller.stepPage(-1)}
              className="group absolute inset-y-0 left-0 z-10 hidden w-12 cursor-pointer items-center justify-center border-0 bg-transparent text-[var(--reader-muted)] opacity-0 transition-opacity hover:bg-[var(--reader-surface)]/30 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--reader-accent)] sm:flex"
            >
              <ChevronLeft className="size-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next page"
              onClick={() => void controller.stepPage(1)}
              className="group absolute inset-y-0 right-0 z-10 hidden w-12 cursor-pointer items-center justify-center border-0 bg-transparent text-[var(--reader-muted)] opacity-0 transition-opacity hover:bg-[var(--reader-surface)]/30 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--reader-accent)] sm:flex"
            >
              <ChevronRight className="size-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </>
        )}

        {/* Keep embedded EPUB/PDF surface isolated from Tailwind resets */}
        <div
          ref={controller.mountRef}
          id="lector-book-content"
          data-testid="reader-surface"
          hidden={controller.missingFile}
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

        {(showSelectionPopover || showAiActions) && (
          <div className="pointer-events-none fixed inset-x-0 bottom-14 z-30 flex justify-center px-4">
            <div className="pointer-events-auto flex max-w-3xl flex-col gap-2 rounded-[16px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-2.5 text-[var(--reader-ink)] shadow-lg backdrop-blur-md">
              {showSelectionPopover && (
                <SelectionPopover
                  selectedText={controller.selection?.text}
                  disabled={annotations.busy || vocabulary.busy}
                  onHighlight={handleHighlight}
                  onAddNote={handleStartNote}
                  onSaveWord={handleStartSaveWord}
                  onDismiss={() => controller.clearSelection()}
                />
              )}

              {showAiActions && (
                <fieldset
                  aria-label="AI actions"
                  className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0"
                >
                  <Sparkles
                    className="mr-0.5 size-3.5 text-[var(--reader-accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={aiBusy}
                    onClick={() => handleAiAction("define")}
                  >
                    Define
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={aiBusy}
                    onClick={() => handleAiAction("explain")}
                  >
                    Explain
                  </Button>
                  <label
                    htmlFor="lector-ai-target-lang"
                    className="inline-flex items-center gap-1.5 font-sans text-[0.75rem] text-[var(--reader-muted)]"
                  >
                    <span>Target language</span>
                    <Input
                      id="lector-ai-target-lang"
                      type="text"
                      value={translateTarget}
                      disabled={aiBusy}
                      onChange={(event) => setTranslateTarget(event.target.value)}
                      className="h-7 w-14 rounded-[8px] border-[var(--reader-border)] bg-[var(--reader-canvas)] px-2 text-[0.75rem] text-[var(--reader-ink)]"
                    />
                  </label>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={aiBusy}
                    onClick={() => handleAiAction("translate")}
                  >
                    Translate
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={aiBusy}
                    onClick={() => handleAiAction("summarize")}
                  >
                    Summarize
                  </Button>
                </fieldset>
              )}
            </div>
          </div>
        )}

        {noteDraft !== null && (
          <div className="fixed inset-x-0 bottom-14 z-30 flex justify-center px-4">
            <form
              aria-label="Add note"
              onSubmit={handleSaveNote}
              className="flex w-full max-w-xl flex-col gap-3 rounded-[16px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-4 text-[var(--reader-ink)] shadow-lg sm:p-5"
            >
              {noteDraft.selectedText !== undefined && (
                <blockquote className="m-0 border-l-2 border-[var(--reader-accent)]/50 pl-3 font-[var(--font-serif)] text-[0.95rem] italic leading-relaxed text-[var(--reader-muted)]">
                  {noteDraft.selectedText}
                </blockquote>
              )}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="lector-new-note"
                  className="font-sans text-[0.8125rem] font-medium text-[var(--reader-muted)]"
                >
                  Note
                </label>
                <Textarea
                  id="lector-new-note"
                  rows={3}
                  value={noteText}
                  disabled={annotations.busy}
                  onChange={(event) => setNoteText(event.target.value)}
                  className="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={annotations.busy || noteText.trim() === ""}
                >
                  Save note
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={annotations.busy}
                  onClick={() => {
                    setNoteDraft(null);
                    setNoteText("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </div>
        )}

        {vocabDraft !== null && vocabularyEnabled && (
          <div className="fixed inset-x-0 bottom-14 z-30 flex justify-center px-4">
            <div className="w-full max-w-xl rounded-[16px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-4 text-[var(--reader-ink)] shadow-lg">
              <SaveVocabForm
                initialTerm={vocabDraft.term}
                initialContext={vocabDraft.context}
                {...(defaultAiDefinition !== undefined ? { defaultAiDefinition } : {})}
                bookId={book.publicId}
                busy={vocabulary.busy}
                errorMessage={vocabulary.errorMessage}
                onSave={handleSaveVocab}
                onCancel={() => setVocabDraft(null)}
              />
            </div>
          </div>
        )}
      </div>

      {showBottomBar && (
        <div className="sticky bottom-0 z-20 shrink-0">
          <ReaderBottomBar
            progress={controller.progress}
            chapterLabel={currentChapterLabel}
            showPagination={controller.controls.showPagination && !controller.missingFile}
            onPrevPage={() => void controller.stepPage(-1)}
            onNextPage={() => void controller.stepPage(1)}
            canPrev={controller.progress > 0}
            canNext={controller.progress < 1}
            onSeekProgress={handleSeekProgress}
            onOpenShortcuts={() => setShortcutsOpen(true)}
          />
        </div>
      )}

      {/* Overlay Sheet: Table of contents */}
      <Sheet open={tocOpen && hasToc} onOpenChange={setTocOpen}>
        <SheetContent
          side="left"
          style={themeVars}
          className="w-[min(360px,92vw)] overflow-y-auto border-r border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
        >
          <SheetHeader>
            <SheetTitle className="font-display text-[var(--reader-ink)]">
              Table of contents
            </SheetTitle>
          </SheetHeader>
          <nav aria-label="Table of contents" className="mt-4">
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {controller.toc.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      void controller.goTo(item.anchor);
                      setTocOpen(false);
                    }}
                    className="w-full cursor-pointer rounded-[10px] border-0 bg-transparent px-3 py-2 text-left font-sans text-[0.875rem] text-[var(--reader-ink)] transition-colors hover:bg-[var(--reader-surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </SheetContent>
      </Sheet>

      {/* Overlay Sheet: Annotations */}
      {annotationsEnabled && (
        <Sheet open={showAnnotations} onOpenChange={setShowAnnotations}>
          <SheetContent
            side="right"
            style={themeVars}
            className="w-[min(420px,94vw)] overflow-y-auto border-l border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
          >
            <SheetHeader>
              <SheetTitle className="font-display text-[var(--reader-ink)]">Annotations</SheetTitle>
            </SheetHeader>
            <div className="mt-4">
              <AnnotationPanel
                items={annotations.items}
                loading={annotations.loading}
                busy={annotations.busy}
                errorMessage={annotations.errorMessage}
                nextCursor={annotations.nextCursor}
                loadingMore={annotations.loadingMore}
                onRefresh={() => annotations.load()}
                onLoadMore={() => annotations.loadMore()}
                onJumpToAnchor={(annotation) => {
                  if (annotation.location.kind !== "normalized") {
                    void controller.goTo(fromContractAnchor(annotation.location));
                    setShowAnnotations(false);
                  }
                }}
                onUpdateNote={(annotationId, note, baseRevision) =>
                  annotations.updateAnnotation(annotationId, { note, baseRevision })
                }
                onDelete={(annotationId) => annotations.deleteAnnotation(annotationId)}
              />
            </div>
          </SheetContent>
        </Sheet>
      )}

      {/* Overlay Sheet: Book review */}
      {onSaveReview !== undefined && (
        <Sheet open={reviewOpen} onOpenChange={setReviewOpen}>
          <SheetContent
            side="right"
            style={themeVars}
            className="w-[min(420px,94vw)] overflow-y-auto border-l border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
          >
            <SheetHeader>
              <SheetTitle className="font-display text-[var(--reader-ink)]">Book review</SheetTitle>
            </SheetHeader>
            <div className="mt-4 flex flex-col gap-3">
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
          </SheetContent>
        </Sheet>
      )}

      <ReaderShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </section>
  );
}
