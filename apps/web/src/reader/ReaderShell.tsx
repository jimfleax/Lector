import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  Sparkles,
} from "lucide-react";
import type {
  AnnotationRecord,
  BookRecord,
  BookReview,
  CreateVocabularyRequest,
  UpsertBookReviewRequest,
} from "@lector/contracts";
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from "react";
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
import { Input } from "../components/ui/input.js";
import { Textarea } from "../components/ui/textarea.js";
import type { LibraryApiClient } from "../library/api.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { BookReviewCard } from "../reviews/BookReviewCard.js";
import { SaveVocabForm } from "../vocabulary/SaveVocabForm.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";
import { type UseVocabularyResult, useVocabulary } from "../vocabulary/useVocabulary.js";
import { ReaderSettingsPanel } from "./ReaderSettingsPanel.js";
import {
  type ReaderActivityEvent,
  type UseReaderControllerResult,
  fromContractAnchor,
  toContractAnchor,
  useReaderController,
} from "./useReaderController.js";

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

interface NoteDraft {
  readonly location: AnnotationRecord["location"];
  readonly selectedText?: string;
}

interface VocabDraft {
  readonly term: string;
  readonly context: string;
}

export interface ReaderShellProps {
  readonly book: BookRecord;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress">;
  readonly fileStore: SessionFileStore;
  readonly onBack: () => void;
  readonly pdfWorkerSrc?: string;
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
  /** Optional initial visibility for the annotations side panel. */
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
}

