import type { ActivityStatsSummary, BookRecord, GoalProgressItem } from "@lector/contracts";
import { SPEED_CALIBRATED_MIN_SAMPLES } from "@lector/reader-core";
import { BarChart3, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { CountUp, Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Progress } from "../components/ui/progress.js";
import { Skeleton } from "../components/ui/skeleton.js";
import {
  readAllBookReadingSpeeds,
  readGlobalReadingSpeedWpm,
} from "../reader/reading-speed-store.js";
import { BookBreakdownCard } from "./BookBreakdownCard.js";
import { DailyRhythmCard } from "./DailyRhythmCard.js";
import { EmptyProgressIllustration } from "./EmptyProgressIllustration.js";
import { FormatBreakdownCard } from "./FormatBreakdownCard.js";
import { type BookReadingSpeedEntry, ReadingSpeedCard } from "./ReadingSpeedCard.js";
import { RecentSittingsCard } from "./RecentSittingsCard.js";
import type { ActivityApiClient } from "./api.js";
import {
  type DailyChartMetric,
  buildBookMetaMap,
  formatDurationMs,
  resolveVisibleSittings,
} from "./progress-helpers.js";
import { type UseActivityResult, useActivity } from "./useActivity.js";

export { formatDurationMs };

export interface ActivityViewProps {
  readonly api: ActivityApiClient;
  readonly autoLoad?: boolean;
  /** Optional externally-managed hook result for tests or custom shells. */
  readonly activity?: UseActivityResult;
  /** Optional account ID for reading locally cached speed snapshots. */
  readonly accountId?: string | null | undefined;
  /** Optional synced global reading speed (WPM) from the authenticated user profile. */
  readonly globalReadingSpeedWpm?: number | null | undefined;
  /** Optional library books used to resolve book titles, posters, and open actions. */
  readonly books?: readonly BookRecord[] | undefined;
  /** Optional cached local cover URLs keyed by book publicId. */
  readonly coversById?: Readonly<Record<string, string>> | undefined;
  /** Optional user timezone from saved reading goals. */
  readonly timeZone?: string | undefined;
  /** Optional handler to open a book directly from the breakdown or session timeline. */
  readonly onOpenBook?: ((book: BookRecord) => void) | undefined;
}

interface GoalProgressRowProps {
  readonly label: string;
  readonly unit: string;
  readonly item: GoalProgressItem;
}

function GoalProgressRow({ label, unit, item }: GoalProgressRowProps) {
  const pct = Math.min(100, Math.round(Math.max(0, item.ratio) * 100));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 font-sans text-[0.8125rem]">
        <span className="font-medium text-[var(--foreground)]">{label}</span>
        <div className="flex items-center gap-2 tabular-nums">
          <span className="text-[var(--muted-foreground)]">
            <span className="font-medium text-[var(--foreground)]">{item.actual}</span> /{" "}
            {item.target} {unit}
          </span>
          {item.met && <Badge variant="success">Met</Badge>}
        </div>
      </div>
      <Progress
        aria-label={label}
        value={pct}
        max={100}
        className="h-1.5"
        indicatorClassName={item.met ? "bg-[var(--success)]" : "bg-[var(--ns-accent)]"}
      />
    </div>
  );
}

function getGoalProgressEntries(
  goalProgress: ActivityStatsSummary["goalProgress"],
): ReadonlyArray<{ label: string; unit: string; item: GoalProgressItem }> {
  if (!goalProgress) {
    return [];
  }
  const entries: Array<{ label: string; unit: string; item: GoalProgressItem }> = [];
  if (goalProgress.dailyMinutes) {
    entries.push({ label: "Daily time", unit: "min", item: goalProgress.dailyMinutes });
  }
  if (goalProgress.weeklyMinutes) {
    entries.push({ label: "Weekly time", unit: "min", item: goalProgress.weeklyMinutes });
  }
  if (goalProgress.dailyPages) {
    entries.push({ label: "Daily pages", unit: "pages", item: goalProgress.dailyPages });
  }
  if (goalProgress.weeklyPages) {
    entries.push({ label: "Weekly pages", unit: "pages", item: goalProgress.weeklyPages });
  }
  return entries;
}

