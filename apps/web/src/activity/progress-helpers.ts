import type {
  ActivityBookBreakdownItem,
  ActivityFormatBreakdownItem,
  ActivityStatsSummary,
  BookRecord,
  ReadingSession,
} from "@lector/contracts";
import { formatDateKeyInTimeZone } from "../home/home-helpers.js";

export type DailyChartMetric = "minutes" | "pages" | "progress";
export type BookBreakdownMetric = "time" | "pages";

export function formatDurationMs(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}s`;
}

export function formatPercent(ratio: number): string {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  return `${parts[1]}/${parts[2]}`;
}

const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getCachedDateTimeFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}|${options.timeZone ?? ""}|${options.month ?? ""}|${options.day ?? ""}|${options.year ?? ""}|${options.hour ?? ""}|${options.minute ?? ""}|${String(options.hour12 ?? "")}`;
  const existing = dateTimeFormatterCache.get(key);
  if (existing) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  dateTimeFormatterCache.set(key, formatter);
  return formatter;
}

export function formatReadableDateKey(
  dateKey: string,
  timeZone?: string,
  now: Date = new Date(),
): string {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateKey;
  }
  const [year, month, day] = parts as [number, number, number];
  const tz = timeZone && timeZone.trim().length > 0 ? resolveSafeTimeZone(timeZone) : "UTC";
  const todayKey = formatDateKeyInTimeZone(now, tz);
  const yesterdayDate = new Date(now.getTime() - 86_400_000);
  const yesterdayKey = formatDateKeyInTimeZone(yesterdayDate, tz);

  if (dateKey === todayKey) {
    return "Today";
  }
  if (dateKey === yesterdayKey) {
    return "Yesterday";
  }
  const dateObj = new Date(Date.UTC(year, month - 1, day));
  const sameYear = year === now.getUTCFullYear();
  try {
    return getCachedDateTimeFormatter("en-US", {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: "UTC",
    }).format(dateObj);
  } catch {
    return dateKey;
  }
}

export function formatHumanDayLabel(
  isoTimestamp: string,
  timeZone?: string,
  now: Date = new Date(),
): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp;
  }
  const tz = resolveSafeTimeZone(timeZone);
  const entryKey = formatDateKeyInTimeZone(parsed, tz);
  const todayKey = formatDateKeyInTimeZone(now, tz);
  const yesterdayKey = formatDateKeyInTimeZone(new Date(now.getTime() - 86_400_000), tz);
  if (entryKey === todayKey) {
    return "Today";
  }
  if (entryKey === yesterdayKey) {
    return "Yesterday";
  }
  try {
    const sameYear = parsed.getUTCFullYear() === now.getUTCFullYear();
    return getCachedDateTimeFormatter("en-US", {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: tz,
    }).format(parsed);
  } catch {
    return entryKey;
  }
}

export function resolveSafeTimeZone(timeZone?: string): string {
  if (timeZone && timeZone.trim().length > 0) {
    const trimmed = timeZone.trim();
    try {
      getCachedDateTimeFormatter("en-US", { timeZone: trimmed });
      return trimmed;
    } catch {
      return "UTC";
    }
  }
  try {
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (localTz && localTz.length > 0) {
      return localTz;
    }
  } catch {
    // Fallback to UTC
  }
  return "UTC";
}

function formatClockTime(isoTimestamp: string, resolvedTimeZone: string): string | null {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  try {
    return getCachedDateTimeFormatter("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: resolvedTimeZone,
    }).format(parsed);
  } catch {
    return null;
  }
}

export function formatTimeRange(
  startedAt: string,
  endedAt?: string | null,
  timeZone?: string,
): string {
  const tz = resolveSafeTimeZone(timeZone);
  const startLabel = formatClockTime(startedAt, tz);
  if (!startLabel) {
    return "";
  }
  if (!endedAt) {
    return startLabel;
  }
  const endLabel = formatClockTime(endedAt, tz);
  if (!endLabel || endLabel === startLabel) {
    return startLabel;
  }
  return `${startLabel} – ${endLabel}`;
}

