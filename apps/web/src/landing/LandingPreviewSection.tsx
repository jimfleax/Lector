import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  HIGHLIGHT_COLOR_STYLES,
  SELECTABLE_HIGHLIGHT_COLORS,
  type SelectableHighlightColor,
} from "../annotations/highlight-colors.js";
import { BookPoster } from "../components/BookPoster.js";
import { DottedProgressBar } from "../components/DottedProgressBar.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { computeShelfLengthScale } from "../home/home-helpers.js";
import { cn } from "../lib/utils.js";
import {
  GITANJALI_HIGHLIGHT_LINE,
  GITANJALI_LINES_AFTER,
  GITANJALI_LINES_BEFORE,
  GITANJALI_META,
  PREVIEW_DEFAULT_HIGHLIGHT_COLOR,
  PREVIEW_HIGHLIGHT_NOTE,
  PREVIEW_SECTION_HEADING,
  PREVIEW_SECTION_SUBTITLE,
  PREVIEW_SHELF_BOOKS,
  PREVIEW_TABS,
  PREVIEW_TAB_DEFS,
  PREVIEW_VOCAB_WORDS,
  type PreviewTabId,
} from "./preview-data.js";

export interface LandingPreviewSectionProps {
  /** Initial active tab (useful for deterministic SSR tests). */
  readonly defaultTab?: PreviewTabId;
}

const HIGHLIGHT_MARK_BG: Readonly<Record<SelectableHighlightColor, string>> = {
  yellow: "bg-amber-200/55 dark:bg-amber-300/20",
  green: "bg-emerald-200/50 dark:bg-emerald-400/18",
  blue: "bg-sky-200/55 dark:bg-sky-400/20",
  pink: "bg-rose-200/55 dark:bg-rose-300/20",
  purple: "bg-violet-200/55 dark:bg-violet-400/20",
};

const HIGHLIGHT_COLOR_LABELS: Readonly<Record<SelectableHighlightColor, string>> = {
  yellow: "Amber",
  green: "Green",
  blue: "Blue",
  pink: "Rose",
  purple: "Violet",
};

const FORMAT_LABELS: Readonly<Record<string, string>> = {
  epub: "EPUB",
  pdf: "PDF",
  txt: "TXT",
  html: "HTML",
};

const AUTO_ADVANCE_MS = 5500;

