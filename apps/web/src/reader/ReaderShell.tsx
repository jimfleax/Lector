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
    <section aria-label={`Reader: ${book.title}`} style={{ marginTop: "1.5rem", width: "100%" }}>
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.75rem",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "0.5rem",
        }}
      >
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" onClick={handleBack}>
            Back to library
          </button>
          <h2 style={{ margin: 0, fontSize: "1.15rem" }}>{book.title}</h2>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          {annotationsEnabled && (
            <>
              <button
                type="button"
                disabled={controller.locator === null || annotations.busy}
                onClick={handleBookmark}
              >
                Bookmark
              </button>
              <button
                type="button"
                aria-pressed={showAnnotations}
                onClick={handleToggleAnnotations}
              >
                {showAnnotations ? "Hide annotations" : "Annotations"}
              </button>
            </>
          )}
          <span aria-live="polite" style={{ fontSize: "0.9rem", color: "#52525b" }}>
            {progressPercent}%
          </span>
        </div>
      </header>

      {controller.errorMessage !== null && (
        <div role="alert" style={{ marginBottom: "0.5rem", color: "#991b1b" }}>
          {controller.errorMessage}
        </div>
      )}

      {controller.missingFile ? (
        <section
          aria-label="Re-select local book file"
          style={{
            border: "1px solid #d4d4d8",
            borderRadius: 6,
            padding: "1rem",
            marginTop: "0.75rem",
          }}
        >
          <p style={{ marginTop: 0 }}>
            This book file is not stored in this browser session. Re-select the local{" "}
            <strong>{book.format.toUpperCase()}</strong> file to continue reading.
          </p>
          <label
            htmlFor="lector-reselect-file"
            style={{ display: "block", marginBottom: "0.35rem" }}
          >
            Choose local file
          </label>
          <input
            id="lector-reselect-file"
            type="file"
            accept={book.format === "html" ? ".html,.htm" : `.${book.format}`}
            onChange={handleReselect}
          />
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
              style={{ display: "flex", gap: "0.5rem", margin: "0.5rem 0" }}
            >
              <button type="button" onClick={() => void controller.stepPage(-1)}>
                Previous
              </button>
              <button type="button" onClick={() => void controller.stepPage(1)}>
                Next
              </button>
            </nav>
          )}

          {controller.controls.showToc && controller.toc.length > 0 && (
            <nav aria-label="Table of contents" style={{ margin: "0.5rem 0" }}>
              <strong>Contents</strong>
              <ul style={{ margin: "0.25rem 0", paddingLeft: "1.25rem" }}>
                {controller.toc.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => void controller.goTo(item.anchor)}>
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          {showSelectionPopover && (
            <div style={{ margin: "0.5rem 0" }}>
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
            <fieldset aria-label="AI actions" style={{ margin: "0.5rem 0" }}>
              <button type="button" disabled={aiBusy} onClick={() => handleAiAction("define")}>
                Define
              </button>
              <button type="button" disabled={aiBusy} onClick={() => handleAiAction("explain")}>
                Explain
              </button>
              <label htmlFor="lector-ai-target-lang">
                Target language{" "}
                <input
                  id="lector-ai-target-lang"
                  type="text"
                  value={translateTarget}
                  disabled={aiBusy}
                  onChange={(event) => setTranslateTarget(event.target.value)}
                />
              </label>
              <button type="button" disabled={aiBusy} onClick={() => handleAiAction("translate")}>
                Translate
              </button>
              <button type="button" disabled={aiBusy} onClick={() => handleAiAction("summarize")}>
                Summarize
              </button>
            </fieldset>
          )}

          {noteDraft !== null && (
            <form aria-label="Add note" onSubmit={handleSaveNote} style={{ margin: "0.5rem 0" }}>
              {noteDraft.selectedText !== undefined && (
                <blockquote style={{ margin: "0.25rem 0" }}>{noteDraft.selectedText}</blockquote>
              )}
              <label htmlFor="lector-new-note">Note</label>
              <textarea
                id="lector-new-note"
                rows={3}
                value={noteText}
                disabled={annotations.busy}
                onChange={(event) => setNoteText(event.target.value)}
                style={{ display: "block", width: "100%", margin: "0.25rem 0" }}
              />
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button type="submit" disabled={annotations.busy || noteText.trim() === ""}>
                  Save note
                </button>
                <button
                  type="button"
                  disabled={annotations.busy}
                  onClick={() => {
                    setNoteDraft(null);
                    setNoteText("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {vocabDraft !== null && vocabularyEnabled && (
            <div style={{ margin: "0.5rem 0" }}>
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

          {controller.status === "loading" && <p>Opening book…</p>}
        </>
      )}

      <div
        ref={controller.mountRef}
        data-testid="reader-surface"
        hidden={controller.missingFile}
        style={{
          border: "1px solid #d4d4d8",
          borderRadius: 6,
          minHeight: 320,
          width: "100%",
          boxSizing: "border-box",
          overflowWrap: "break-word",
        }}
      />

      {showAnnotations && annotationsEnabled && (
        <div style={{ marginTop: "1rem" }}>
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
        <div style={{ marginTop: "1rem" }}>
          {onLoadReview !== undefined && (
            <button type="button" onClick={() => onLoadReview(book.publicId)}>
              Load review
            </button>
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
