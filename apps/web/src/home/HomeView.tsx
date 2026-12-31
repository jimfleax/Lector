import type {
  ActivityStatsSummary,
  AnnotationRecord,
  BookFormat,
  BookRecord,
  CatalogBookDto,
  DiscoverySuggestion,
  ReadingGoal,
  VocabularyEntry,
} from "@lector/contracts";
import { ArrowRight, ArrowUpRight, Library } from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useMemo } from "react";
import { CatalogBookCard } from "../catalog/CatalogBookCard.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { DailyDigestCard } from "./DailyDigestCard.js";
import { HomeBookRow } from "./HomeBookRow.js";
import { ReadingQuote } from "./ReadingQuote.js";
import { SuggestionBookCard } from "./SuggestionBookCard.js";
import { shouldShowDailyDigest } from "./daily-digest.js";
import {
  computeHomeMetrics,
  computeShelfLengthScale,
  extractFirstName,
  getEmptyReadingPrompt,
  getGreetingPrefix,
  sortBooksForHome,
} from "./home-helpers.js";

export type HomeNavTarget = "library" | "annotations" | "vocabulary" | "progress" | "discover";

export interface HomeViewProps {
  readonly books: readonly BookRecord[];
  readonly lastReadBook?: BookRecord | null;
  readonly lastReadProgress?: number | null;
  readonly bookProgressById?: Readonly<Record<string, number | null>>;
  readonly coversById?: Readonly<Record<string, string>>;
  readonly summary?: ActivityStatsSummary | null;
  readonly goals?: ReadingGoal | null;
  readonly vocabEntries?: readonly VocabularyEntry[];
  readonly vocabHasMore?: boolean;
  readonly highlights?: readonly AnnotationRecord[];
  readonly bookTitlesById?: Readonly<Record<string, string>>;
  readonly bookAuthorsById?: Readonly<Record<string, string>>;
  readonly booksHasMore?: boolean;
  readonly suggestions?: readonly DiscoverySuggestion[];
  readonly catalogSuggestions?: readonly CatalogBookDto[];
  readonly loadingBooks?: boolean;
  readonly loadingSuggestions?: boolean;
  readonly booksError?: string | null;
  readonly suggestionsError?: string | null;
  readonly importingCatalogId?: string | null;
  readonly personalizedHome?: boolean;
  readonly userName?: string | null;
  readonly now?: Date;
  readonly quoteAutoLoad?: boolean;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onNavigate: (target: HomeNavTarget) => void;
  readonly onAddCatalogBook?: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
  readonly onOpenHighlight?: (annotation: AnnotationRecord) => void;
  readonly onShareQuote?: (quote: { text: string; bookTitle?: string; author?: string }) => void;
}

const MAX_HOME_BOOKS = 6;
const MAX_HOME_SUGGESTIONS = 6;
const BOOK_SKELETON_KEYS = ["b0", "b1", "b2"] as const;
const SUGGESTION_SKELETON_KEYS = ["s0", "s1", "s2", "s3", "s4", "s5"] as const;

