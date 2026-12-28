import type {
  ActivityStatsSummary,
  BookFormat,
  BookRecord,
  CatalogBookDto,
  DiscoverySuggestion,
  ReadingGoal,
} from "@lector/contracts";
import { READING_ESTIMATION_METHOD } from "@lector/domain";
import { CatalogBookCard } from "../catalog/CatalogBookCard.js";
import { isSafeHttpsUrl } from "../discover/discover-api.js";

export type HomeNavTarget = "library" | "annotations" | "vocabulary" | "activity";

export interface HomeViewProps {
  readonly books: readonly BookRecord[];
  readonly lastReadBook?: BookRecord | null;
  readonly lastReadProgress?: number | null;
  readonly summary?: ActivityStatsSummary | null;
  readonly goals?: ReadingGoal | null;
  readonly suggestions?: readonly DiscoverySuggestion[];
  readonly catalogSuggestions?: readonly CatalogBookDto[];
  readonly importingCatalogId?: string | null;
  readonly personalizedHome?: boolean;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onNavigate: (target: HomeNavTarget) => void;
  readonly onAddCatalogBook?: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

const MAX_RECENT_BOOKS = 5;

function formatMinutes(value: number): string {
  return `${Math.round(Math.max(0, value))}`;
}

export function HomeView(props: HomeViewProps) {
  const {
    books,
    lastReadBook = null,
    lastReadProgress = null,
    summary = null,
    goals = null,
    suggestions = [],
    catalogSuggestions = [],
    importingCatalogId = null,
    personalizedHome = true,
    onOpenBook,
    onNavigate,
    onAddCatalogBook,
  } = props;

  const recentBooks = books.slice(0, MAX_RECENT_BOOKS);
  const progressPercent =
    lastReadProgress !== null && Number.isFinite(lastReadProgress)
      ? Math.round(Math.min(1, Math.max(0, lastReadProgress)) * 100)
      : null;

  const hasActivity = summary !== null && summary.totalSessions > 0;
  const gp = summary?.goalProgress;

  return (
    <section aria-label="Home">
      <nav aria-label="Quick navigation">
        <button type="button" onClick={() => onNavigate("library")}>
          Library
        </button>
        <button type="button" onClick={() => onNavigate("annotations")}>
          Annotations
        </button>
        <button type="button" onClick={() => onNavigate("vocabulary")}>
          Vocabulary
        </button>
        <button type="button" onClick={() => onNavigate("activity")}>
          Activity
        </button>
      </nav>

      <section aria-label="Continue Reading">
        <h2>Continue Reading</h2>
        {lastReadBook ? (
          <div>
            <strong>{lastReadBook.title}</strong>
            {lastReadBook.authors.length > 0 && <span> — {lastReadBook.authors.join(", ")}</span>}
            {progressPercent !== null && <span> · {progressPercent}%</span>}
            <button type="button" onClick={() => onOpenBook(lastReadBook)}>
              Resume
            </button>
          </div>
        ) : (
          <p>No book in progress.</p>
        )}
      </section>

      <section aria-label="Recent Books">
        <h2>Recent Books</h2>
        {recentBooks.length === 0 ? (
          <p>No books in your library yet.</p>
        ) : (
          <ul>
            {recentBooks.map((book) => (
              <li key={book.publicId}>
                <strong>{book.title}</strong>
                {book.authors.length > 0 && <span> — {book.authors.join(", ")}</span>}
                <button type="button" onClick={() => onOpenBook(book)}>
                  Open
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Today and Week Activity">
        <h2>Activity &amp; Goals</h2>
        {!hasActivity ? (
          <p>
            No active reading recorded yet (measured via <code>{READING_ESTIMATION_METHOD}</code>).
          </p>
        ) : (
          <div>
            <dl>
              <div>
                <dt>Active days</dt>
                <dd>{summary.activeDays}</dd>
              </div>
              <div>
                <dt>Current streak</dt>
                <dd>{summary.currentStreakDays} days</dd>
              </div>
              {gp?.dailyMinutes && (
                <div>
                  <dt>Today (minutes)</dt>
                  <dd>
                    {formatMinutes(gp.dailyMinutes.actual)} / {gp.dailyMinutes.target} min
                  </dd>
                </div>
              )}
              {gp?.weeklyMinutes && (
                <div>
                  <dt>This week (minutes)</dt>
                  <dd>
                    {formatMinutes(gp.weeklyMinutes.actual)} / {gp.weeklyMinutes.target} min
                  </dd>
                </div>
              )}
              {gp?.dailyPages && (
                <div>
                  <dt>Today (pages)</dt>
                  <dd>
                    {gp.dailyPages.actual} / {gp.dailyPages.target} pages
                  </dd>
                </div>
              )}
              {gp?.weeklyPages && (
                <div>
                  <dt>This week (pages)</dt>
                  <dd>
                    {gp.weeklyPages.actual} / {gp.weeklyPages.target} pages
                  </dd>
                </div>
              )}
            </dl>
            {goals?.timezone && <p>Timezone: {goals.timezone}</p>}
          </div>
        )}
      </section>

      {personalizedHome !== false && catalogSuggestions.length > 0 ? (
        <section aria-label="Curated suggestions">
          <h2>Curated for you</h2>
          <div>
            {catalogSuggestions.map((book) => (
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
        <section aria-label="Curated suggestions">
          <h2>Curated for you</h2>
          <ul>
            {suggestions.map((item) => {
              const safeUrl = isSafeHttpsUrl(item.sourceUrl) ? item.sourceUrl : undefined;
              return (
                <li key={item.id}>
                  <strong>{item.title}</strong>
                  {item.authors.length > 0 && <span> — {item.authors.join(", ")}</span>}
                  <span>
                    {" "}
                    ({item.format}, {item.language})
                  </span>
                  {safeUrl && (
                    <>
                      {" "}
                      <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                        View source
                      </a>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