export interface ConsistencyCell {
  readonly date: string;
  readonly label: string;
  readonly durationMs: number;
  readonly pagesRead: number;
  readonly progressDelta: number;
  readonly sessionCount: number;
  readonly intensity: 0 | 1 | 2 | 3 | 4;
  readonly isToday: boolean;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return dateKey;
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

/**
 * Builds a trailing `days`-day dot-matrix consistency strip from daily buckets.
 * Uses the bucket timezone (defaults to UTC, matching `@lector/domain`).
 */
export function buildConsistencyStrip(
  buckets: ActivityStatsSummary["dailyBuckets"],
  days = 28,
  timeZone?: string,
  now: Date = new Date(),
): readonly ConsistencyCell[] {
  const bucketTimeZone = timeZone && timeZone.trim().length > 0 ? timeZone.trim() : "UTC";
  const todayKey = formatDateKeyInTimeZone(now, bucketTimeZone);
  const byDate = new Map(buckets.map((bucket) => [bucket.date, bucket]));

  // Anchor the strip end on the latest of today or the most recent bucket so fixtures
  // and past date ranges remain visually meaningful.
  const latestBucketDate = buckets.reduce<string | null>(
    (latest, bucket) => (latest === null || bucket.date > latest ? bucket.date : latest),
    null,
  );
  const anchorKey =
    latestBucketDate !== null && latestBucketDate > todayKey ? latestBucketDate : todayKey;

  const maxDurationMs = Math.max(1, ...buckets.map((bucket) => bucket.durationMs));

  const cells: ConsistencyCell[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = shiftDateKey(anchorKey, -offset);
    const bucket = byDate.get(date);
    const durationMs = bucket?.durationMs ?? 0;
    let intensity: 0 | 1 | 2 | 3 | 4 = 0;
    if (durationMs > 0) {
      const ratio = durationMs / maxDurationMs;
      if (ratio >= 0.75) {
        intensity = 4;
      } else if (ratio >= 0.45) {
        intensity = 3;
      } else if (ratio >= 0.2) {
        intensity = 2;
      } else {
        intensity = 1;
      }
    }
    cells.push({
      date,
      label: formatShortDate(date),
      durationMs,
      pagesRead: bucket?.pagesRead ?? 0,
      progressDelta: bucket?.progressDelta ?? 0,
      sessionCount: bucket?.sessionCount ?? 0,
      intensity,
      isToday: date === todayKey,
    });
  }
  return cells;
}

export interface FormatShareItem extends ActivityFormatBreakdownItem {
  readonly shareRatio: number;
  readonly sharePercent: number;
  readonly color: string;
}

const FORMAT_SERIES_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--muted-foreground)",
] as const;

export function computeFormatShares(
  items: readonly ActivityFormatBreakdownItem[],
): readonly FormatShareItem[] {
  const sorted = [...items].sort((a, b) => b.durationMs - a.durationMs);
  const totalDurationMs = sorted.reduce((sum, item) => sum + Math.max(0, item.durationMs), 0);
  return sorted.map((item, index) => {
    const ratio = totalDurationMs > 0 ? Math.max(0, item.durationMs) / totalDurationMs : 0;
    return {
      ...item,
      shareRatio: ratio,
      sharePercent: Math.round(ratio * 100),
      color: FORMAT_SERIES_COLORS[index % FORMAT_SERIES_COLORS.length] ?? "var(--chart-1)",
    };
  });
}

export interface BookShareItem extends ActivityBookBreakdownItem {
  readonly barRatio: number;
  readonly calibratedWpm: number | null;
}

export function computeBookShares(
  items: readonly ActivityBookBreakdownItem[],
  metric: BookBreakdownMetric,
  calibratedWpmByBookId?: ReadonlyMap<string, number>,
): readonly BookShareItem[] {
  const metricValue = (item: ActivityBookBreakdownItem) =>
    metric === "time" ? Math.max(0, item.durationMs) : Math.max(0, item.pagesRead);
  const sorted = [...items].sort((a, b) => metricValue(b) - metricValue(a));
  const maxValue = Math.max(1, ...sorted.map(metricValue));
  return sorted.map((item) => ({
    ...item,
    barRatio: Math.max(0, Math.min(1, metricValue(item) / maxValue)),
    calibratedWpm: calibratedWpmByBookId?.get(item.bookId) ?? null,
  }));
}