export function LandingPreviewSection({ defaultTab = "read" }: LandingPreviewSectionProps) {
  const reducedMotion = useReducedMotion() === true;
  const sectionRef = useRef<HTMLElement | null>(null);
  const isInView = useInView(sectionRef, { amount: 0.2 });

  const [activeTab, setActiveTab] = useState<PreviewTabId>(defaultTab);
  const [highlightColor, setHighlightColor] = useState<SelectableHighlightColor>(
    PREVIEW_DEFAULT_HIGHLIGHT_COLOR,
  );
  const [activeWordId, setActiveWordId] = useState<string>(
    PREVIEW_VOCAB_WORDS[0]?.id ?? "striving",
  );
  const [activeBookId, setActiveBookId] = useState<string>(
    PREVIEW_SHELF_BOOKS[0]?.id ?? "gitanjali",
  );
  const [isPaused, setIsPaused] = useState(false);
  const [isDocumentHidden, setIsDocumentHidden] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shelfScale = useMemo(() => computeShelfLengthScale(PREVIEW_SHELF_BOOKS), []);
  const activeWord = useMemo(
    () => PREVIEW_VOCAB_WORDS.find((word) => word.id === activeWordId) ?? PREVIEW_VOCAB_WORDS[0],
    [activeWordId],
  );

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const handleVisibility = () => setIsDocumentHidden(document.hidden);
    handleVisibility();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  const shouldAutoAdvance = !reducedMotion && isInView && !isPaused && !isDocumentHidden;

  useEffect(() => {
    if (isInView) {
      setHasEntered(true);
    }
  }, [isInView]);

  useEffect(() => {
    if (!shouldAutoAdvance) {
      return;
    }
    const currentIndex = PREVIEW_TABS.indexOf(activeTab);
    const nextTab = PREVIEW_TABS[(currentIndex + 1) % PREVIEW_TABS.length] ?? "read";
    const timer = window.setTimeout(() => {
      setActiveTab(nextTab);
    }, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [activeTab, shouldAutoAdvance]);

  const selectTab = useCallback((tab: PreviewTabId) => {
    setActiveTab(tab);
  }, []);

  const handleTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % PREVIEW_TABS.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = PREVIEW_TABS.length - 1;
      }
      if (nextIndex === null) {
        return;
      }
      event.preventDefault();
      const nextTab = PREVIEW_TABS[nextIndex];
      if (nextTab) {
        selectTab(nextTab);
        tabRefs.current[nextIndex]?.focus();
      }
    },
    [selectTab],
  );

  const colorStyle = HIGHLIGHT_COLOR_STYLES[highlightColor];
  const markBg = HIGHLIGHT_MARK_BG[highlightColor];

  return (
    <section
      ref={sectionRef}
      id="preview"
      aria-labelledby="landing-preview-heading"
      className="relative z-10 w-full border-t border-[var(--border)] bg-[#F7F4EE] px-5 py-20 sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--surface-soft)]"
    >
      <motion.div
        initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }}
        className="mx-auto flex w-full max-w-[920px] flex-col items-center gap-8 sm:gap-10"
      >
        <div className="flex max-w-[62ch] flex-col items-start text-left">
          <h2
            id="landing-preview-heading"
            className="m-0 text-balance font-display text-[clamp(1.85rem,3.6vw,2.85rem)] font-normal leading-[1.1] tracking-[-0.02em] text-[var(--foreground)]"
          >
            {PREVIEW_SECTION_HEADING}
          </h2>
          <p className="m-0 mt-3.5 max-w-[54ch] font-sans text-[clamp(0.92rem,1.3vw,1rem)] font-normal leading-[1.6] text-[var(--muted-foreground)] sm:mt-4">
            {PREVIEW_SECTION_SUBTITLE}
          </p>
        </div>

        <section
          aria-label="Interactive Lector preview"
          className="flex w-full flex-col gap-6 sm:gap-8"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onFocusCapture={() => setIsPaused(true)}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setIsPaused(false);
            }
          }}
        >
          <div
            role="tablist"
            aria-label="Preview Lector features"
            className="no-scrollbar flex w-full items-center justify-start overflow-x-auto border-b border-[var(--border)] px-1 sm:justify-center"
          >
            <div className="flex items-center gap-4 sm:gap-10">
              {PREVIEW_TAB_DEFS.map((tab, index) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[index] = el;
                    }}
                    id={`landing-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`landing-panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => selectTab(tab.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      "touch-hit relative inline-flex min-h-11 shrink-0 cursor-pointer appearance-none items-baseline gap-1.5 border-0 bg-transparent px-2 pt-2 pb-3.5 font-sans text-[0.875rem] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ns-accent)]",
                      selected
                        ? "font-medium text-[var(--foreground)]"
                        : "font-normal text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "hidden text-[0.7rem] tabular-nums transition-colors duration-150 sm:inline",
                        selected ? "text-[var(--ns-accent)]" : "opacity-55",
                      )}
                    >
                      0{index + 1}
                    </span>
                    <span>{tab.label}</span>

                    {selected && (
                      <motion.span
                        layoutId="landing-preview-tab-track"
                        aria-hidden="true"
                        transition={
                          reducedMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 420, damping: 38, mass: 0.7 }
                        }
                        className="absolute right-0 bottom-[-1px] left-0 h-[2px] overflow-hidden rounded-full bg-[var(--dot-inactive)]"
                      >
                        {shouldAutoAdvance ? (
                          <motion.span
                            key={`progress-${tab.id}`}
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: 1 }}
                            transition={{
                              duration: AUTO_ADVANCE_MS / 1000,
                              ease: "linear",
                            }}
                            className="block h-full w-full origin-left bg-[var(--ns-accent)]"
                          />
                        ) : (
                          <span className="block h-full w-full bg-[var(--ns-accent)]" />
                        )}
                      </motion.span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            id={`landing-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`landing-tab-${activeTab}`}
            className="flex min-h-[380px] w-full flex-col justify-between rounded-[20px] bg-[var(--background)] p-4 sm:min-h-[448px] sm:p-10 lg:p-12"
          >
            <AnimatePresence mode="wait" initial={false}>
              {activeTab === "read" && (
                <motion.div
                  key="panel-read"
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={
                    reducedMotion ? { duration: 0 } : { duration: 0.24, ease: NEO_SWISS_EASE }
                  }
                  className="flex flex-1 flex-col justify-between gap-8"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                    <span>
                      <strong className="font-medium text-[var(--foreground)]">
                        {GITANJALI_META.title}
                      </strong>{" "}
                      <span className="mx-1 opacity-50">/</span>
                      <span>{GITANJALI_META.chapter}</span>
                    </span>
                    <span>{GITANJALI_META.author}</span>
                  </div>

                  <div className="mx-auto flex w-full max-w-[70ch] flex-1 flex-col justify-center">
                    <blockquote className="m-0 font-serif text-[clamp(1rem,1.55vw,1.15rem)] font-normal leading-[1.82] tracking-[-0.005em] text-[var(--foreground)]">
                      {GITANJALI_LINES_BEFORE.map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                      <span className="block">{GITANJALI_HIGHLIGHT_LINE}</span>
                      {GITANJALI_LINES_AFTER.map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </blockquote>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <span className="font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                      {FORMAT_LABELS[GITANJALI_META.format]} · Offline ready
                    </span>
                    <DottedProgressBar
                      title={GITANJALI_META.title}
                      progress={GITANJALI_META.progress}
                      animateFill={hasEntered}
                      fileSizeBytes={GITANJALI_META.fileSizeBytes}
                      format={GITANJALI_META.format}
                    />
                  </div>
                </motion.div>
              )}

              {activeTab === "highlight" && (
                <motion.div
                  key="panel-highlight"
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={
                    reducedMotion ? { duration: 0 } : { duration: 0.24, ease: NEO_SWISS_EASE }
                  }
                  className="flex flex-1 flex-col justify-between gap-8"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                      <strong className="font-medium text-[var(--foreground)]">
                        {GITANJALI_META.title}
                      </strong>{" "}
                      <span className="mx-1 opacity-50">/</span>
                      <span>{GITANJALI_META.chapter}</span>
                    </span>

                    <fieldset
                      aria-label="Highlight color"
                      className="m-0 flex items-center gap-2 border-0 p-0"
                    >
                      <legend className="sr-only">Highlight color</legend>
                      {SELECTABLE_HIGHLIGHT_COLORS.map((color) => {
                        const selected = highlightColor === color;
                        return (
                          <label
                            key={color}
                            className={cn(
                              "touch-hit inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ns-accent)]",
                              selected
                                ? "ring-2 ring-[var(--foreground)]/30 ring-offset-2 ring-offset-[var(--background)]"
                                : "hover:scale-110",
                            )}
                          >
                            <input
                              type="radio"
                              name="landing-highlight-color"
                              value={color}
                              checked={selected}
                              aria-label={`${HIGHLIGHT_COLOR_LABELS[color]} highlight`}
                              onChange={() => setHighlightColor(color)}
                              className="sr-only"
                            />
                            <span
                              aria-hidden="true"
                              className={cn(
                                "block size-3.5 rounded-full",
                                HIGHLIGHT_COLOR_STYLES[color].dot,
                              )}
                            />
                          </label>
                        );
                      })}
                    </fieldset>
                  </div>

                  <div className="mx-auto flex w-full max-w-[66ch] flex-1 flex-col justify-center gap-6">
                    <p className="m-0 font-serif text-[clamp(1.02rem,1.65vw,1.18rem)] font-normal leading-[1.82] tracking-[-0.005em] text-[var(--muted-foreground)]">
                      <span className="block">{GITANJALI_LINES_BEFORE[4]}</span>
                      <mark
                        className={cn(
                          "rounded-[4px] box-decoration-clone px-1 py-0.5 text-[var(--foreground)] transition-colors duration-200",
                          markBg,
                        )}
                      >
                        {GITANJALI_HIGHLIGHT_LINE}
                      </mark>
                      <span className="block">{GITANJALI_LINES_AFTER[0]}</span>
                    </p>

                    <aside
                      aria-label="Saved note"
                      className={cn(
                        "rounded-r-[12px] border-l-2 bg-[var(--surface-soft)] px-4 py-3.5 transition-colors duration-200 sm:px-5",
                        colorStyle.quoteBorder,
                      )}
                    >
                      <span className="block font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                        Note
                      </span>
                      <p className="m-0 mt-1 font-sans text-[0.9rem] leading-[1.55] text-[var(--foreground)]">
                        {PREVIEW_HIGHLIGHT_NOTE}
                      </p>
                    </aside>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                    <span>Saved locally and ready to sync</span>
                    <span>{GITANJALI_META.author}</span>
                  </div>
                </motion.div>
              )}

              {activeTab === "vocabulary" && activeWord && (
                <motion.div
                  key="panel-vocabulary"
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={
                    reducedMotion ? { duration: 0 } : { duration: 0.24, ease: NEO_SWISS_EASE }
                  }
                  className="flex flex-1 flex-col justify-between gap-8"
                >
                  <div className="flex items-baseline justify-between gap-3 font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                    <span>
                      <strong className="font-medium text-[var(--foreground)]">
                        Collected from {GITANJALI_META.title}
                      </strong>
                    </span>
                    <span className="tabular-nums">{PREVIEW_VOCAB_WORDS.length} words</span>
                  </div>

                  <div className="grid flex-1 grid-cols-1 items-center gap-6 md:grid-cols-[220px_1fr] md:gap-10">
                    <ul
                      className="m-0 flex list-none flex-row gap-1.5 overflow-x-auto p-0 md:flex-col md:overflow-visible"
                      aria-label="Collected vocabulary words"
                    >
                      {PREVIEW_VOCAB_WORDS.map((word) => {
                        const selected = word.id === activeWord.id;
                        return (
                          <li key={word.id} className="shrink-0">
                            <button
                              type="button"
                              onClick={() => setActiveWordId(word.id)}
                              aria-pressed={selected}
                              className={cn(
                                "flex min-h-11 w-full cursor-pointer appearance-none items-baseline justify-between gap-3 rounded-[12px] border-0 px-3.5 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
                                selected
                                  ? "bg-[var(--sidebar-active)] text-[var(--sidebar-active-fg)]"
                                  : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]",
                              )}
                            >
                              <span className="font-serif text-[1.125rem] leading-none">
                                {word.term}
                              </span>
                              <span className="hidden font-sans text-[0.75rem] opacity-80 md:inline">
                                {word.partOfSpeech}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>

                    <div className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-6 sm:p-8">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="m-0 font-serif text-[clamp(1.75rem,3vw,2.25rem)] font-normal leading-none tracking-[-0.015em] text-[var(--foreground)]">
                          {activeWord.term}
                        </h3>
                        <span className="font-sans text-[0.8rem] italic text-[var(--muted-foreground)]">
                          {activeWord.partOfSpeech}
                        </span>
                      </div>

                      <p className="m-0 max-w-[46ch] font-sans text-[0.95rem] leading-[1.6] text-[var(--foreground)]">
                        {activeWord.definition}
                      </p>

                      <blockquote className="m-0 border-l-2 border-[var(--ns-accent)]/50 pl-4 font-serif text-[1.02rem] italic leading-[1.6] text-[var(--muted-foreground)]">
                        “{activeWord.contextQuote}”
                      </blockquote>
                    </div>
                  </div>

                  <div className="font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                    Keep words alongside the exact sentence where you met them.
                  </div>
                </motion.div>
              )}

              {activeTab === "shelf" && (
                <motion.div
                  key="panel-shelf"
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={
                    reducedMotion ? { duration: 0 } : { duration: 0.24, ease: NEO_SWISS_EASE }
                  }
                  className="flex flex-1 flex-col justify-between gap-6"
                >
                  <div className="flex items-baseline justify-between gap-3 font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                    <span>
                      <strong className="font-medium text-[var(--foreground)]">Library</strong>
                    </span>
                    <span className="tabular-nums">{PREVIEW_SHELF_BOOKS.length} books</span>
                  </div>

                  <ul className="m-0 grid list-none grid-cols-1 gap-1.5 p-0">
                    {PREVIEW_SHELF_BOOKS.map((book) => {
                      const selected = book.id === activeBookId;
                      return (
                        <li key={book.id}>
                          <button
                            type="button"
                            onClick={() => setActiveBookId(book.id)}
                            aria-pressed={selected}
                            className={cn(
                              "flex min-h-11 w-full cursor-pointer appearance-none flex-col gap-2.5 rounded-[14px] border-0 px-3 py-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-4",
                              selected
                                ? "bg-[var(--surface-soft)]"
                                : "bg-transparent hover:bg-[var(--surface-hover)]",
                            )}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-3.5 sm:gap-4">
                              <BookPoster title={book.title} />
                              <div className="min-w-0 flex-1">
                                <span
                                  className={cn(
                                    "block truncate font-serif text-[1.0625rem] leading-snug sm:text-[1.125rem]",
                                    selected
                                      ? "text-[var(--ns-accent)]"
                                      : "text-[var(--foreground)]",
                                  )}
                                >
                                  {book.title}
                                </span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-sans text-[0.8rem] text-[var(--muted-foreground)]">
                                  <span className="truncate">{book.author}</span>
                                  <span aria-hidden="true" className="opacity-45">
                                    ·
                                  </span>
                                  <span>{FORMAT_LABELS[book.format]}</span>
                                  {selected && (
                                    <span className="inline-flex items-center gap-2 text-[var(--ns-accent)]">
                                      <span
                                        aria-hidden="true"
                                        className="hidden opacity-45 sm:inline"
                                      >
                                        ·
                                      </span>
                                      <span>Currently reading</span>
                                    </span>
                                  )}
                                </span>
                              </div>
                            </div>

                            <div className="min-w-0 self-end sm:self-auto">
                              <DottedProgressBar
                                title={book.title}
                                progress={book.progress}
                                fileSizeBytes={book.fileSizeBytes}
                                format={book.format}
                                shelfScale={shelfScale}
                                animateFill={hasEntered}
                              />
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="font-sans text-[0.78rem] text-[var(--muted-foreground)]">
                    Bar length reflects each book’s length at a glance.
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>
      </motion.div>
    </section>
  );
}
