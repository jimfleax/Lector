import type { ActivityStatsSummary, BookRecord, GoalProgressItem } from "@lector/contracts";
import { READING_ESTIMATION_METHOD } from "@lector/domain";
import { BarChart3, Clock, Copy, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { CountUp, Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Progress } from "../components/ui/progress.js";
import { Separator } from "../components/ui/separator.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group.js";
import {
  readAllBookReadingSpeeds,
  readGlobalReadingSpeedWpm,
} from "../reader/reading-speed-store.js";
import { type BookReadingSpeedEntry, ReadingSpeedCard } from "./ReadingSpeedCard.js";
import type { ActivityApiClient } from "./api.js";
import { type UseActivityResult, useActivity } from "./useActivity.js";

export interface ActivityViewProps {
  readonly api: ActivityApiClient;
  readonly autoLoad?: boolean;
  /** Optional externally-managed hook result for tests or custom shells. */
  readonly activity?: UseActivityResult;
  /** Optional account ID for reading locally cached speed snapshots. */
  readonly accountId?: string | null | undefined;
  /** Optional synced global reading speed (WPM) from the authenticated user profile. */
  readonly globalReadingSpeedWpm?: number | null | undefined;
  /** Optional library books used to label per-book reading speed rows. */
  readonly books?: readonly BookRecord[] | undefined;
}

export function formatDurationMs(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}s`;
}

function formatPercent(ratio: number): string {
  return `${Math.round(Math.max(0, ratio) * 100)}%`;
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  return `${parts[1]}/${parts[2]}`;
}

type ChartMetric = "minutes" | "pages";

interface ChartDatum {
  readonly date: string;
  readonly label: string;
  readonly minutes: number;
  readonly pages: number;
  readonly sessionCount: number;
}

interface CustomTooltipProps {
  readonly active?: boolean;
  readonly metric: ChartMetric;
  readonly payload?: ReadonlyArray<{
    readonly payload?: ChartDatum;
  }>;
}

function DailyActivityTooltip({ active, payload, metric }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const datum = payload[0]?.payload;
  if (!datum) {
    return null;
  }

  return (
    <div
      className="lector-popover-surface rounded-[12px] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--popover-foreground)]"
      style={{
        backgroundColor: "var(--popover)",
        borderColor: "var(--border)",
      }}
    >
      <p className="m-0 font-medium text-[var(--foreground)] tabular-nums">{datum.date}</p>
      <div className="mt-1.5 flex flex-col gap-0.5 text-[var(--muted-foreground)] tabular-nums">
        <p className="m-0">
          {metric === "minutes" ? (
            <span className="font-medium text-[var(--foreground)]">{datum.minutes} min</span>
          ) : (
            <span className="font-medium text-[var(--foreground)]">{datum.pages} pages</span>
          )}
          {" · "}
          {datum.sessionCount} {datum.sessionCount === 1 ? "session" : "sessions"}
        </p>
        <p className="m-0 text-[0.75rem]">
          {metric === "minutes" ? `${datum.pages} pages` : `${datum.minutes} min`}
        </p>
      </div>
    </div>
  );
}

interface DailyBucketsChartProps {
  readonly buckets: ActivityStatsSummary["dailyBuckets"];
  readonly metric: ChartMetric;
  readonly onMetricChange: (metric: ChartMetric) => void;
}

function DailyBucketsChart({ buckets, metric, onMetricChange }: DailyBucketsChartProps) {
  const [isClient, setIsClient] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  useEffect(() => {
    setIsClient(true);
  }, []);

  const data: ChartDatum[] = buckets.map((bucket) => ({
    date: bucket.date,
    label: formatShortDate(bucket.date),
    minutes: Math.round((bucket.durationMs / 60_000) * 10) / 10,
    pages: bucket.pagesRead,
    sessionCount: bucket.sessionCount,
  }));

  const selectedDatum =
    selectedDate !== null ? (data.find((datum) => datum.date === selectedDate) ?? null) : null;

  const maxVal = Math.max(
    1,
    ...data.map((datum) => (metric === "minutes" ? datum.minutes : datum.pages)),
  );
  const fillColor = metric === "minutes" ? "var(--chart-1)" : "var(--chart-2)";

  return (
    <div
      data-testid="daily-activity-chart"
      className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
            Daily rhythm
          </h3>
          <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            {metric === "minutes" ? "Active reading minutes per day" : "Pages read per day"}
          </p>
        </div>

        <ToggleGroup
          type="single"
          aria-label="Chart metric"
          value={metric}
          onValueChange={(value) => {
            if (value === "minutes" || value === "pages") {
              onMetricChange(value);
            }
          }}
          className="bg-[var(--background)]"
        >
          <ToggleGroupItem value="minutes" className="rounded-[8px] px-3 py-1 text-[0.75rem]">
            Minutes
          </ToggleGroupItem>
          <ToggleGroupItem value="pages" className="rounded-[8px] px-3 py-1 text-[0.75rem]">
            Pages
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {isClient ? (
        <div className="h-[220px] w-full sm:h-[260px] lg:h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--dot-inactive)" strokeDasharray="3 4" />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                dy={6}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                allowDecimals={metric === "minutes"}
              />
              <Tooltip
                cursor={{ fill: "var(--surface-hover)", opacity: 0.65, radius: 6 }}
                content={<DailyActivityTooltip metric={metric} />}
              />
              <Bar
                dataKey={metric}
                fill={fillColor}
                radius={[6, 6, 2, 2]}
                maxBarSize={36}
                cursor="pointer"
                onClick={(_barData, index) => {
                  const clicked = typeof index === "number" ? data[index] : undefined;
                  if (clicked) {
                    setSelectedDate((current) => (current === clicked.date ? null : clicked.date));
                  }
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="flex h-[220px] w-full items-end gap-2 px-2 pb-6 pt-4 sm:h-[260px] lg:h-[280px]"
        >
          {data.map((datum) => {
            const val = metric === "minutes" ? datum.minutes : datum.pages;
            const heightPct = Math.max(4, Math.round((val / maxVal) * 100));
            return (
              <div
                key={datum.date}
                className="flex flex-1 flex-col items-center justify-end gap-2"
                style={{ height: "100%" }}
              >
                <div
                  className="w-full max-w-[36px] rounded-t-[6px] rounded-b-[2px]"
                  style={{
                    height: `${heightPct}%`,
                    backgroundColor: val > 0 ? fillColor : "var(--dot-inactive)",
                  }}
                />
                <span className="font-sans text-[0.7rem] text-[var(--muted-foreground)] tabular-nums">
                  {datum.label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {selectedDatum !== null && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-[var(--background)] px-3.5 py-2.5 font-sans text-[0.8125rem] tabular-nums"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[var(--muted-foreground)]">
            <span className="font-medium text-[var(--foreground)]">{selectedDatum.date}</span>
            <span>
              {metric === "minutes"
                ? `${selectedDatum.minutes} min`
                : `${selectedDatum.pages} pages`}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {metric === "minutes"
                ? `${selectedDatum.pages} pages`
                : `${selectedDatum.minutes} min`}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {selectedDatum.sessionCount}{" "}
              {selectedDatum.sessionCount === 1 ? "session" : "sessions"}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedDate(null)}
            className="h-7 px-2 text-[0.75rem] pointer-coarse:min-h-9"
          >
            Clear
          </Button>
        </div>
      )}
    </div>
  );
}

interface GoalProgressItemProps {
  readonly label: string;
  readonly unit: string;
  readonly item: GoalProgressItem;
}

function GoalProgressRow({ label, unit, item }: GoalProgressItemProps) {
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
  } = props;
  const internalActivity = useActivity(api, {
    autoLoad: externalActivity ? false : autoLoad,
  });
  const activity = externalActivity ?? internalActivity;
  const { summary, sessions, loading, errorMessage } = activity;
  const { openContextMenu } = useContextMenu();
  const [chartMetric, setChartMetric] = useState<ChartMetric>("minutes");

  const viewMenuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: "activity-refresh",
      label: "Refresh",
      icon: <RefreshCw className="size-4" strokeWidth={1.9} />,
      disabled: Boolean(loading || activity.refreshing),
      onSelect: () => {
        void activity.refresh();
      },
    },
    {
      kind: "action",
      id: "activity-toggle-metric",
      label: chartMetric === "minutes" ? "Show pages in chart" : "Show minutes in chart",
      icon: <BarChart3 className="size-4" strokeWidth={1.9} />,
      onSelect: () => {
        setChartMetric((current) => (current === "minutes" ? "pages" : "minutes"));
      },
    },
  ];

  const { resolvedGlobalWpm, bookSpeedEntries } = useMemo(() => {
    const localGlobal = readGlobalReadingSpeedWpm(accountId);
    const localBooks = readAllBookReadingSpeeds(accountId);
    const bookMetaById = new Map<string, { title: string; format?: string }>();
    for (const book of books ?? []) {
      bookMetaById.set(book.publicId, { title: book.title, format: book.format });
    }
    for (const item of summary?.bookBreakdown ?? []) {
      if (!bookMetaById.has(item.bookId)) {
        bookMetaById.set(item.bookId, { title: item.title, format: item.format });
      }
    }
    const entries: BookReadingSpeedEntry[] = Object.entries(localBooks).map(
      ([bookId, snapshot]) => {
        const meta = bookMetaById.get(bookId);
        return {
          bookId,
          title: meta?.title ?? bookId,
          format: meta?.format,
          snapshot,
        };
      },
    );
    return {
      resolvedGlobalWpm: globalReadingSpeedWpm ?? localGlobal ?? null,
      bookSpeedEntries: entries,
    };
  }, [accountId, books, globalReadingSpeedWpm, summary?.bookBreakdown]);

  const hasSessions = summary !== null && summary.totalSessions > 0;
  const goalEntries = hasSessions ? getGoalProgressEntries(summary.goalProgress) : [];
  const hasFormatBreakdown =
    hasSessions && summary.formatBreakdown !== undefined && summary.formatBreakdown.length > 0;
  const hasBookBreakdown =
    hasSessions && summary.bookBreakdown !== undefined && summary.bookBreakdown.length > 0;

  return (
    <section
      aria-label="Reading Activity"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: viewMenuItems, label: "Reading Activity" });
      }}
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 py-1 sm:gap-10 sm:py-4"
    >
      <Reveal duration={0.32} yOffset={6}>
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2
              className="m-0 font-normal leading-[1.1] tracking-[-0.02em] text-[var(--foreground)]"
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "clamp(1.5rem, 2.8vw, 2.4rem)",
              }}
            >
              Reading Activity
            </h2>
            <p className="m-0 mt-2 max-w-[68ch] font-sans text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
              Estimated using{" "}
              <code
                data-selectable="true"
                className="select-text rounded bg-[var(--surface-soft)] px-1.5 py-0.5 font-mono text-[0.75rem] text-[var(--foreground)]"
              >
                {READING_ESTIMATION_METHOD}
              </code>
              : only real reader events are counted, idle gaps are capped, and hidden tabs or open
              idle tabs with zero events record zero active time.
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
          className="select-text rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          {errorMessage}
        </div>
      )}

      {loading && !hasSessions && activity.summary === null ? (
        <div className="flex flex-col gap-6" aria-busy="true">
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            Loading activity…
          </p>
          <div className="grid grid-cols-1 gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:grid-cols-4 sm:gap-4 sm:rounded-[20px] sm:p-8">
            <Skeleton className="h-14 rounded-[12px]" />
            <Skeleton className="h-14 rounded-[12px]" />
            <Skeleton className="h-14 rounded-[12px]" />
            <Skeleton className="h-14 rounded-[12px]" />
          </div>
          <Skeleton className="h-[260px] w-full rounded-[20px]" />
        </div>
      ) : !hasSessions ? (
        <div className="flex flex-col gap-6 sm:gap-8">
          <Reveal duration={0.34} yOffset={6}>
            <div className="flex flex-col items-start gap-2 rounded-[16px] bg-[var(--surface-soft)] p-5 sm:rounded-[20px] sm:p-10">
              <Clock className="size-5 text-[var(--muted-foreground)]" aria-hidden="true" />
              <p className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                No active reading sessions recorded yet.
              </p>
              <p className="m-0 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
                Open a book from your library and turn a few pages to start tracking real reading
                time.
              </p>
            </div>
          </Reveal>
          <ReadingSpeedCard globalWpm={resolvedGlobalWpm} books={bookSpeedEntries} />
        </div>
      ) : (
        <StaggerList className="flex flex-col gap-6 sm:gap-10" staggerDelay={0.04}>
          <StaggerItem>
            <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-7 sm:rounded-[20px] sm:p-8 lg:grid-cols-4 xl:grid-cols-6">
              <div className="flex flex-col gap-1">
                <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  Total active reading time
                </dt>
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {formatDurationMs(summary.totalDurationMs)}
                </dd>
              </div>

              <div className="flex flex-col gap-1">
                <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  Active days
                </dt>
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.activeDays} />
                </dd>
              </div>

              <div className="flex flex-col gap-1">
                <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  Current streak
                </dt>
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.currentStreakDays} suffix=" days" />
                </dd>
              </div>

              {summary.longestStreakDays !== undefined && (
                <div className="flex flex-col gap-1">
                  <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                    Longest streak
                  </dt>
                  <dd
                    className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    <CountUp value={summary.longestStreakDays} suffix=" days" />
                  </dd>
                </div>
              )}

              {summary.avgDailyMinutes !== undefined && (
                <div className="flex flex-col gap-1">
                  <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                    Average daily reading
                  </dt>
                  <dd
                    className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    <CountUp
                      value={summary.avgDailyMinutes}
                      decimals={Number.isInteger(summary.avgDailyMinutes) ? 0 : 1}
                      suffix=" min"
                    />
                  </dd>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  Sessions
                </dt>
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.totalSessions} />
                </dd>
              </div>

              <div className="flex flex-col gap-1">
                <dt className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  Pages read
                </dt>
                <dd
                  className="m-0 text-[1.5rem] font-normal leading-tight text-[var(--foreground)] tabular-nums sm:text-[2rem]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <CountUp value={summary.totalPagesRead} />
                </dd>
              </div>
            </dl>
          </StaggerItem>

          <StaggerItem>
            <ReadingSpeedCard globalWpm={resolvedGlobalWpm} books={bookSpeedEntries} />
          </StaggerItem>

          {goalEntries.length > 0 && (
            <StaggerItem>
              <div className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8">
                <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                  Goal progress
                </h3>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  {goalEntries.map((entry) => (
                    <GoalProgressRow
                      key={entry.label}
                      label={entry.label}
                      unit={entry.unit}
                      item={entry.item}
                    />
                  ))}
                </div>
              </div>
            </StaggerItem>
          )}

          {summary.dailyBuckets.length > 0 && (
            <StaggerItem>
              <DailyBucketsChart
                buckets={summary.dailyBuckets}
                metric={chartMetric}
                onMetricChange={setChartMetric}
              />
            </StaggerItem>
          )}

          {(hasFormatBreakdown || hasBookBreakdown) && (
            <div
              className={
                hasFormatBreakdown && hasBookBreakdown
                  ? "grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] xl:items-start"
                  : "flex flex-col"
              }
            >
              {hasFormatBreakdown && (
                <StaggerItem className="h-full">
                  <section
                    aria-label="Reading by format"
                    className="flex h-full flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-8"
                  >
                    <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                      By Format
                    </h3>
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead scope="col" className="pb-2.5 pl-0 pr-4">
                            Format
                          </TableHead>
                          <TableHead scope="col" className="px-4 pb-2.5 text-right">
                            Active Time
                          </TableHead>
                          <TableHead scope="col" className="px-4 pb-2.5 text-right">
                            Sessions
                          </TableHead>
                          <TableHead scope="col" className="pb-2.5 pl-4 pr-0 text-right">
                            Pages
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {summary.formatBreakdown?.map((item) => (
                          <TableRow key={item.format}>
                            <TableCell className="py-3 pl-0 pr-4">
                              <Badge variant="neutral" className="uppercase tracking-wide">
                                {item.format}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-4 py-3 text-right tabular-nums">
                              {formatDurationMs(item.durationMs)}
                            </TableCell>
                            <TableCell className="px-4 py-3 text-right text-[var(--muted-foreground)] tabular-nums">
                              {item.sessionCount}
                            </TableCell>
                            <TableCell className="py-3 pl-4 pr-0 text-right text-[var(--muted-foreground)] tabular-nums">
                              {item.pagesRead}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </section>
                </StaggerItem>
              )}

              {hasBookBreakdown && (
                <StaggerItem className="h-full">
                  <section
                    aria-label="Reading by book"
                    className="flex h-full flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-8"
                  >
                    <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                      By Book
                    </h3>
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead scope="col" className="pb-2.5 pl-0 pr-4">
                            Book
                          </TableHead>
                          <TableHead scope="col" className="px-4 pb-2.5">
                            Format
                          </TableHead>
                          <TableHead scope="col" className="px-4 pb-2.5 text-right">
                            Active Time
                          </TableHead>
                          <TableHead scope="col" className="px-4 pb-2.5 text-right">
                            Sessions
                          </TableHead>
                          <TableHead scope="col" className="pb-2.5 pl-4 pr-0 text-right">
                            Pages
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {summary.bookBreakdown?.map((item) => (
                          <TableRow
                            key={item.bookId}
                            onContextMenu={(event) => {
                              if (shouldAllowNativeContextMenu(event.target)) {
                                return;
                              }
                              openContextMenu(event, {
                                label: item.title,
                                items: [
                                  {
                                    kind: "action",
                                    id: `copy-book-id-${item.bookId}`,
                                    label: "Copy book ID",
                                    icon: <Copy className="size-4" strokeWidth={1.9} />,
                                    onSelect: () => {
                                      void copyTextToClipboard(item.bookId);
                                    },
                                  },
                                ],
                              });
                            }}
                          >
                            <TableCell
                              data-selectable="true"
                              className="select-text py-3 pl-0 pr-4 text-[1rem]"
                              style={{ fontFamily: "var(--font-display)" }}
                            >
                              {item.title}
                            </TableCell>
                            <TableCell className="px-4 py-3">
                              <Badge variant="neutral" className="uppercase tracking-wide">
                                {item.format}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-4 py-3 text-right tabular-nums">
                              {formatDurationMs(item.durationMs)}
                            </TableCell>
                            <TableCell className="px-4 py-3 text-right text-[var(--muted-foreground)] tabular-nums">
                              {item.sessionCount}
                            </TableCell>
                            <TableCell className="py-3 pl-4 pr-0 text-right text-[var(--muted-foreground)] tabular-nums">
                              {item.pagesRead}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </section>
                </StaggerItem>
              )}
            </div>
          )}

          {summary.dailyBuckets.length > 0 && (
            <StaggerItem>
              <section
                aria-label="Daily activity"
                className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-8"
              >
                <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                  Daily Activity
                </h3>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead scope="col" className="pb-2.5 pl-0 pr-4">
                        Date
                      </TableHead>
                      <TableHead scope="col" className="px-4 pb-2.5 text-right">
                        Active Time
                      </TableHead>
                      <TableHead scope="col" className="px-4 pb-2.5 text-right">
                        Sessions
                      </TableHead>
                      <TableHead scope="col" className="px-4 pb-2.5 text-right">
                        Pages
                      </TableHead>
                      <TableHead scope="col" className="pb-2.5 pl-4 pr-0 text-right">
                        Progress
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summary.dailyBuckets.map((bucket) => (
                      <TableRow
                        key={bucket.date}
                        onContextMenu={(event) => {
                          if (shouldAllowNativeContextMenu(event.target)) {
                            return;
                          }
                          openContextMenu(event, {
                            label: bucket.date,
                            items: [
                              {
                                kind: "action",
                                id: `copy-date-${bucket.date}`,
                                label: "Copy date",
                                icon: <Copy className="size-4" strokeWidth={1.9} />,
                                onSelect: () => {
                                  void copyTextToClipboard(bucket.date);
                                },
                              },
                            ],
                          });
                        }}
                      >
                        <TableCell
                          data-selectable="true"
                          className="select-text py-3 pl-0 pr-4 tabular-nums"
                        >
                          {bucket.date}
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right tabular-nums">
                          {formatDurationMs(bucket.durationMs)}
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right text-[var(--muted-foreground)] tabular-nums">
                          {bucket.sessionCount}
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right text-[var(--muted-foreground)] tabular-nums">
                          {bucket.pagesRead}
                        </TableCell>
                        <TableCell className="py-3 pl-4 pr-0 text-right text-[var(--ns-accent)] tabular-nums">
                          {formatPercent(bucket.progressDelta)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </section>
            </StaggerItem>
          )}

          {sessions.length > 0 && (
            <StaggerItem>
              <section
                aria-label="Recent sessions"
                className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-8"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                    Recent Sessions
                  </h3>
                  <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
                    {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
                  </span>
                </div>
                <Separator />
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {sessions.map((session) => (
                    <li
                      key={session.publicId}
                      onContextMenu={(event) => {
                        if (shouldAllowNativeContextMenu(event.target)) {
                          return;
                        }
                        openContextMenu(event, {
                          label: "Session",
                          items: [
                            {
                              kind: "action",
                              id: `copy-session-book-id-${session.publicId}`,
                              label: "Copy book ID",
                              icon: <Copy className="size-4" strokeWidth={1.9} />,
                              onSelect: () => {
                                void copyTextToClipboard(session.bookId);
                              },
                            },
                            {
                              kind: "action",
                              id: `copy-session-date-${session.publicId}`,
                              label: "Copy date",
                              icon: <Copy className="size-4" strokeWidth={1.9} />,
                              onSelect: () => {
                                void copyTextToClipboard(session.startedAt);
                              },
                            },
                            {
                              kind: "action",
                              id: `copy-session-method-${session.publicId}`,
                              label: "Copy estimation method",
                              icon: <Copy className="size-4" strokeWidth={1.9} />,
                              onSelect: () => {
                                void copyTextToClipboard(session.estimationMethod);
                              },
                            },
                          ],
                        });
                      }}
                      className="flex flex-col gap-2 rounded-[14px] px-2.5 py-2.5 transition-colors hover:bg-[var(--surface-hover)] sm:flex-row sm:items-center sm:justify-between sm:px-3.5 sm:py-3"
                    >
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <strong
                          data-selectable="true"
                          className="select-text truncate font-sans text-[0.875rem] font-medium text-[var(--foreground)]"
                        >
                          {session.bookId}
                        </strong>
                        <span
                          data-selectable="true"
                          className="select-text font-sans text-[0.75rem] text-[var(--muted-foreground)] tabular-nums"
                        >
                          {session.startedAt}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-[0.8125rem] text-[var(--muted-foreground)] tabular-nums">
                        <span className="font-medium text-[var(--foreground)]">
                          {formatDurationMs(session.durationMs)}
                        </span>
                        <span>{session.activeEventCount} events</span>
                        <span>{session.pagesRead ?? 0} pages</span>
                        <Badge variant="neutral">{session.source}</Badge>
                        <code
                          data-selectable="true"
                          className="select-text rounded bg-[var(--background)] px-1.5 py-0.5 font-mono text-[0.7rem] text-[var(--muted-foreground)]"
                        >
                          {session.estimationMethod}
                        </code>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            </StaggerItem>
          )}
        </StaggerList>
      )}
    </section>
  );
}