export function ReaderShell(props: ReaderShellProps) {
  const {
    book,
    api,
    fileStore,
    onBack,
    pdfWorkerSrc,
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
  } = props;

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
    api,
    fileStore,
    onActivityEvent: handleActivityEvent,
    ...(pdfWorkerSrc !== undefined ? { pdfWorkerSrc } : {}),
  });
  const controller = externalController ?? internalController;

  const [showAnnotations, setShowAnnotations] = useState(defaultShowAnnotations);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [noteText, setNoteText] = useState("");
  const [vocabDraft, setVocabDraft] = useState<VocabDraft | null>(null);
  const [translateTarget, setTranslateTarget] = useState("es");
  const [domSelection, setDomSelection] = useState<string | null>(null);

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

  const handleBack = () => {
    const tracker = trackerRef.current;
    if (tracker) {
      void tracker.dispose().catch(() => {});
    }
    onBack();
  };

  const handleReselect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void controller.reselectFile(file);
  };

  const handleBookmark = () => {
    if (!annotationsEnabled || !controller.locator) {
      return;
    }
    const exactQuote = controller.locator.native.textQuote?.exact;
    void annotations.createAnnotation({
      bookId: book.publicId,
      type: "bookmark",
      color: "none",
      location: toContractAnchor(controller.locator.native),
      ...(exactQuote !== undefined && exactQuote !== "" ? { selectedText: exactQuote } : {}),
    });
  };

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

  const handleToggleAnnotations = () => {
    const next = !showAnnotations;
    setShowAnnotations(next);
    if (next && annotationsEnabled && externalAnnotations === undefined) {
      void annotations.load();
    }
  };

  const progressPercent = Math.round(controller.progress * 100);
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

  return (
    <section aria-label={`Reader: ${book.title}`} className="mt-4 flex w-full flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-[var(--surface-soft)]/85 px-3 py-2 backdrop-blur-md sm:px-4 sm:py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <Button variant="ghost" size="sm" onClick={handleBack}>
            <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            <span>Back to library</span>
          </Button>
          <h2 className="m-0 truncate font-[var(--font-display)] text-[1.25rem] font-medium leading-tight tracking-[0.005em] text-[var(--foreground)] sm:text-[1.4rem]">
            {book.title}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {annotationsEnabled && (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={controller.locator === null || annotations.busy}
                onClick={handleBookmark}
              >
                <Bookmark className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Bookmark</span>
              </Button>
              <Button
                variant={showAnnotations ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={showAnnotations}
                onClick={handleToggleAnnotations}
              >
                <MessageSquareText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{showAnnotations ? "Hide annotations" : "Annotations"}</span>
              </Button>
            </>
          )}
          <span
            aria-live="polite"
            className="min-w-[3ch] px-2 text-right font-sans text-[0.8125rem] font-medium tabular-nums text-[var(--muted-foreground)]"
          >
            {progressPercent}%
          </span>
        </div>
      </header>

      {controller.errorMessage !== null && (
        <div
          role="alert"
          className="rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          {controller.errorMessage}
        </div>
      )}

      {controller.missingFile ? (
        <section
          aria-label="Re-select local book file"
          className="flex flex-col gap-4 rounded-[20px] bg-[var(--surface-soft)] p-6 sm:p-8"
        >
          <p className="m-0 font-sans text-[0.9375rem] leading-relaxed text-[var(--foreground)]">
            This book file is not stored in this browser session. Re-select the local{" "}
            <strong className="font-semibold">{book.format.toUpperCase()}</strong> file to continue
            reading.
          </p>
          <div className="flex flex-col gap-2">
            <label
              htmlFor="lector-reselect-file"
              className="font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
            >
              Choose local file
            </label>
            <Input
              id="lector-reselect-file"
              type="file"
              accept={book.format === "html" ? ".html,.htm" : `.${book.format}`}
              onChange={handleReselect}
              className="h-auto bg-[var(--background)] py-2.5 file:mr-3 file:rounded-[8px] file:bg-[var(--surface-soft)] file:px-3 file:py-1 file:text-[var(--foreground)] hover:file:bg-[var(--surface-hover)]"
            />
          </div>
        </section>
      ) : (
        <>
          <ReaderSettingsPanel
            capabilities={controller.capabilities}
            presentation={controller.presentation}
            zoom={controller.zoom}
            onChangePresentation={(settings) => void controller.applyPresentation(settings)}
            onChangeZoom={(zoom) => void controller.setZoom(zoom)}
          />

          {controller.controls.showPagination && (
            <nav
              aria-label="Pagination"
              className="flex items-center justify-between gap-2 rounded-[14px] bg-[var(--surface-soft)] px-2.5 py-1.5"
            >
              <Button variant="ghost" size="sm" onClick={() => void controller.stepPage(-1)}>
                <ChevronLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Previous</span>
              </Button>
              <span className="font-sans text-[0.8125rem] tabular-nums text-[var(--muted-foreground)]">
                {progressPercent}%
              </span>
              <Button variant="ghost" size="sm" onClick={() => void controller.stepPage(1)}>
                <span>Next</span>
                <ChevronRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </nav>
          )}

          {controller.controls.showToc && controller.toc.length > 0 && (
            <nav
              aria-label="Table of contents"
              className="rounded-[16px] bg-[var(--surface-soft)] p-4 sm:p-5"
            >
              <strong className="font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
                Contents
              </strong>
              <ul className="m-0 mt-2.5 flex list-none flex-col gap-0.5 p-0">
                {controller.toc.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void controller.goTo(item.anchor)}
                      className="w-full cursor-pointer rounded-[10px] border-0 bg-transparent px-2.5 py-1.5 text-left font-sans text-[0.875rem] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          {showSelectionPopover && (
            <div>
              <SelectionPopover
                selectedText={controller.selection?.text}
                disabled={annotations.busy || vocabulary.busy}
                onHighlight={handleHighlight}
                onAddNote={handleStartNote}
                onSaveWord={handleStartSaveWord}
                onDismiss={() => controller.clearSelection()}
              />
            </div>
          )}

          {showAiActions && (
            <fieldset
              aria-label="AI actions"
              className="m-0 flex flex-wrap items-center gap-2 rounded-[14px] border-0 bg-[var(--surface-soft)] px-3 py-2"
            >
              <Sparkles
                className="mr-0.5 size-3.5 text-[var(--ns-accent)]"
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
                className="inline-flex items-center gap-1.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]"
              >
                <span>Target language</span>
                <Input
                  id="lector-ai-target-lang"
                  type="text"
                  value={translateTarget}
                  disabled={aiBusy}
                  onChange={(event) => setTranslateTarget(event.target.value)}
                  className="h-8 w-16 rounded-[9px] bg-[var(--background)] px-2.5 text-[0.8125rem]"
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

          {noteDraft !== null && (
            <form
              aria-label="Add note"
              onSubmit={handleSaveNote}
              className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:p-5"
            >
              {noteDraft.selectedText !== undefined && (
                <blockquote className="m-0 border-l-2 border-[var(--ns-accent)]/40 pl-3 font-[var(--font-serif)] text-[0.95rem] italic leading-relaxed text-[var(--muted-foreground)]">
                  {noteDraft.selectedText}
                </blockquote>
              )}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="lector-new-note"
                  className="font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
                >
                  Note
                </label>
                <Textarea
                  id="lector-new-note"
                  rows={3}
                  value={noteText}
                  disabled={annotations.busy}
                  onChange={(event) => setNoteText(event.target.value)}
                  className="bg-[var(--background)]"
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
          )}

          {vocabDraft !== null && vocabularyEnabled && (
            <div>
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
          )}

          {controller.status === "loading" && (
            <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              Opening book…
            </p>
          )}
        </>
      )}

      {/* Keep embedded EPUB/PDF surface isolated from Tailwind resets */}
      <div
        ref={controller.mountRef}
        data-testid="reader-surface"
        hidden={controller.missingFile}
        style={{
          minHeight: 320,
          width: "100%",
          boxSizing: "border-box",
          overflowWrap: "break-word",
          border: "1px solid var(--border)",
          borderRadius: 16,
          backgroundColor: "var(--background)",
        }}
      />

      {showAnnotations && annotationsEnabled && (
        <div className="mt-2">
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
              }
            }}
            onUpdateNote={(annotationId, note, baseRevision) =>
              annotations.updateAnnotation(annotationId, { note, baseRevision })
            }
            onDelete={(annotationId) => annotations.deleteAnnotation(annotationId)}
          />
        </div>
      )}
      {onSaveReview !== undefined && (
        <div className="mt-2 flex flex-col gap-3">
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
      )}
    </section>
  );
}
