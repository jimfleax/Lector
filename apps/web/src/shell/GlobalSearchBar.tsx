import type { AnnotationRecord, BookRecord, VocabularyEntry } from "@lector/contracts";
import { BookA, BookOpen, Highlighter, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AnnotationsApiClient } from "@/annotations/api.js";
import { useContextMenuActions } from "@/components/ui/context-menu.js";
import { Input } from "@/components/ui/input.js";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover.js";
import type { LibraryApiClient } from "@/library/api.js";
import type { AppTab } from "@/router.js";
import type { VocabularyApiClient } from "@/vocabulary/api.js";
import { SearchResultGroup } from "./SearchResultGroup.js";

export interface GlobalSearchBarProps {
  readonly libraryApi: LibraryApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly onOpenVocabularyEntry?: (entry: VocabularyEntry) => void;
  readonly onOpenAnnotation?: (annotation: AnnotationRecord) => void;
}

interface SearchResults {
  readonly books: readonly BookRecord[];
  readonly vocabulary: readonly VocabularyEntry[];
  readonly annotations: readonly AnnotationRecord[];
}

type FlatSearchItem =
  | { readonly kind: "book"; readonly id: string; readonly book: BookRecord }
  | { readonly kind: "vocabulary"; readonly id: string; readonly entry: VocabularyEntry }
  | { readonly kind: "annotation"; readonly id: string; readonly annotation: AnnotationRecord };

const EMPTY_RESULTS: SearchResults = {
  books: [],
  vocabulary: [],
  annotations: [],
};

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_LIMIT = 5;

function getAnnotationLabel(item: AnnotationRecord): string {
  return item.note ?? item.selectedText ?? "Saved note or highlight";
}

function formatPartialError(failedSources: readonly string[]): string {
  if (failedSources.length === 1) {
    return `Could not search ${failedSources[0]}. Showing available results.`;
  }
  return `Could not search ${failedSources.slice(0, -1).join(", ")} and ${failedSources[failedSources.length - 1]}. Showing available results.`;
}

