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
import { ArrowRight, ArrowUpRight, BookOpen, Copy, Library } from "lucide-react";
import { motion } from "motion/react";
import { CatalogBookCard } from "../catalog/CatalogBookCard.js";
import { resolveSuggestionCoverUrl } from "../catalog/cover-url.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { isSafeHttpsUrl } from "../discover/discover-api.js";
import { BookPoster } from "./BookPoster.js";
import { DailyDigestCard } from "./DailyDigestCard.js";
import { DottedProgressBar } from "./DottedProgressBar.js";
import { ReadingQuote } from "./ReadingQuote.js";
import { shouldShowDailyDigest } from "./daily-digest.js";
import {
  computeHomeMetrics,
  computeShelfLengthScale,
  extractFirstName,
  getEmptyReadingPrompt,
  getGreetingPeriod,
  sortBooksForHome,
} from "./home-helpers.js";

export type HomeNavTarget = "library" | "annotations" | "vocabulary" | "activity" | "discover";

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

  const { openContextMenu } = useContextMenu();
  const sortedBooks = sortBooksForHome(books);
  const visibleBooks = sortedBooks.slice(0, MAX_HOME_BOOKS);
  const shelfScale = computeShelfLengthScale(visibleBooks);
  const greetingPeriod = getGreetingPeriod(now);
  const greetingPrefix =
    greetingPeriod === "morning"
      ? "Good morning"
      : greetingPeriod === "afternoon"
        ? "Good afternoon"
        : "Good evening";
  const firstName = extractFirstName(userName);
  const emptyPrompt = getEmptyReadingPrompt(now);
  const metrics = computeHomeMetrics({
    booksCount: books.length,
    booksHasMore,
    summary,
    vocabEntries,
    vocabHasMore,
    ...(goals?.timezone ? { timeZone: goals.timezone } : {}),
    ...(now !== undefined ? { now } : {}),
  });

  const showDailyDigest = shouldShowDailyDigest(highlights, vocabEntries);
  const resolvedBookTitlesById: Record<string, string> = {};
  const resolvedBookAuthorsById: Record<string, string> = {};
  for (const book of books) {
    resolvedBookTitlesById[book.publicId] = book.title;
    if (book.authors.length > 0) {
      resolvedBookAuthorsById[book.publicId] = book.authors.join(", ");
    }
  }
  if (bookTitlesById) {
    Object.assign(resolvedBookTitlesById, bookTitlesById);
  }
  if (bookAuthorsById) {
    Object.assign(resolvedBookAuthorsById, bookAuthorsById);
  }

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
          {suggestions.slice(0, MAX_HOME_SUGGESTIONS).map((item) => {
            const safeUrl = isSafeHttpsUrl(item.sourceUrl) ? item.sourceUrl : undefined;
            return (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] px-2 py-2 font-sans text-[0.86rem] transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:flex-nowrap sm:gap-4 sm:px-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-3.5">
                  <BookPoster
                    title={item.title}
                    coverUrl={resolveSuggestionCoverUrl(item)}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <span
                      data-selectable="true"
                      className="block select-text truncate text-[1rem] leading-snug text-[var(--foreground)]"
                      style={{ fontFamily: "var(--font-serif)" }}
                    >
                      {item.title}
                    </span>
                    {item.authors.length > 0 && (
                      <span
                        data-selectable="true"
                        className="mt-0.5 block select-text truncate text-[0.78rem] text-[var(--muted-foreground)]"
                      >
                        {item.authors.join(", ")}
                      </span>
                    )}
                  </div>
                </div>
                {safeUrl && (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[0.78rem] text-[var(--ns-accent)] no-underline hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  >
                    <span>View source</span>
                    <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </a>
                )}
              </li>
            );
          })}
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
                  <em
                    className="lector-squiggle-title select-text font-normal italic"
                    data-selectable="true"
                  >
                    {lastReadBook.title}
                  </em>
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
            onClick={() => onNavigate("library")}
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
            {[0, 1, 2].map((index) => (
              <div
                key={index}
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
              const titleAndAuthor =
                book.authors.length > 0 ? `${book.title} — ${book.authors.join(", ")}` : book.title;
              const menuItems: ContextMenuItemDef[] = [
                {
                  kind: "action",
                  id: `home-open-${book.publicId}`,
                  label: "Open",
                  icon: <BookOpen className="size-4" strokeWidth={1.75} />,
                  onSelect: () => onOpenBook(book),
                },
                {
                  kind: "action",
                  id: `home-copy-${book.publicId}`,
                  label: "Copy title & author",
                  icon: <Copy className="size-4" strokeWidth={1.75} />,
                  onSelect: () => {
                    void copyTextToClipboard(titleAndAuthor);
                  },
                },
                {
                  kind: "action",
                  id: `home-library-${book.publicId}`,
                  label: "Go to Library",
                  icon: <Library className="size-4" strokeWidth={1.75} />,
                  onSelect: () => onNavigate("library"),
                },
              ];
              return (
                <li
                  key={book.publicId}
                  onContextMenu={(event) =>
                    openContextMenu(event, { items: menuItems, label: book.title })
                  }
                >
                  <button
                    type="button"
                    onClick={() => onOpenBook(book)}
                    className="flex w-full cursor-pointer appearance-none flex-col gap-2.5 rounded-[12px] border-0 bg-transparent px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:rounded-[14px] sm:px-3.5 sm:py-3.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                      <BookPoster
                        title={book.title}
                        coverUrl={coversById?.[book.publicId] ?? null}
                      />
                      <div className="min-w-0 flex-1">
                        <span
                          data-selectable="true"
                          className="block select-text truncate text-[1rem] leading-snug text-[var(--foreground)] sm:text-[1.1rem]"
                          style={{ fontFamily: "var(--font-serif)" }}
                        >
                          {book.title}
                        </span>
                        {book.authors.length > 0 && (
                          <span
                            data-selectable="true"
                            className="mt-0.5 block select-text truncate font-sans text-[0.8rem] text-[var(--muted-foreground)]"
                          >
                            {book.authors.join(", ")}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 self-end sm:self-auto">
                      <DottedProgressBar
                        title={book.title}
                        progress={progress}
                        fileSizeBytes={book.fileSizeBytes}
                        format={book.format}
                        shelfScale={shelfScale}
                      />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {(sortedBooks.length > MAX_HOME_BOOKS || booksHasMore) && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => onNavigate("library")}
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
