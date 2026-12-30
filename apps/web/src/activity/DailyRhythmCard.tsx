import type { ActivityStatsSummary } from "@lector/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "../components/ui/button.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { cn } from "../lib/utils.js";
import {
  type ConsistencyCell,
  type DailyChartMetric,
  type ResolvedSitting,
  buildConsistencyStrip,
  formatDurationMs,
  formatPercent,
  formatReadableDateKey,
  formatShortDate,
} from "./progress-helpers.js";

interface ChartDatum {
  readonly date: string;
  readonly label: string;
  readonly minutes: number;
  readonly pages: number;
  readonly progress: number;
  readonly durationMs: number;
  readonly progressDelta: number;
  readonly sessionCount: number;
}

interface DailyTooltipProps {
  readonly active?: boolean;
  readonly metric: DailyChartMetric;
  readonly payload?: ReadonlyArray<{
    readonly payload?: ChartDatum;
  }>;
}

function DailyRhythmTooltip({ active, payload, metric }: DailyTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const datum = payload[0]?.payload;
  if (!datum) {
    return null;
  }

  const primary =
    metric === "minutes"
      ? `${datum.minutes} min`
      : metric === "pages"
        ? `${datum.pages} ${datum.pages === 1 ? "page" : "pages"}`
        : `${datum.progress}% progress`;

  return (
    <div
      className="lector-popover-surface rounded-[12px] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--popover-foreground)]"
      style={{ backgroundColor: "var(--popover)", borderColor: "var(--border)" }}
    >
      <p className="m-0 font-medium text-[var(--foreground)] tabular-nums">{datum.date}</p>
      <div className="mt-1 flex flex-col gap-0.5 text-[var(--muted-foreground)] tabular-nums">
        <p className="m-0">
          <span className="font-medium text-[var(--foreground)]">{primary}</span>{" "}
          <span>
            ({datum.sessionCount} {datum.sessionCount === 1 ? "sitting" : "sittings"})
          </span>
        </p>
        <p className="m-0 text-[0.75rem]">
          {formatDurationMs(datum.durationMs)}, {datum.pages} pages,{" "}
          {formatPercent(datum.progressDelta)}
        </p>
      </div>
    </div>
  );
}

const METRIC_OPTIONS: readonly { readonly id: DailyChartMetric; readonly label: string }[] = [
  { id: "minutes", label: "Minutes" },
  { id: "pages", label: "Pages" },
  { id: "progress", label: "Progress" },
];

function getDotStyle(intensity: ConsistencyCell["intensity"]): {
  readonly backgroundColor: string;
  readonly opacity: number;
} {
  switch (intensity) {
    case 0:
      return { backgroundColor: "var(--dot-inactive)", opacity: 0.65 };
    case 1:
      return { backgroundColor: "var(--ns-accent)", opacity: 0.28 };
    case 2:
      return { backgroundColor: "var(--ns-accent)", opacity: 0.52 };
    case 3:
      return { backgroundColor: "var(--ns-accent)", opacity: 0.76 };
    case 4:
      return { backgroundColor: "var(--ns-accent)", opacity: 1 };
  }
}

export interface DailyRhythmCardProps {
  readonly buckets: ActivityStatsSummary["dailyBuckets"];
  readonly goalProgress?: ActivityStatsSummary["goalProgress"];
  readonly sittings?: readonly ResolvedSitting[];
  readonly metric: DailyChartMetric;
  readonly onMetricChange: (metric: DailyChartMetric) => void;
  readonly timeZone?: string | undefined;
}