export function GlobalSearchBar({
  libraryApi,
  vocabularyApi,
  annotationsApi,
  onOpenBook,
  onSelectTab,
  onOpenVocabularyEntry,
  onOpenAnnotation,
}: GlobalSearchBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults>(EMPTY_RESULTS);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [partialErrorMessage, setPartialErrorMessage] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const { openContextMenu } = useContextMenuActions();

  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const abortInFlight = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestIdRef.current += 1;
  }, []);

  const collapse = useCallback(() => {
    abortInFlight();
    setExpanded(false);
    setPopoverOpen(false);
    setQuery("");
    setResults(EMPTY_RESULTS);
    setLoading(false);
    setErrorMessage(null);
    setPartialErrorMessage(null);
    setHasSearched(false);
    setActiveIndex(-1);
  }, [abortInFlight]);

  const closePopover = useCallback(() => {
    setPopoverOpen(false);
    setActiveIndex(-1);
  }, []);

  const expand = useCallback(() => {
    setExpanded(true);
    if (query.trim().length > 0) {
      setPopoverOpen(true);
    }
  }, [query]);

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus();
    }
  }, [expanded]);

  useEffect(() => {
    return () => {
      abortInFlight();
    };
  }, [abortInFlight]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setExpanded(true);
        if (query.trim().length > 0) {
          setPopoverOpen(true);
        }
        return;
      }
      if (event.key === "Escape" && expanded) {
        event.preventDefault();
        collapse();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [collapse, expanded, query]);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      abortInFlight();
      setResults(EMPTY_RESULTS);
      setLoading(false);
      setErrorMessage(null);
      setPartialErrorMessage(null);
      setHasSearched(false);
      setPopoverOpen(false);
      setActiveIndex(-1);
      return;
    }

    abortInFlight();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestId = requestIdRef.current;
    setLoading(true);
    setErrorMessage(null);
    setPartialErrorMessage(null);
    setActiveIndex(-1);

    const timer = setTimeout(() => {
      if (controller.signal.aborted) {
        return;
      }
      void Promise.allSettled([
        libraryApi.listBooks({ q: trimmed, limit: SEARCH_LIMIT }),
        vocabularyApi.listVocabulary({ q: trimmed, limit: SEARCH_LIMIT }),
        annotationsApi.listAnnotations({ q: trimmed, limit: SEARCH_LIMIT }),
      ]).then(([booksRes, vocabRes, annotationsRes]) => {
        if (controller.signal.aborted || requestIdRef.current !== requestId) {
          return;
        }
        const failedSources: string[] = [];
        if (booksRes.status === "rejected") failedSources.push("books");
        if (vocabRes.status === "rejected") failedSources.push("vocabulary");
        if (annotationsRes.status === "rejected") failedSources.push("annotations");

        if (failedSources.length === 3) {
          setResults(EMPTY_RESULTS);
          setErrorMessage("Search isn't available right now. Please try again in a moment.");
          setPartialErrorMessage(null);
        } else {
          setResults({
            books: booksRes.status === "fulfilled" ? booksRes.value.items : [],
            vocabulary:
              vocabRes.status === "fulfilled"
                ? vocabRes.value.items.filter((entry) => entry.deletedAt == null)
                : [],
            annotations:
              annotationsRes.status === "fulfilled"
                ? annotationsRes.value.items.filter((item) => item.deletedAt == null)
                : [],
          });
          setErrorMessage(null);
          setPartialErrorMessage(
            failedSources.length > 0 ? formatPartialError(failedSources) : null,
          );
        }
        setHasSearched(true);
        setLoading(false);
      });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [abortInFlight, annotationsApi, expanded, libraryApi, query, vocabularyApi]);

  const flatItems = useMemo<FlatSearchItem[]>(() => {
    const items: FlatSearchItem[] = [];
    for (const book of results.books) {
      items.push({ kind: "book", id: `${listboxId}-book-${book.publicId}`, book });
    }
    for (const entry of results.vocabulary) {
      items.push({ kind: "vocabulary", id: `${listboxId}-vocab-${entry.publicId}`, entry });
    }
    for (const annotation of results.annotations) {
      items.push({
        kind: "annotation",
        id: `${listboxId}-annotation-${annotation.publicId}`,
        annotation,
      });
    }
    return items;
  }, [listboxId, results]);

  const selectBook = useCallback(
    (book: BookRecord) => {
      onOpenBook(book);
      collapse();
    },
    [collapse, onOpenBook],
  );

  const selectVocabularyEntry = useCallback(
    (entry: VocabularyEntry) => {
      if (onOpenVocabularyEntry) {
        onOpenVocabularyEntry(entry);
      } else {
        onSelectTab("vocabulary");
      }
      collapse();
    },
    [collapse, onOpenVocabularyEntry, onSelectTab],
  );

  const selectAnnotation = useCallback(
    (annotation: AnnotationRecord) => {
      if (onOpenAnnotation) {
        onOpenAnnotation(annotation);
      } else {
        onSelectTab("annotations");
      }
      collapse();
    },
    [collapse, onOpenAnnotation, onSelectTab],
  );

  const activateFlatItem = useCallback(
    (item: FlatSearchItem) => {
      if (item.kind === "book") {
        selectBook(item.book);
      } else if (item.kind === "vocabulary") {
        selectVocabularyEntry(item.entry);
      } else {
        selectAnnotation(item.annotation);
      }
    },
    [selectAnnotation, selectBook, selectVocabularyEntry],
  );

  const handleInputKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (flatItems.length === 0 || !popoverOpen) {
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? flatItems.length - 1 : prev - 1));
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        setActiveIndex(0);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        setActiveIndex(flatItems.length - 1);
        return;
      }
      if (event.key === "Enter" && activeIndex >= 0) {
        const selected = flatItems[activeIndex];
        if (selected) {
          event.preventDefault();
          activateFlatItem(selected);
        }
      }
    },
    [activateFlatItem, activeIndex, flatItems, popoverOpen],
  );

  const trimmedQuery = query.trim();
  const totalMatches = flatItems.length;
  const showPopover = expanded && popoverOpen && trimmedQuery.length > 0;
  const activeOptionId = activeIndex >= 0 ? flatItems[activeIndex]?.id : undefined;
  const liveStatus = loading
    ? "Searching…"
    : errorMessage
      ? ""
      : hasSearched && totalMatches === 0
        ? `No matches for ${trimmedQuery}.`
        : hasSearched
          ? `${totalMatches} ${totalMatches === 1 ? "result" : "results"} found.`
          : "";

  const vocabStartIndex = results.books.length;
  const annotationsStartIndex = results.books.length + results.vocabulary.length;

  return (
    <Popover
      open={showPopover}
      onOpenChange={(open) => {
        if (!open) {
          closePopover();
        }
      }}
    >
      <PopoverAnchor asChild>
        <div ref={containerRef} className="relative flex items-center justify-end">
          <AnimatePresence initial={false} mode="wait">
            {!expanded ? (
              <motion.button
                key="search-trigger"
                type="button"
                aria-label="Search"
                onClick={expand}
                initial={{ opacity: 0.7 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="touch-hit inline-flex size-9 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                <Search className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
              </motion.button>
            ) : (
              <motion.div
                key="search-expanded"
                initial={{ opacity: 0.4, scaleX: 0.75 }}
                animate={{ opacity: 1, scaleX: 1 }}
                exit={{ opacity: 0, scaleX: 0.8 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                style={{ transformOrigin: "right center" }}
                className="flex h-9 w-[min(320px,calc(100vw-7.5rem))] items-center gap-1.5 rounded-full bg-[var(--surface-soft)] px-2.5 focus-within:ring-2 focus-within:ring-[var(--ring)] sm:gap-2 sm:px-3"
              >
                <Search
                  className="size-[15px] shrink-0 text-[var(--muted-foreground)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <Input
                  ref={inputRef}
                  type="search"
                  role="combobox"
                  aria-expanded={showPopover}
                  aria-controls={showPopover ? listboxId : undefined}
                  aria-activedescendant={activeOptionId}
                  aria-autocomplete="list"
                  value={query}
                  onFocus={() => {
                    if (query.trim().length > 0) {
                      setPopoverOpen(true);
                    }
                  }}
                  onChange={(event) => {
                    const next = event.target.value;
                    setQuery(next);
                    setPopoverOpen(next.trim().length > 0);
                  }}
                  onKeyDown={handleInputKeyDown}
                  placeholder="Search books, notes, and words…"
                  aria-label="Search Lector"
                  className="h-auto w-full min-w-0 rounded-none border-0 bg-transparent p-0 text-[0.84rem] shadow-none hover:bg-transparent focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0"
                />
                <button
                  type="button"
                  aria-label="Close search"
                  onClick={collapse}
                  className="touch-hit inline-flex size-7 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  <X className="size-3.5" strokeWidth={2} aria-hidden="true" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </PopoverAnchor>

      <PopoverContent
        align="end"
        sideOffset={8}
        role="region"
        aria-label="Search results"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          const target = event.target as Node | null;
          if (target && containerRef.current?.contains(target)) {
            event.preventDefault();
          }
        }}
        className="w-[min(360px,calc(100vw-1.5rem))] overflow-hidden p-2 font-sans sm:w-[min(360px,calc(100vw-2rem))]"
      >
        <span className="sr-only" aria-live="polite">
          {liveStatus}
        </span>

        {loading && (
          <p className="m-0 px-2.5 py-3 text-[0.82rem] text-[var(--muted-foreground)]">
            Searching…
          </p>
        )}

        {!loading && errorMessage && (
          <p role="alert" className="m-0 px-2.5 py-3 text-[0.82rem] text-[var(--destructive)]">
            {errorMessage}
          </p>
        )}

        {!loading && !errorMessage && partialErrorMessage && (
          <p
            role="alert"
            className="m-0 mb-1.5 rounded-[9px] bg-[var(--warning-soft)] px-2.5 py-2 text-[0.78rem] text-[var(--warning)]"
          >
            {partialErrorMessage}
          </p>
        )}

        {!loading && !errorMessage && hasSearched && totalMatches === 0 && (
          <p className="m-0 px-2.5 py-3 text-[0.82rem] text-[var(--muted-foreground)]">
            No matches for “{trimmedQuery}”.
          </p>
        )}

        {!loading && !errorMessage && totalMatches > 0 && (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Search results"
            className="flex max-h-[min(340px,50dvh)] flex-col gap-2 overflow-y-auto"
          >
            <SearchResultGroup
              heading="Books"
              items={results.books}
              startIndex={0}
              activeIndex={activeIndex}
              getKey={(book) => book.publicId}
              getId={(book) => `${listboxId}-book-${book.publicId}`}
              getPrimary={(book) => book.title}
              getSecondary={(book) => (book.authors.length > 0 ? book.authors.join(", ") : null)}
              getCopyLabel={() => "Copy title"}
              getCopyText={(book) => book.title}
              getOpenId={(book) => `search-open-book-${book.publicId}`}
              getCopyId={(book) => `search-copy-book-${book.publicId}`}
              renderIcon={() => (
                <BookOpen
                  className="size-4 shrink-0 text-[var(--ns-accent)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
              onSelect={selectBook}
              onHoverIndex={setActiveIndex}
              onOpenContextMenu={openContextMenu}
            />

            <SearchResultGroup
              heading="Vocabulary"
              items={results.vocabulary}
              startIndex={vocabStartIndex}
              activeIndex={activeIndex}
              getKey={(entry) => entry.publicId}
              getId={(entry) => `${listboxId}-vocab-${entry.publicId}`}
              getPrimary={(entry) => entry.term}
              getSecondary={(entry) => entry.aiDefinition}
              getCopyLabel={() => "Copy term"}
              getCopyText={(entry) => entry.term}
              getOpenId={(entry) => `search-open-vocab-${entry.publicId}`}
              getCopyId={(entry) => `search-copy-vocab-${entry.publicId}`}
              renderIcon={() => (
                <BookA
                  className="size-4 shrink-0 text-[var(--muted-foreground)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
              onSelect={selectVocabularyEntry}
              onHoverIndex={setActiveIndex}
              onOpenContextMenu={openContextMenu}
            />

            <SearchResultGroup
              heading="Annotations"
              items={results.annotations}
              startIndex={annotationsStartIndex}
              activeIndex={activeIndex}
              getKey={(item) => item.publicId}
              getId={(item) => `${listboxId}-annotation-${item.publicId}`}
              getPrimary={getAnnotationLabel}
              getCopyLabel={() => "Copy label"}
              getCopyText={getAnnotationLabel}
              getOpenId={(item) => `search-open-annotation-${item.publicId}`}
              getCopyId={(item) => `search-copy-annotation-${item.publicId}`}
              renderIcon={() => (
                <Highlighter
                  className="size-4 shrink-0 text-[var(--muted-foreground)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
              onSelect={selectAnnotation}
              onHoverIndex={setActiveIndex}
              onOpenContextMenu={openContextMenu}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
