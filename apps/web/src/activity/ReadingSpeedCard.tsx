import {
  DEFAULT_BASELINE_WPM,
  SPEED_CALIBRATED_MIN_SAMPLES,
  SPEED_ESTIMATING_MIN_SAMPLES,
  type ReadingSpeedSnapshot,
} from "@lector/reader-core";
import { Copy, Gauge } from "lucide-react";
import { Badge } from "../components/ui/badge.js";
import {
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { CountUp } from "../components/ui/motion-primitives.js";
import { Separator } from "../components/ui/separator.js";

const GAUGE_MIN_WPM = 100;
const GAUGE_MAX_WPM = 460;

export interface ReadingPaceBand {
  readonly id: "leisure" | "steady" | "brisk" | "rapid";
  readonly label: "Leisure" | "Steady" | "Brisk" | "Rapid";
  readonly rangeLabel: string;
}

const PACE_BANDS: readonly ReadingPaceBand[] = [
  { id: "leisure", label: "Leisure", rangeLabel: "< 210" },
  { id: "steady", label: "Steady", rangeLabel: "210–299" },
  { id: "brisk", label: "Brisk", rangeLabel: "300–399" },
  { id: "rapid", label: "Rapid", rangeLabel: "400+" },
];

export function classifyReadingPace(wpm: number): ReadingPaceBand {
  if (!Number.isFinite(wpm) || wpm < 210) {
    return PACE_BANDS[0] as ReadingPaceBand;
  }
  if (wpm < 300) {
    return PACE_BANDS[1] as ReadingPaceBand;
  }
  if (wpm < 400) {
    return PACE_BANDS[2] as ReadingPaceBand;
  }
  return PACE_BANDS[3] as ReadingPaceBand;
}

function toGaugePercent(wpm: number): number {
  if (!Number.isFinite(wpm)) {
    return toGaugePercent(DEFAULT_BASELINE_WPM);
  }
  const clamped = Math.max(GAUGE_MIN_WPM, Math.min(GAUGE_MAX_WPM, wpm));
  return Math.round(((clamped - GAUGE_MIN_WPM) / (GAUGE_MAX_WPM - GAUGE_MIN_WPM)) * 1000) / 10;
}

function formatWordsPerHour(wpm: number): string {
  return Math.round(wpm * 60).toLocaleString("en-US");
}

function getBookStatusMeta(sampleCount: number): {
  readonly label: string;
  readonly variant: "success" | "accent" | "neutral";
} {
  if (sampleCount >= SPEED_CALIBRATED_MIN_SAMPLES) {
    return { label: "Calibrated", variant: "success" };
  }
  if (sampleCount >= SPEED_ESTIMATING_MIN_SAMPLES) {
    return { label: "Estimating", variant: "accent" };
  }
  return { label: "Learning", variant: "neutral" };
}

export interface BookReadingSpeedEntry {
  readonly bookId: string;
  readonly title: string;
  readonly format?: string | undefined;
  readonly snapshot: ReadingSpeedSnapshot;
}

export interface ReadingSpeedCardProps {
  readonly globalWpm: number | null | undefined;
  readonly books: readonly BookReadingSpeedEntry[];
  /** Hide the nested per-book list when the parent view already renders a combined book breakdown. */
  readonly hideBookBreakdown?: boolean;
}

export function ReadingSpeedCard({
  globalWpm,
  books,
  hideBookBreakdown = false,
}: ReadingSpeedCardProps) {
  const { openContextMenu } = useContextMenu();
  const calibratedBooks = books.filter(
    (b) => b.snapshot.sampleCount >= SPEED_CALIBRATED_MIN_SAMPLES,
  );
  const totalSamples = books.reduce((sum, b) => sum + b.snapshot.sampleCount, 0);
  const hasGlobalWpm =
    typeof globalWpm === "number" && Number.isFinite(globalWpm) && globalWpm >= 60;
  const displayWpm = hasGlobalWpm ? Math.round(globalWpm) : DEFAULT_BASELINE_WPM;
  const paceBand = classifyReadingPace(displayWpm);
  const markerPct = toGaugePercent(displayWpm);
  const baselinePct = toGaugePercent(DEFAULT_BASELINE_WPM);

  const overallStatus =
    calibratedBooks.length > 0 || (hasGlobalWpm && totalSamples >= SPEED_CALIBRATED_MIN_SAMPLES)
      ? { label: "Calibrated", variant: "success" as const }
      : hasGlobalWpm || totalSamples >= SPEED_ESTIMATING_MIN_SAMPLES
        ? { label: "Estimating", variant: "accent" as const }
        : { label: "Baseline", variant: "neutral" as const };

  const visibleBooks = [...books]
    .filter((b) => b.snapshot.emaWpm !== null)
    .sort((a, b) => b.snapshot.updatedAt.localeCompare(a.snapshot.updatedAt))
    .slice(0, 5);

  return (
    <section
      aria-label="Reading speed"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, {
          label: "Reading speed",
          items: [
            {
              kind: "action",
              id: "copy-global-wpm",
              label: "Copy reading speed",
              icon: <Copy className="size-4" strokeWidth={1.9} />,
              onSelect: () => {
                void copyTextToClipboard(`${displayWpm} words per minute`);
              },
            },
          ],
        });
      }}
      className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-6 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Gauge
              className="size-4 text-[var(--ns-accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
              Reading speed
            </h3>
            <Badge variant={overallStatus.variant}>{overallStatus.label}</Badge>
          </div>
          <p className="m-0 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            {overallStatus.label === "Baseline"
              ? "Read a few pages in a row to personalize your reading speed."
              : `Estimated from your page turns while ignoring pauses and skips (${paceBand.label} pace).`}
          </p>
        </div>

        <div className="flex items-baseline gap-2">
          <span
            data-selectable="true"
            className="select-text text-[2rem] font-normal leading-none tracking-[-0.02em] text-[var(--foreground)] tabular-nums sm:text-[2.75rem]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {overallStatus.label === "Baseline" ? (
              <span>~{displayWpm}</span>
            ) : (
              <CountUp value={displayWpm} />
            )}
          </span>
          <span
            title="Words per minute"
            className="font-sans text-[0.8125rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]"
          >
            WPM
          </span>
        </div>
      </div>

      {/* Pace spectrum gauge */}
      <div className="flex flex-col gap-2.5">
        <div className="relative flex h-2.5 w-full items-center rounded-full bg-[var(--background)]">
          {/* Filled track up to reader's WPM */}
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{
              width: `${markerPct}%`,
              backgroundColor:
                overallStatus.label === "Baseline" ? "var(--dot-inactive)" : "var(--ns-accent)",
            }}
          />
          {/* Adult silent reading average tick (238 WPM) */}
          <div
            aria-hidden="true"
            title={`Average adult reading speed (${DEFAULT_BASELINE_WPM} words per minute)`}
            className="absolute top-[-3px] bottom-[-3px] w-px bg-[var(--muted-foreground)]/50"
            style={{ left: `${baselinePct}%` }}
          />
          {/* Active reader marker dot */}
          <div
            aria-hidden="true"
            className="absolute size-4 -translate-x-1/2 rounded-full border-2 border-[var(--surface-soft)] shadow-xs transition-[left] duration-300"
            style={{
              left: `${markerPct}%`,
              backgroundColor:
                overallStatus.label === "Baseline" ? "var(--muted-foreground)" : "var(--ns-accent)",
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-0.5 font-sans text-[0.7rem] text-[var(--muted-foreground)] sm:grid-cols-4 sm:gap-2">
          {PACE_BANDS.map((band) => {
            const isActive = paceBand.id === band.id;
            return (
              <div
                key={band.id}
                className={
                  isActive ? "flex flex-col font-medium text-[var(--foreground)]" : "flex flex-col"
                }
              >
                <span>{band.label}</span>
                <span className="tabular-nums opacity-75">{band.rangeLabel}</span>
              </div>
            );
          })}
        </div>

        <p className="m-0 font-sans text-[0.7rem] text-[var(--muted-foreground)] tabular-nums">
          Vertical tick marks the {DEFAULT_BASELINE_WPM} words per minute (WPM) average for silent
          adult reading.
        </p>
      </div>

      {/* Supporting pace stats */}
      <dl className="m-0 grid grid-cols-1 gap-3 rounded-[14px] bg-[var(--background)]/60 px-3.5 py-3 sm:grid-cols-3 sm:gap-4 sm:px-5 sm:py-3.5">
        <div className="flex flex-col gap-0.5">
          <dt className="font-sans text-[0.7rem] font-medium text-[var(--muted-foreground)]">
            Reading pace
          </dt>
          <dd className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
            {paceBand.label}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-sans text-[0.7rem] font-medium text-[var(--muted-foreground)]">
            Per hour
          </dt>
          <dd className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)] tabular-nums">
            {formatWordsPerHour(displayWpm)}{" "}
            <span className="text-[0.75rem] font-normal text-[var(--muted-foreground)]">
              words per hour
            </span>
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-sans text-[0.7rem] font-medium text-[var(--muted-foreground)]">
            Readings counted
          </dt>
          <dd className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)] tabular-nums">
            {totalSamples}
          </dd>
        </div>
      </dl>

      {/* Per-book pace breakdown when available */}
      {!hideBookBreakdown && visibleBooks.length > 0 && (
        <div className="flex flex-col gap-3">
          <Separator />
          <div className="flex items-center justify-between gap-2">
            <h4 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
              By book
            </h4>
            <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
              {calibratedBooks.length} ready
            </span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {visibleBooks.map((entry) => {
              const status = getBookStatusMeta(entry.snapshot.sampleCount);
              const bookWpm = Math.round(entry.snapshot.emaWpm ?? DEFAULT_BASELINE_WPM);
              return (
                <li
                  key={entry.bookId}
                  onContextMenu={(event) => {
                    if (shouldAllowNativeContextMenu(event.target)) {
                      return;
                    }
                    openContextMenu(event, {
                      label: entry.title,
                      items: [
                        {
                          kind: "action",
                          id: `copy-speed-book-id-${entry.bookId}`,
                          label: "Copy book ID",
                          icon: <Copy className="size-4" strokeWidth={1.9} />,
                          onSelect: () => {
                            void copyTextToClipboard(entry.bookId);
                          },
                        },
                        {
                          kind: "action",
                          id: `copy-speed-wpm-${entry.bookId}`,
                          label: "Copy speed",
                          icon: <Copy className="size-4" strokeWidth={1.9} />,
                          onSelect: () => {
                            void copyTextToClipboard(`${bookWpm} WPM`);
                          },
                        },
                      ],
                    });
                  }}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] px-3 py-2 transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      data-selectable="true"
                      className="select-text truncate text-[0.9375rem] text-[var(--foreground)]"
                      style={{ fontFamily: "var(--font-display)" }}
                    >
                      {entry.title}
                    </span>
                    {entry.format && (
                      <Badge variant="neutral" className="shrink-0 uppercase tracking-wide">
                        {entry.format}
                      </Badge>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 font-sans text-[0.8125rem] tabular-nums">
                    <Badge variant={status.variant}>{status.label}</Badge>
                    <span
                      data-selectable="true"
                      className="select-text font-medium text-[var(--foreground)]"
                    >
                      {bookWpm} WPM
                    </span>
                    <span className="text-[0.75rem] text-[var(--muted-foreground)]">
                      {entry.snapshot.sampleCount}{" "}
                      {entry.snapshot.sampleCount === 1 ? "reading" : "readings"}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
