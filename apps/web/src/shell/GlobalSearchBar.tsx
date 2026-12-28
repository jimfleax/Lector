import type { AnnotationRecord, BookRecord, VocabularyEntry } from "@lector/contracts";
import { BookA, BookOpen, Highlighter, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnnotationsApiClient } from "@/annotations/api.js";
import type { LibraryApiClient } from "@/library/api.js";
import type { AppTab } from "@/router.js";
import type { VocabularyApiClient } from "@/vocabulary/api.js";

export interface GlobalSearchBarProps {
  readonly libraryApi: LibraryApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onSelectTab: (tab: AppTab) => void;
}

interface SearchResults {
  readonly books: readonly BookRecord[];
  readonly vocabulary: readonly VocabularyEntry[];
  readonly annotations: readonly AnnotationRecord[];
}

const EMPTY_RESULTS: SearchResults = {
  books: [],
  vocabulary: [],
  annotations: [],
};

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_LIMIT = 5;

export function GlobalSearchBar({
  libraryApi,
  vocabularyApi,
  annotationsApi,
  onOpenBook,
  onSelectTab,
}: GlobalSearchBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults>(EMPTY_RESULTS);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef(0);

  const collapse = useCallback(() => {
    setExpanded(false);
    setQuery("");
    setResults(EMPTY_RESULTS);
    setLoading(false);
    setErrorMessage(null);
    setHasSearched(false);
    requestIdRef.current += 1;
  }, []);

  const expand = useCallback(() => {
    setExpanded(true);
  }, []);

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus();
    }
  }, [expanded]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setExpanded(true);
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
      if (event.key === "Escape" && expanded) {
        event.preventDefault();
        collapse();
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (
        expanded &&
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        collapse();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [collapse, expanded]);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      setResults(EMPTY_RESULTS);
      setLoading(false);
      setErrorMessage(null);
      setHasSearched(false);
      requestIdRef.current += 1;
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setErrorMessage(null);

    const timer = setTimeout(() => {
      void Promise.allSettled([
        libraryApi.listBooks({ q: trimmed, limit: SEARCH_LIMIT }),
        vocabularyApi.listVocabulary({ q: trimmed, limit: SEARCH_LIMIT }),
        annotationsApi.listAnnotations({ q: trimmed, limit: SEARCH_LIMIT }),
      ]).then(([booksRes, vocabRes, annotationsRes]) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        const anyFailed =
          booksRes.status === "rejected" &&
          vocabRes.status === "rejected" &&
          annotationsRes.status === "rejected";
        if (anyFailed) {
          setResults(EMPTY_RESULTS);
          setErrorMessage("Search is unavailable right now.");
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
        }
        setHasSearched(true);
        setLoading(false);
      });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [annotationsApi, expanded, libraryApi, query, vocabularyApi]);

  const trimmedQuery = query.trim();
  const totalMatches =
    results.books.length + results.vocabulary.length + results.annotations.length;
  const showPopover = expanded && trimmedQuery.length > 0;

  return (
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
            className="inline-flex size-9 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            <Search className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
          </motion.button>
        ) : (
          <motion.div
            key="search-expanded"
            initial={{ width: 40, opacity: 0.6 }}
            animate={{ width: "min(320px, calc(100vw - 6.75rem))", opacity: 1 }}
            exit={{ width: 40, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="flex h-9 items-center gap-2 rounded-full bg-[var(--surface-soft)] px-3 focus-within:ring-2 focus-within:ring-[var(--ring)]"
          >
            <Search
              className="size-[15px] shrink-0 text-[var(--muted-foreground)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search books, notes, vocab…"
              aria-label="Search Lector"
              className="w-full min-w-0 appearance-none border-0 bg-transparent p-0 font-sans text-[0.84rem] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              aria-label="Close search"
              onClick={collapse}
              className="inline-flex size-5 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              <X className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showPopover && (
          <motion.div
            key="search-popover"
            role="region"
            aria-label="Search results"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="lector-popover-surface absolute top-11 right-0 z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-[14px] p-2 font-sans"
          >
            {loading && (
              <p className="m-0 px-2.5 py-3 text-[0.82rem] text-[var(--muted-foreground)]">
                Searching…
              </p>
            )}

            {!loading && errorMessage && (
              <p
                role="alert"
                className="m-0 px-2.5 py-3 text-[0.82rem] text-[#b91c1c] dark:text-[#fca5a5]"
              >
                {errorMessage}
              </p>
            )}

            {!loading && !errorMessage && hasSearched && totalMatches === 0 && (
              <p className="m-0 px-2.5 py-3 text-[0.82rem] text-[var(--muted-foreground)]">
                No matches for “{trimmedQuery}”.
              </p>
            )}

            {!loading && !errorMessage && totalMatches > 0 && (
              <div className="flex max-h-[340px] flex-col gap-2 overflow-y-auto">
                {results.books.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <span className="px-2.5 pt-1 text-[0.72rem] font-medium text-[var(--muted-foreground)]">
                      Books
                    </span>
                    {results.books.map((book) => (
                      <button
                        key={book.publicId}
                        type="button"
                        onClick={() => {
                          onOpenBook(book);
                          collapse();
                        }}
                        className="flex w-full cursor-pointer appearance-none items-center gap-2.5 rounded-[9px] border-0 bg-transparent px-2.5 py-2 text-left font-sans text-[0.84rem] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                      >
                        <BookOpen
                          className="size-4 shrink-0 text-[var(--ns-accent)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{book.title}</span>
                          {book.authors.length > 0 && (
                            <span className="block truncate text-[0.75rem] text-[var(--muted-foreground)]">
                              {book.authors.join(", ")}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {results.vocabulary.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <span className="px-2.5 pt-1 text-[0.72rem] font-medium text-[var(--muted-foreground)]">
                      Vocabulary
                    </span>
                    {results.vocabulary.map((entry) => (
                      <button
                        key={entry.publicId}
                        type="button"
                        onClick={() => {
                          onSelectTab("vocabulary");
                          collapse();
                        }}
                        className="flex w-full cursor-pointer appearance-none items-center gap-2.5 rounded-[9px] border-0 bg-transparent px-2.5 py-2 text-left font-sans text-[0.84rem] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                      >
                        <BookA
                          className="size-4 shrink-0 text-[var(--muted-foreground)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{entry.term}</span>
                          {entry.aiDefinition && (
                            <span className="block truncate text-[0.75rem] text-[var(--muted-foreground)]">
                              {entry.aiDefinition}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {results.annotations.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <span className="px-2.5 pt-1 text-[0.72rem] font-medium text-[var(--muted-foreground)]">
                      Annotations
                    </span>
                    {results.annotations.map((item) => (
                      <button
                        key={item.publicId}
                        type="button"
                        onClick={() => {
                          onSelectTab("annotations");
                          collapse();
                        }}
                        className="flex w-full cursor-pointer appearance-none items-center gap-2.5 rounded-[9px] border-0 bg-transparent px-2.5 py-2 text-left font-sans text-[0.84rem] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                      >
                        <Highlighter
                          className="size-4 shrink-0 text-[var(--muted-foreground)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {item.note ?? item.selectedText ?? "Saved annotation"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