export interface ResolvedSitting {
  readonly publicId: string;
  readonly bookId: string;
  readonly title: string;
  readonly format?: string | undefined;
  readonly startedAt: string;
  readonly endedAt?: string | null | undefined;
  readonly dateKey: string;
  readonly dayLabel: string;
  readonly timeRange: string;
  readonly durationMs: number;
  readonly durationRatio: number;
  readonly pagesRead: number;
  readonly startProgress?: number | undefined;
  readonly endProgress?: number | undefined;
  readonly source: ReadingSession["source"];
  readonly estimationMethod: ReadingSession["estimationMethod"];
}

export interface GroupedSittings {
  readonly dayLabel: string;
  readonly dateKey: string;
  readonly items: readonly ResolvedSitting[];
}

export interface SessionBookMeta {
  readonly title: string;
  readonly format?: string | undefined;
}

export function buildBookMetaMap(
  books?: readonly BookRecord[],
  bookBreakdown?: readonly ActivityBookBreakdownItem[],
): Map<string, SessionBookMeta> {
  const map = new Map<string, SessionBookMeta>();
  for (const book of books ?? []) {
    map.set(book.publicId, { title: book.title, format: book.format });
  }
  for (const item of bookBreakdown ?? []) {
    if (!map.has(item.bookId)) {
      map.set(item.bookId, { title: item.title, format: item.format });
    }
  }
  return map;
}

export function resolveVisibleSittings(
  sessions: readonly ReadingSession[],
  bookMetaById: ReadonlyMap<string, SessionBookMeta>,
  timeZone?: string,
  now: Date = new Date(),
): {
  readonly sittings: readonly ResolvedSitting[];
  readonly hiddenEmptyCount: number;
  readonly hasMultipleSources: boolean;
} {
  const tz = resolveSafeTimeZone(timeZone);
  const nonEmpty = sessions.filter((s) => s.durationMs > 0 || s.activeEventCount > 0);
  const hiddenEmptyCount = sessions.length - nonEmpty.length;
  const sorted = [...nonEmpty].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const sources = new Set(sorted.map((s) => s.source));
  const maxDurationMs = Math.max(1, ...sorted.map((s) => s.durationMs));

  const sittings: ResolvedSitting[] = sorted.map((session) => {
    const meta = bookMetaById.get(session.bookId);
    const parsed = new Date(session.startedAt);
    const dateKey = Number.isNaN(parsed.getTime())
      ? session.startedAt.slice(0, 10)
      : formatDateKeyInTimeZone(parsed, tz);
    return {
      publicId: session.publicId,
      bookId: session.bookId,
      title: meta?.title ?? "Book from your shelf",
      format: meta?.format,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      dateKey,
      dayLabel: formatHumanDayLabel(session.startedAt, tz, now),
      timeRange: formatTimeRange(session.startedAt, session.endedAt, tz),
      durationMs: session.durationMs,
      durationRatio: Math.max(0.06, Math.min(1, session.durationMs / maxDurationMs)),
      pagesRead: session.pagesRead ?? 0,
      ...(session.startProgress !== undefined ? { startProgress: session.startProgress } : {}),
      ...(session.endProgress !== undefined ? { endProgress: session.endProgress } : {}),
      source: session.source,
      estimationMethod: session.estimationMethod,
    };
  });

  return {
    sittings,
    hiddenEmptyCount,
    hasMultipleSources: sources.size > 1,
  };
}

export function groupSittingsByDay(
  sittings: readonly ResolvedSitting[],
): readonly GroupedSittings[] {
  const groups: Array<{ dayLabel: string; dateKey: string; items: ResolvedSitting[] }> = [];
  for (const sitting of sittings) {
    const last = groups[groups.length - 1];
    if (last && last.dateKey === sitting.dateKey) {
      last.items.push(sitting);
    } else {
      groups.push({
        dateKey: sitting.dateKey,
        dayLabel: sitting.dayLabel,
        items: [sitting],
      });
    }
  }
  return groups;
}