export function ActivityView(props: ActivityViewProps) {
  const {
    api,
    autoLoad = false,
    activity: externalActivity,
    accountId = null,
    globalReadingSpeedWpm,
    books,
    coversById,
    timeZone,
    onOpenBook,
  } = props;
  const internalActivity = useActivity(api, {
    autoLoad: externalActivity ? false : autoLoad,
  });
  const activity = externalActivity ?? internalActivity;
  const { summary, sessions, loading, errorMessage } = activity;
  const { openContextMenu } = useContextMenu();
  const [chartMetric, setChartMetric] = useState<DailyChartMetric>("minutes");

  const resolvedTimeZone = timeZone ?? activity.goals?.timezone;

  const viewMenuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: "progress-refresh",
      label: "Refresh",
      icon: <RefreshCw className="size-4" strokeWidth={1.9} />,
      disabled: Boolean(loading || activity.refreshing),
      onSelect: () => {
        void activity.refresh();
      },
    },
    {
      kind: "action",
      id: "progress-cycle-metric",
      label:
        chartMetric === "minutes"
          ? "Show pages in chart"
          : chartMetric === "pages"
            ? "Show progress in chart"
            : "Show minutes in chart",
      icon: <BarChart3 className="size-4" strokeWidth={1.9} />,
      onSelect: () => {
        setChartMetric((current) =>
          current === "minutes" ? "pages" : current === "pages" ? "progress" : "minutes",
        );
      },
    },
  ];

  const booksById = useMemo(() => {
    const map = new Map<string, BookRecord>();
    for (const book of books ?? []) {
      map.set(book.publicId, book);
    }
    return map;
  }, [books]);

  const bookMetaById = useMemo(
    () => buildBookMetaMap(books, summary?.bookBreakdown),
    [books, summary?.bookBreakdown],
  );

  const [localSpeedSnapshot, setLocalSpeedSnapshot] = useState<{
    readonly globalWpm: number | null;
    readonly books: ReturnType<typeof readAllBookReadingSpeeds>;
  }>({ globalWpm: null, books: {} });

  useEffect(() => {
    setLocalSpeedSnapshot({
      globalWpm: readGlobalReadingSpeedWpm(accountId),
      books: readAllBookReadingSpeeds(accountId),
    });
  }, [accountId]);

  const { resolvedGlobalWpm, bookSpeedEntries, calibratedWpmByBookId } = useMemo(() => {
    const entries: BookReadingSpeedEntry[] = [];
    const wpmMap = new Map<string, number>();

    for (const [bookId, snapshot] of Object.entries(localSpeedSnapshot.books)) {
      const meta = bookMetaById.get(bookId);
      entries.push({
        bookId,
        title: meta?.title ?? bookId,
        format: meta?.format,
        snapshot,
      });
      if (snapshot.emaWpm !== null && snapshot.sampleCount >= SPEED_CALIBRATED_MIN_SAMPLES) {
        wpmMap.set(bookId, Math.round(snapshot.emaWpm));
      }
    }

    return {
      resolvedGlobalWpm: globalReadingSpeedWpm ?? localSpeedSnapshot.globalWpm ?? null,
      bookSpeedEntries: entries,
      calibratedWpmByBookId: wpmMap,
    };
  }, [bookMetaById, globalReadingSpeedWpm, localSpeedSnapshot]);

  const { sittings, hiddenEmptyCount, hasMultipleSources } = useMemo(
    () => resolveVisibleSittings(sessions, bookMetaById, resolvedTimeZone),
    [bookMetaById, resolvedTimeZone, sessions],
  );

  const hasSessions = summary !== null && summary.totalSessions > 0;
  const goalEntries = hasSessions ? getGoalProgressEntries(summary.goalProgress) : [];
  const hasFormatBreakdown =
    hasSessions && summary.formatBreakdown !== undefined && summary.formatBreakdown.length > 0;
  const hasBookBreakdown =
    hasSessions && summary.bookBreakdown !== undefined && summary.bookBreakdown.length > 0;

  return (
    <section
      aria-label="Reading Progress"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: viewMenuItems, label: "Reading Progress" });
      }}
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-7 py-1 sm:gap-10 sm:py-4"
    >
      <Reveal duration={0.32} yOffset={6}>
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2
              className="m-0 font-normal leading-[1.1] tracking-[-0.02em] text-[var(--foreground)]"
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "clamp(1.6rem, 2.8vw, 2.45rem)",
              }}
            >
              Reading Progress
            </h2>
            <p className="m-0 mt-2 max-w-[66ch] font-sans text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
              Only counts time while you’re actively reading. Breaks, hidden tabs, and idle screens
              aren’t counted.
            </p>
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={loading || activity.refreshing}
            onClick={() => void activity.refresh()}
            className="shrink-0 self-start sm:self-end"
          >
            <RefreshCw
              className={loading || activity.refreshing ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </header>
      </Reveal>

      {errorMessage !== null && (
        <div
          role="alert"
          data-selectable="true"
          className="flex select-text flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          <span>{errorMessage}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading || activity.refreshing}
            onClick={() => void activity.refresh()}
          >
            Try again
          </Button>
        </div>
      )}

      {loading && !hasSessions && activity.summary === null ? (
        <div className="flex flex-col gap-6" aria-busy="true">
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            Loading progress…
          </p>
          <div className="grid grid-cols-2 gap-4 py-2 sm:grid-cols-4 sm:gap-6">
            <Skeleton className="h-14 rounded-[12px]" />
            <Skeleton className="h-14 rounded-[12px]" />
            <Skeleton className="h-14 rounded-[12px]" />
            <Skeleton className="h-14 rounded-[12px]" />
          </div>
          <Skeleton className="h-[260px] w-full rounded-[20px]" />
        </div>
      ) : !hasSessions && errorMessage !== null ? null : !hasSessions ? (
        <div className="flex flex-col gap-6 sm:gap-8">
          <Reveal duration={0.36} yOffset={6}>
            <div className="flex flex-col items-start gap-5 rounded-[16px] bg-[var(--surface-soft)] p-6 sm:flex-row sm:items-center sm:gap-8 sm:rounded-[20px] sm:p-10">
              <EmptyProgressIllustration />
              <div className="flex flex-col gap-1.5">
                <p
                  className="m-0 text-[1.25rem] font-normal leading-snug text-[var(--foreground)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  No reading sessions yet.
                </p>
                <p className="m-0 max-w-[46ch] font-sans text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
                  Open a book from your library and turn a few pages to start seeing your rhythm,
                  pace, and reading streaks here.
                </p>
              </div>
            </div>
          </Reveal>
          <ReadingSpeedCard globalWpm={resolvedGlobalWpm} books={bookSpeedEntries} />
        </div>
      ) : (
        <StaggerList className="flex flex-col gap-7 sm:gap-10" staggerDelay={0.045}>
          {/* Band 1: Open-canvas summary metrics (no outer box wrapper) */}
          <StaggerItem>
            <dl className="m-0 flex flex-wrap items-baseline gap-x-8 gap-y-5 border-b border-[var(--border)] pb-6 sm:gap-x-12 sm:pb-8">
              <div className="flex flex-col gap-1">
                <dd
                  className="m-0 text-[2rem] font-normal leading-none tracking-[-0.02em] text-[var(--foreground)] tabular-nums sm:text-[2.75rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {formatDurationMs(summary.totalDurationMs)}
                </dd>
                <dt className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                  Total active reading time
                </dt>
              </div>

              <div className="flex flex-col gap-1">
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[1.9rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.currentStreakDays} suffix=" days" />
                </dd>
                <dt className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                  Current streak
                </dt>
              </div>

              {summary.longestStreakDays !== undefined && (
                <div className="flex flex-col gap-1">
                  <dd
                    className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[1.9rem]"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    <CountUp value={summary.longestStreakDays} suffix=" days" />
                  </dd>
                  <dt className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                    Longest streak
                  </dt>
                </div>
              )}

              {summary.avgDailyMinutes !== undefined && (
                <div className="flex flex-col gap-1">
                  <dd
                    className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[1.9rem]"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    <CountUp
                      value={summary.avgDailyMinutes}
                      decimals={Number.isInteger(summary.avgDailyMinutes) ? 0 : 1}
                      suffix=" min"
                    />
                  </dd>
                  <dt className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                    Daily average
                  </dt>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[1.9rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.totalPagesRead} />
                </dd>
                <dt className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                  Pages read
                </dt>
              </div>

              <div className="flex flex-col gap-1">
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[1.9rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.activeDays} />
                </dd>
                <dt className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                  Active days
                </dt>
              </div>
            </dl>
          </StaggerItem>

          {/* Band 2: Reading pace + Goal progress */}
          <StaggerItem>
            <div
              className={
                goalEntries.length > 0
                  ? "grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:items-stretch"
                  : "flex flex-col"
              }
            >
              <ReadingSpeedCard
                globalWpm={resolvedGlobalWpm}
                books={bookSpeedEntries}
                hideBookBreakdown={hasBookBreakdown}
              />

              {goalEntries.length > 0 && (
                <section
                  aria-label="Goal progress"
                  className="flex flex-col justify-between gap-5 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:rounded-[20px] sm:p-8"
                >
                  <div>
                    <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                      Goal progress
                    </h3>
                    <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
                      Progress toward your current targets
                    </p>
                  </div>
                  <div className="flex flex-col gap-5">
                    {goalEntries.map((entry) => (
                      <GoalProgressRow
                        key={entry.label}
                        label={entry.label}
                        unit={entry.unit}
                        item={entry.item}
                      />
                    ))}
                  </div>
                </section>
              )}
            </div>
          </StaggerItem>

          {/* Band 3: Unified Daily Rhythm (replaces both chart + duplicate Daily Activity table) */}
          {summary.dailyBuckets.length > 0 && (
            <StaggerItem>
              <DailyRhythmCard
                buckets={summary.dailyBuckets}
                goalProgress={summary.goalProgress}
                sittings={sittings}
                metric={chartMetric}
                onMetricChange={setChartMetric}
                timeZone={resolvedTimeZone}
              />
            </StaggerItem>
          )}

          {/* Band 4: Format Donut + Visual Ranked Book Shelf */}
          {(hasFormatBreakdown || hasBookBreakdown) && (
            <div
              className={
                hasFormatBreakdown && hasBookBreakdown
                  ? "grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)] xl:items-stretch"
                  : "flex flex-col"
              }
            >
              {hasFormatBreakdown && (
                <StaggerItem className="h-full">
                  <FormatBreakdownCard
                    items={summary.formatBreakdown ?? []}
                    totalDurationMs={summary.totalDurationMs}
                  />
                </StaggerItem>
              )}

              {hasBookBreakdown && (
                <StaggerItem className="h-full">
                  <BookBreakdownCard
                    items={summary.bookBreakdown ?? []}
                    booksById={booksById}
                    {...(coversById !== undefined ? { coversById } : {})}
                    calibratedWpmByBookId={calibratedWpmByBookId}
                    onOpenBook={onOpenBook}
                  />
                </StaggerItem>
              )}
            </div>
          )}

          {/* Band 5: Visual Recent Reading Sittings Timeline */}
          {sittings.length > 0 && (
            <StaggerItem>
              <RecentSittingsCard
                sittings={sittings}
                hiddenEmptyCount={hiddenEmptyCount}
                hasMultipleSources={hasMultipleSources}
                booksById={booksById}
                {...(coversById !== undefined ? { coversById } : {})}
                onOpenBook={onOpenBook}
              />
            </StaggerItem>
          )}
        </StaggerList>
      )}
    </section>
  );
}