export function DailyRhythmCard({
  buckets,
  goalProgress,
  sittings = [],
  metric,
  onMetricChange,
  timeZone,
}: DailyRhythmCardProps) {
  const reducedMotion = useReducedMotion();
  const [isClient, setIsClient] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  useEffect(() => {
    setIsClient(true);
  }, []);

  const data: ChartDatum[] = useMemo(
    () =>
      buckets.map((bucket) => ({
        date: bucket.date,
        label: formatShortDate(bucket.date),
        minutes: Math.round((bucket.durationMs / 60_000) * 10) / 10,
        pages: bucket.pagesRead,
        progress: Math.round(Math.max(0, bucket.progressDelta) * 1000) / 10,
        durationMs: bucket.durationMs,
        progressDelta: bucket.progressDelta,
        sessionCount: bucket.sessionCount,
      })),
    [buckets],
  );

  const consistencyCells = useMemo(
    () => buildConsistencyStrip(buckets, 28, timeZone),
    [buckets, timeZone],
  );

  const selectedBucket = useMemo(() => {
    if (selectedDate === null) return null;
    const fromData = data.find((d) => d.date === selectedDate);
    if (fromData) return fromData;
    const fromCell = consistencyCells.find((c) => c.date === selectedDate);
    if (!fromCell) return null;
    return {
      date: fromCell.date,
      label: fromCell.label,
      minutes: Math.round((fromCell.durationMs / 60_000) * 10) / 10,
      pages: fromCell.pagesRead,
      progress: Math.round(Math.max(0, fromCell.progressDelta) * 1000) / 10,
      durationMs: fromCell.durationMs,
      progressDelta: fromCell.progressDelta,
      sessionCount: fromCell.sessionCount,
    } satisfies ChartDatum;
  }, [consistencyCells, data, selectedDate]);

  const booksOnSelectedDate = useMemo(() => {
    if (selectedDate === null || sittings.length === 0) return [];
    const seen = new Set<string>();
    const titles: string[] = [];
    for (const sitting of sittings) {
      if (sitting.dateKey === selectedDate && !seen.has(sitting.title)) {
        seen.add(sitting.title);
        titles.push(sitting.title);
      }
    }
    return titles;
  }, [selectedDate, sittings]);

  const targetLineValue =
    metric === "minutes"
      ? goalProgress?.dailyMinutes?.target
      : metric === "pages"
        ? goalProgress?.dailyPages?.target
        : undefined;

  const targetLineLabel =
    metric === "minutes" && targetLineValue !== undefined
      ? `${targetLineValue}m goal`
      : metric === "pages" && targetLineValue !== undefined
        ? `${targetLineValue}p goal`
        : undefined;

  const maxVal = Math.max(
    targetLineValue ?? 0,
    1,
    ...data.map((datum) => datum[metric]),
  );

  const subtitle =
    metric === "minutes"
      ? "Active reading minutes per day"
      : metric === "pages"
        ? "Pages read per day"
        : "Book progress gained per day";

  const fillColor = metric === "minutes" ? "var(--chart-1)" : metric === "pages" ? "var(--chart-2)" : "var(--ns-accent)";

  const activeDaysInWindow = consistencyCells.filter((cell) => cell.durationMs > 0).length;

  return (
    <section
      aria-label="Daily rhythm"
      data-testid="daily-activity-chart"
      className="flex flex-col gap-5 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-6 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
            Daily rhythm
          </h3>
          <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            {subtitle}
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="Daily rhythm metric"
          data-slot="toggle-group"
          className="inline-flex w-fit items-center gap-0.5 rounded-[12px] bg-[var(--background)] p-1"
        >
          {METRIC_OPTIONS.map((option) => {
            const active = metric === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-state={active ? "on" : "off"}
                onClick={() => onMetricChange(option.id)}
                className={cn(
                  "touch-hit relative inline-flex cursor-pointer appearance-none items-center justify-center rounded-[8px] border-0 bg-transparent px-3 py-1 font-sans text-[0.75rem] font-medium transition-colors duration-150",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
                  active
                    ? "text-[var(--sidebar-active-fg)]"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="daily-rhythm-metric-pill"
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { duration: 0.24, ease: NEO_SWISS_EASE }
                    }
                    className="absolute inset-0 rounded-[8px] bg-[var(--sidebar-active)]"
                  />
                )}
                <span className="relative z-10">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {isClient ? (
        <div className="h-[220px] w-full sm:h-[260px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 10, right: 8, left: -16, bottom: 0 }}>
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
                allowDecimals={metric !== "pages"}
                unit={metric === "progress" ? "%" : ""}
              />
              <Tooltip
                cursor={{ fill: "var(--surface-hover)", opacity: 0.65, radius: 6 }}
                content={<DailyRhythmTooltip metric={metric} />}
              />
              {targetLineValue !== undefined && (
                <ReferenceLine
                  y={targetLineValue}
                  stroke="var(--ns-accent)"
                  strokeOpacity={0.55}
                  strokeDasharray="4 4"
                  label={{
                    value: targetLineLabel,
                    position: "insideTopRight",
                    fill: "var(--ns-accent)",
                    fontSize: 11,
                  }}
                />
              )}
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
          className="flex h-[220px] w-full items-end gap-2 px-2 pb-6 pt-4 sm:h-[260px]"
        >
          {data.map((datum) => {
            const val = datum[metric];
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

      {/* 28-day consistency dot-matrix strip */}
      <div className="flex flex-col gap-2.5 border-t border-[var(--border)] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
          <span>28-day consistency</span>
          <span className="tabular-nums">
            {activeDaysInWindow} of {consistencyCells.length} active days
          </span>
        </div>

        <div
          role="group"
          aria-label="28-day reading consistency"
          className="flex flex-wrap items-center gap-1.5"
        >
          {consistencyCells.map((cell) => {
            const isSelected = selectedDate === cell.date;
            const dotStyle = getDotStyle(cell.intensity);
            const title =
              cell.durationMs > 0
                ? `${cell.date}: ${formatDurationMs(cell.durationMs)}, ${cell.pagesRead} pages`
                : `${cell.date}: no reading`;
            return (
              <button
                key={cell.date}
                type="button"
                title={title}
                aria-label={title}
                aria-pressed={isSelected}
                onClick={() =>
                  setSelectedDate((current) => (current === cell.date ? null : cell.date))
                }
                className={cn(
                  "flex size-5 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
                  isSelected && "ring-2 ring-[var(--ns-accent)] ring-offset-1 ring-offset-[var(--surface-soft)]",
                )}
              >
                <span
                  className={cn(
                    "block rounded-full transition-opacity",
                    cell.intensity === 0 ? "size-2" : "size-3",
                    cell.isToday && cell.intensity === 0 && "ring-1 ring-[var(--muted-foreground)]",
                  )}
                  style={dotStyle}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected day detail panel */}
      <AnimatePresence initial={false}>
        {selectedBucket !== null && (
          <motion.div
            key={selectedBucket.date}
            role="status"
            aria-live="polite"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={reducedMotion ? { duration: 0 } : { duration: 0.2, ease: NEO_SWISS_EASE }}
            className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-[var(--background)] px-4 py-3 font-sans text-[0.8125rem] tabular-nums"
          >
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span className="font-medium text-[var(--foreground)]">
                  {formatReadableDateKey(selectedBucket.date)}
                </span>
                <span className="text-[0.75rem] text-[var(--muted-foreground)]">
                  {selectedBucket.date}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--muted-foreground)]">
                <span>
                  <span className="font-medium text-[var(--foreground)]">
                    {formatDurationMs(selectedBucket.durationMs)}
                  </span>{" "}
                  read
                </span>
                <span>
                  <span className="font-medium text-[var(--foreground)]">
                    {selectedBucket.pages}
                  </span>{" "}
                  {selectedBucket.pages === 1 ? "page" : "pages"}
                </span>
                <span>
                  <span className="font-medium text-[var(--ns-accent)]">
                    {formatPercent(selectedBucket.progressDelta)}
                  </span>{" "}
                  progress
                </span>
                <span>
                  {selectedBucket.sessionCount}{" "}
                  {selectedBucket.sessionCount === 1 ? "sitting" : "sittings"}
                </span>
              </div>
              {booksOnSelectedDate.length > 0 && (
                <p
                  className="m-0 pt-0.5 text-[0.875rem] text-[var(--foreground)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {booksOnSelectedDate.join(", ")}
                </p>
              )}
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedDate(null)}
              className="h-7 px-2.5 text-[0.75rem] pointer-coarse:min-h-9"
            >
              Clear
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