export function HomeView(props: HomeViewProps) {
  const {
    books,
    lastReadBook = null,
    lastReadProgress = null,
    bookProgressById,
    coversById,
    summary = null,
    goals = null,
    vocabEntries = [],
    vocabHasMore = false,
    highlights = [],
    bookTitlesById,
    bookAuthorsById,
    booksHasMore = false,
    suggestions = [],
    catalogSuggestions = [],
    loadingBooks = false,
    loadingSuggestions = false,
    booksError = null,
    suggestionsError = null,
    importingCatalogId = null,
    personalizedHome = true,
    userName = null,
    now,
    quoteAutoLoad = true,
    onOpenBook,
    onNavigate,
    onAddCatalogBook,
    onOpenHighlight,
    onShareQuote,
  } = props;

  const sortedBooks = useMemo(() => sortBooksForHome(books), [books]);
  const visibleBooks = useMemo(() => sortedBooks.slice(0, MAX_HOME_BOOKS), [sortedBooks]);
  const shelfScale = useMemo(() => computeShelfLengthScale(visibleBooks), [visibleBooks]);
  const greetingPrefix = getGreetingPrefix(now);
  const firstName = extractFirstName(userName);
  const emptyPrompt = getEmptyReadingPrompt(now);
  const metrics = useMemo(
    () =>
      computeHomeMetrics({
        booksCount: books.length,
        booksHasMore,
        summary,
        vocabEntries,
        vocabHasMore,
        ...(goals?.timezone ? { timeZone: goals.timezone } : {}),
        ...(now !== undefined ? { now } : {}),
      }),
    [books.length, booksHasMore, goals?.timezone, now, summary, vocabEntries, vocabHasMore],
  );

  const showDailyDigest = useMemo(
    () => shouldShowDailyDigest(highlights, vocabEntries),
    [highlights, vocabEntries],
  );

  const { resolvedBookTitlesById, resolvedBookAuthorsById } = useMemo(() => {
    const titles: Record<string, string> = {};
    const authors: Record<string, string> = {};
    for (const book of books) {
      titles[book.publicId] = book.title;
      if (book.authors.length > 0) {
        authors[book.publicId] = book.authors.join(", ");
      }
    }
    if (bookTitlesById) {
      Object.assign(titles, bookTitlesById);
    }
    if (bookAuthorsById) {
      Object.assign(authors, bookAuthorsById);
    }
    return { resolvedBookTitlesById: titles, resolvedBookAuthorsById: authors };
  }, [bookAuthorsById, bookTitlesById, books]);

  const handleGoToLibrary = useCallback(() => {
    onNavigate("library");
  }, [onNavigate]);

  const curatedSection =
    personalizedHome !== false && catalogSuggestions.length > 0 ? (
      <section
        aria-label="Curated suggestions"
        className="flex flex-col gap-3 px-0 sm:gap-4 sm:px-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:gap-3">
          <h3 className="m-0 font-sans text-[0.84rem] font-medium text-[var(--muted-foreground)]">
            Curated for you
          </h3>
          {catalogSuggestions.length > MAX_HOME_SUGGESTIONS && (
            <button
              type="button"
              onClick={() => onNavigate("discover")}
              className="cursor-pointer appearance-none border-0 bg-transparent p-0 font-sans text-[0.78rem] text-[var(--muted-foreground)] transition-colors hover:text-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              See all
            </button>
          )}
        </div>
        <div
          className={
            showDailyDigest
              ? "grid grid-cols-1 gap-2.5 sm:gap-3"
              : "grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-2"
          }
        >
          {catalogSuggestions.slice(0, MAX_HOME_SUGGESTIONS).map((book) => (
            <CatalogBookCard
              key={book.catalogId}
              book={book}
              importing={importingCatalogId === book.catalogId}
              onAddToLibrary={onAddCatalogBook ?? (() => undefined)}
            />
          ))}
        </div>
      </section>
    ) : personalizedHome !== false && suggestions.length > 0 ? (
      <section
        aria-label="Curated suggestions"
        className="flex flex-col gap-3 px-0 sm:gap-4 sm:px-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:gap-3">
          <h3 className="m-0 font-sans text-[0.84rem] font-medium text-[var(--muted-foreground)]">
            Curated for you
          </h3>
          {suggestions.length > MAX_HOME_SUGGESTIONS && (
            <button
              type="button"
              onClick={() => onNavigate("discover")}
              className="cursor-pointer appearance-none border-0 bg-transparent p-0 font-sans text-[0.78rem] text-[var(--muted-foreground)] transition-colors hover:text-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              See all
            </button>
          )}
        </div>
        <ul
          className={
            showDailyDigest
              ? "m-0 grid list-none grid-cols-1 gap-1.5 p-0"
              : "m-0 grid list-none grid-cols-1 gap-1.5 p-0 2xl:grid-cols-2"
          }
        >
          {suggestions.slice(0, MAX_HOME_SUGGESTIONS).map((item) => (
            <li key={item.id}>
              <SuggestionBookCard item={item} variant="compact" idPrefix="home-suggestion" />
            </li>
          ))}
        </ul>
      </section>
    ) : personalizedHome !== false && loadingSuggestions ? (
      <section
        aria-label="Curated suggestions"
        aria-busy="true"
        className="flex flex-col gap-3 px-0 sm:gap-4 sm:px-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:gap-3">
          <h3 className="m-0 font-sans text-[0.84rem] font-medium text-[var(--muted-foreground)]">
            Curated for you
          </h3>
        </div>
        <div
          className={
            showDailyDigest
              ? "grid grid-cols-1 gap-2.5 sm:gap-3"
              : "grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-2"
          }
        >
          {SUGGESTION_SKELETON_KEYS.map((skeletonKey) => (
            <div
              key={skeletonKey}
              className="flex h-full flex-col gap-3 rounded-[14px] bg-[var(--surface-soft)] px-3 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-5 sm:px-4 sm:py-4"
            >
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <Skeleton className="h-[72px] w-[50px] shrink-0 rounded-[8px]" />
                <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                  <Skeleton className="h-5 w-40 max-w-[80%]" />
                  <Skeleton className="h-3.5 w-28 max-w-[60%]" />
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <Skeleton className="h-5 w-16 rounded-full" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                </div>
              </div>
              <Skeleton className="h-8 w-28 shrink-0 rounded-[12px]" />
            </div>
          ))}
        </div>
      </section>
    ) : personalizedHome !== false && suggestionsError ? (
      <section
        aria-label="Curated suggestions"
        className="flex flex-col gap-3 px-0 sm:gap-4 sm:px-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:gap-3">
          <h3 className="m-0 font-sans text-[0.84rem] font-medium text-[var(--muted-foreground)]">
            Curated for you
          </h3>
        </div>
        <p
          role="alert"
          className="m-0 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          {suggestionsError}
        </p>
      </section>
    ) : null;

  const dailyDigestCard = showDailyDigest ? (
    <DailyDigestCard
      highlights={highlights}
      vocabEntries={vocabEntries}
      bookTitlesById={resolvedBookTitlesById}
      bookAuthorsById={resolvedBookAuthorsById}
      {...(now !== undefined ? { now } : {})}
      {...(onOpenHighlight ? { onOpenHighlight } : {})}
      {...(onShareQuote ? { onShareQuote } : {})}
      onNavigateAnnotations={() => onNavigate("annotations")}
      onNavigateVocabulary={() => onNavigate("vocabulary")}
    />
  ) : null;

  return (
    <section
      aria-label="Home"
      className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 py-1 sm:gap-12 sm:py-4"
    >
      <motion.header
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between md:gap-12"
      >
        <div className="min-w-0 flex-1">
          <p
            className="m-0 text-[clamp(1.0625rem,3.2vw,1.25rem)] font-normal leading-snug tracking-[-0.01em] text-[var(--muted-foreground)] sm:text-[clamp(1.25rem,1.8vw,1.5rem)]"
            style={{
              fontFamily: "var(--font-display)",
            }}
          >
            {firstName ? (
              <>
                {greetingPrefix},{" "}
                <span className="italic" style={{ color: "var(--ns-accent)" }}>
                  {firstName}
                </span>
                !
              </>
            ) : (
              `${greetingPrefix}!`
            )}
          </p>

          {lastReadBook ? (
            <h2
              className="m-0 mt-2.5 max-w-full text-[clamp(1.375rem,5.2vw,2rem)] font-normal leading-[1.18] tracking-[-0.02em] text-[var(--foreground)] sm:mt-6 sm:text-[clamp(2rem,3.3vw,2.75rem)] sm:leading-[1.08]"
              style={{
                fontFamily: "var(--font-display)",
              }}
            >
              <button
                type="button"
                onClick={() => onOpenBook(lastReadBook)}
                className="group inline-flex max-w-full cursor-pointer appearance-none items-baseline gap-2 border-0 bg-transparent p-0 text-left font-normal leading-[1.18] tracking-[-0.02em] text-[var(--foreground)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ring)] sm:gap-2.5 sm:leading-[1.08]"
                style={{
                  fontFamily: "inherit",
                  fontSize: "inherit",
                }}
              >
                <span className="min-w-0 break-words">
                  Continue reading{" "}
                  <em className="lector-squiggle-title font-normal italic">{lastReadBook.title}</em>
                  ?
                </span>
                <ArrowRight
                  className="size-4 shrink-0 self-center text-[var(--ns-accent)] transition-transform duration-150 group-hover:translate-x-0.5 sm:size-5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            </h2>
          ) : (
            <h2
              className="m-0 mt-2.5 max-w-full break-words text-[clamp(1.375rem,5.2vw,2rem)] font-normal leading-[1.18] tracking-[-0.02em] text-[var(--foreground)] sm:mt-6 sm:text-[clamp(2rem,3.3vw,2.75rem)] sm:leading-[1.08]"
              style={{
                fontFamily: "var(--font-display)",
              }}
            >
              {emptyPrompt}
            </h2>
          )}
        </div>

        {metrics.length > 0 && (
          <aside
            aria-label="Reading metrics"
            className="flex shrink-0 flex-row flex-wrap gap-x-4 gap-y-1.5 font-sans text-[0.78rem] sm:gap-x-6 sm:gap-y-2 sm:text-[0.84rem] md:flex-col md:items-end md:gap-2 md:pt-2 md:text-right"
          >
            {metrics.map((metric) => (
              <div key={metric.id} className="whitespace-nowrap">
                <span className="font-medium text-[var(--foreground)] tabular-nums">
                  {metric.value}
                </span>{" "}
                <span className="text-[var(--muted-foreground)]">{metric.label}</span>
              </div>
            ))}
          </aside>
        )}
      </motion.header>

      <motion.section
        aria-label="Library"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
        className="lector-library-card flex flex-col gap-3.5 rounded-[16px] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
      >
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleGoToLibrary}
            className="inline-flex cursor-pointer appearance-none items-center gap-2 border-0 bg-transparent p-0 font-sans text-[0.84rem] font-medium tracking-[0.01em] text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ring)]"
          >
            <Library className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>Library</span>
            <ArrowUpRight
              className="lector-library-arrow size-3.5 shrink-0 text-[var(--ns-accent)]"
              strokeWidth={2}
              aria-hidden="true"
            />
          </button>
        </div>

        {visibleBooks.length === 0 && loadingBooks ? (
          <div className="grid grid-cols-1 gap-2 2xl:grid-cols-2" aria-busy="true">
            {BOOK_SKELETON_KEYS.map((key) => (
              <div
                key={key}
                className="flex flex-col gap-2.5 rounded-[12px] px-2.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:rounded-[14px] sm:px-3.5 sm:py-3.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                  <Skeleton className="h-[56px] w-[40px] shrink-0 rounded-[6px]" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-4 w-44 max-w-[70%]" />
                    <Skeleton className="h-3 w-28 max-w-[45%]" />
                  </div>
                </div>
                <Skeleton className="hidden h-2.5 w-24 rounded-full sm:block" />
              </div>
            ))}
          </div>
        ) : visibleBooks.length === 0 && booksError ? (
          <p
            role="alert"
            className="m-0 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            {booksError}
          </p>
        ) : visibleBooks.length === 0 ? (
          <p className="m-0 px-1 py-6 font-sans text-[0.9rem] text-[var(--muted-foreground)]">
            No books on your shelf yet.
          </p>
        ) : (
          <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 2xl:grid-cols-2">
            {visibleBooks.map((book) => {
              const progress =
                bookProgressById?.[book.publicId] ??
                (lastReadBook?.publicId === book.publicId ? lastReadProgress : null);
              return (
                <HomeBookRow
                  key={book.publicId}
                  book={book}
                  coverUrl={coversById?.[book.publicId] ?? null}
                  progress={progress}
                  shelfScale={shelfScale}
                  onOpenBook={onOpenBook}
                  onGoToLibrary={handleGoToLibrary}
                />
              );
            })}
          </ul>
        )}

        {(sortedBooks.length > MAX_HOME_BOOKS || booksHasMore) && (
          <div className="pt-1">
            <button
              type="button"
              onClick={handleGoToLibrary}
              className="cursor-pointer appearance-none border-0 bg-transparent px-2.5 py-1 font-sans text-[0.8rem] text-[var(--muted-foreground)] transition-colors hover:text-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              View all {books.length}
              {booksHasMore ? "+" : ""} books
            </button>
          </div>
        )}
      </motion.section>

      {showDailyDigest ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
          {curatedSection}
          {dailyDigestCard}
        </div>
      ) : (
        curatedSection
      )}

      <ReadingQuote autoLoad={quoteAutoLoad} {...(now !== undefined ? { now } : {})} />
    </section>
  );
}
