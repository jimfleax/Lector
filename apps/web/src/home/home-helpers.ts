import type {
  ActivityStatsSummary,
  BookFormat,
  BookRecord,
  VocabularyEntry,
} from "@lector/contracts";

export type GreetingPeriod = "morning" | "afternoon" | "evening";

export interface BookPosterPalette {
  readonly bg: string;
  readonly fg: string;
}

export interface HomeMetricLine {
  readonly id: string;
  readonly value: string;
  readonly label: string;
}

export interface ComputeHomeMetricsInput {
  readonly booksCount: number;
  readonly booksHasMore?: boolean;
  readonly summary?: ActivityStatsSummary | null;
  readonly vocabEntries?: readonly VocabularyEntry[];
  readonly vocabHasMore?: boolean;
  readonly timeZone?: string;
  readonly now?: Date;
}

const MIN_PROGRESS_DOTS = 6;
const DEFAULT_PROGRESS_DOTS = 14;
const MAX_PROGRESS_DOTS = 26;
const VOCAB_TODAY_THRESHOLD = 10;

/**
 * Rough format multipliers to convert raw file size into comparable text-length
 * weight when persisted word/page counts are unavailable on the shelf.
 * PDFs embed fixed layout/fonts, HTML has markup overhead, and EPUB zips text.
 */
const FORMAT_BYTE_WEIGHT: Readonly<Record<BookFormat, number>> = {
  epub: 1.4,
  txt: 1,
  html: 0.55,
  pdf: 0.25,
};

const STANDALONE_MIN_WEIGHT = 25_000;
const STANDALONE_MAX_WEIGHT = 4_000_000;
const DAMPING_FULL_SPAN_LOG = Math.log10(8);

export interface ShelfLengthScale {
  readonly minLog: number;
  readonly maxLog: number;
  readonly spanFactor: number;
  readonly bookCount: number;
}

export interface ProgressDotCountOptions {
  readonly format?: BookFormat | undefined;
  readonly lengthUnits?: number | undefined;
  readonly shelfScale?: ShelfLengthScale | null | undefined;
}

const POSTER_PALETTES: readonly BookPosterPalette[] = [
  { bg: "#dfe6f2", fg: "#263f6e" },
  { bg: "#e3ece6", fg: "#2e4e3c" },
  { bg: "#ede4e2", fg: "#62352f" },
  { bg: "#ece8dc", fg: "#5b4a26" },
  { bg: "#e6e3ee", fg: "#463869" },
  { bg: "#dde9eb", fg: "#244e56" },
  { bg: "#e8e6e2", fg: "#3d3a34" },
  { bg: "#e2e6ec", fg: "#2c3d59" },
];

const LEADING_ARTICLES = new Set(["the", "a", "an"]);
const MONOGRAM_STOPWORDS = new Set(["the", "a", "an", "of", "to", "in", "and", "for", "on", "by"]);

export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDateKeyInTimeZone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fall back to local calendar date for invalid timezones.
  }
  return formatLocalDateKey(date);
}

function formatTotalDurationShort(durationMs: number): string {
  const totalMinutes = Math.round(durationMs / 60_000);
  if (durationMs > 0 && totalMinutes === 0) {
    return "<1m";
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) {
    return `${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return `${hours}h`;
  }
  return `${mins}m`;
}

export function getGreetingPeriod(date: Date = new Date()): GreetingPeriod {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) {
    return "morning";
  }
  if (hour >= 12 && hour < 17) {
    return "afternoon";
  }
  return "evening";
}

export function extractFirstName(name?: string | null): string | null {
  if (!name) {
    return null;
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return null;
  }
  const firstToken = trimmed.split(/\s+/)[0];
  return firstToken && firstToken.length > 0 ? firstToken : null;
}

export function getGreetingPrefix(date: Date = new Date()): string {
  const period = getGreetingPeriod(date);
  return period === "morning"
    ? "Good morning"
    : period === "afternoon"
      ? "Good afternoon"
      : "Good evening";
}

export function formatGreeting(name?: string | null, date: Date = new Date()): string {
  const firstName = extractFirstName(name);
  const prefix = getGreetingPrefix(date);
  return firstName ? `${prefix}, ${firstName}!` : `${prefix}!`;
}

export function getEmptyReadingPrompt(date: Date = new Date()): string {
  const period = getGreetingPeriod(date);
  if (period === "morning") {
    return "Start your day with a book?";
  }
  if (period === "afternoon") {
    return "A quiet chapter this afternoon?";
  }
  return "Let’s call it a day with a book?";
}

export function sortBooksForHome(books: readonly BookRecord[]): readonly BookRecord[] {
  return [...books].sort((a, b) => {
    const aReading = a.status === "reading" ? 0 : 1;
    const bReading = b.status === "reading" ? 0 : 1;
    if (aReading !== bReading) {
      return aReading - bReading;
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function computeBookLengthWeight(
  fileSizeBytes?: number,
  format?: BookFormat,
  lengthUnits?: number,
): number | null {
  if (lengthUnits !== undefined && Number.isFinite(lengthUnits) && lengthUnits > 0) {
    return lengthUnits;
  }
  if (fileSizeBytes === undefined || !Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    return null;
  }
  const factor = format ? FORMAT_BYTE_WEIGHT[format] : 1;
  return Math.max(1, fileSizeBytes * factor);
}

/**
 * Builds a shelf-relative log scale across the visible books.
 * Uses a damping factor so two nearly identical books stay visually close,
 * while a real short-story-to-epic spread (≥ ~8× ratio) fills MIN..MAX dots.
 */
export function computeShelfLengthScale(
  books: readonly Pick<BookRecord, "fileSizeBytes" | "format">[],
): ShelfLengthScale | null {
  const logs: number[] = [];
  for (const book of books) {
    const weight = computeBookLengthWeight(book.fileSizeBytes, book.format);
    if (weight !== null) {
      logs.push(Math.log10(weight));
    }
  }
  if (logs.length < 2) {
    return null;
  }
  const minLog = Math.min(...logs);
  const maxLog = Math.max(...logs);
  const span = maxLog - minLog;
  if (!Number.isFinite(span) || span <= 0) {
    return null;
  }
  const spanFactor = Math.min(1, span / DAMPING_FULL_SPAN_LOG);
  return {
    minLog,
    maxLog,
    spanFactor,
    bookCount: logs.length,
  };
}

export function computeProgressDotCount(
  fileSizeBytes?: number,
  options?: ProgressDotCountOptions,
): number {
  const weight = computeBookLengthWeight(fileSizeBytes, options?.format, options?.lengthUnits);
  if (weight === null) {
    return DEFAULT_PROGRESS_DOTS;
  }
  const logWeight = Math.log10(weight);
  const shelfScale = options?.shelfScale;
  if (shelfScale && shelfScale.maxLog > shelfScale.minLog) {
    const normalized = Math.min(
      1,
      Math.max(0, (logWeight - shelfScale.minLog) / (shelfScale.maxLog - shelfScale.minLog)),
    );
    const fullSpreadDots = MIN_PROGRESS_DOTS + normalized * (MAX_PROGRESS_DOTS - MIN_PROGRESS_DOTS);
    return Math.round(
      DEFAULT_PROGRESS_DOTS + (fullSpreadDots - DEFAULT_PROGRESS_DOTS) * shelfScale.spanFactor,
    );
  }
  // Standalone fallback calibrated for typical ebooks (~25 KB .. ~4 MB adjusted weight).
  const minLog = Math.log10(STANDALONE_MIN_WEIGHT);
  const maxLog = Math.log10(STANDALONE_MAX_WEIGHT);
  const ratio = Math.min(1, Math.max(0, (logWeight - minLog) / (maxLog - minLog)));
  return Math.round(MIN_PROGRESS_DOTS + ratio * (MAX_PROGRESS_DOTS - MIN_PROGRESS_DOTS));
}

export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getBookPosterPalette(title: string): BookPosterPalette {
  const index = hashString(title.trim().toLowerCase()) % POSTER_PALETTES.length;
  return POSTER_PALETTES[index] ?? { bg: "#dfe6f2", fg: "#263f6e" };
}

export function getBookMonogram(title: string): string {
  const words = title
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9\p{L}]/gu, ""))
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return "L";
  }
  const withoutLeading =
    words.length > 1 && LEADING_ARTICLES.has((words[0] ?? "").toLowerCase())
      ? words.slice(1)
      : words;
  const significant = withoutLeading.filter((word) => !MONOGRAM_STOPWORDS.has(word.toLowerCase()));
  const pool = significant.length > 0 ? significant : withoutLeading;
  const first = pool[0]?.[0] ?? "L";
  const second = pool[1]?.[0] ?? "";
  return `${first}${second}`.toUpperCase();
}

export function computeHomeMetrics(input: ComputeHomeMetricsInput): readonly HomeMetricLine[] {
  const {
    booksCount,
    booksHasMore = false,
    summary = null,
    vocabEntries = [],
    vocabHasMore = false,
    timeZone,
    now = new Date(),
  } = input;

  // Match the backend's bucket timezone (defaults to "UTC" in @lector/domain when goals.timezone is unset).
  const bucketTimeZone = timeZone && timeZone.trim().length > 0 ? timeZone.trim() : "UTC";
  const bucketTodayKey = formatDateKeyInTimeZone(now, bucketTimeZone);
  const todayBucket = summary?.dailyBuckets.find((bucket) => bucket.date === bucketTodayKey);

  const pagesToday =
    todayBucket !== undefined
      ? todayBucket.pagesRead
      : summary?.goalProgress.dailyPages !== undefined
        ? Math.round(summary.goalProgress.dailyPages.actual)
        : 0;

  const todayDurationMs =
    todayBucket !== undefined
      ? todayBucket.durationMs
      : summary?.goalProgress.dailyMinutes !== undefined
        ? Math.max(0, summary.goalProgress.dailyMinutes.actual * 60_000)
        : 0;

  const totalDurationMs = summary?.totalDurationMs ?? 0;
  const streakDays = summary?.currentStreakDays ?? 0;

  const activeVocab = vocabEntries.filter((entry) => entry.deletedAt == null);
  let vocabTodayCount = 0;
  for (const entry of activeVocab) {
    const createdDate = new Date(entry.createdAt);
    if (
      !Number.isNaN(createdDate.getTime()) &&
      formatDateKeyInTimeZone(createdDate, bucketTimeZone) === bucketTodayKey
    ) {
      vocabTodayCount += 1;
    }
  }
  const vocabTotalCount = activeVocab.length;

  const lines: HomeMetricLine[] = [];

  if (pagesToday > 0) {
    lines.push({
      id: "pages-today",
      value: `${pagesToday}`,
      label: pagesToday === 1 ? "page read today" : "pages read today",
    });
  }

  if (todayDurationMs > 0) {
    const roundedMinutes = Math.round(todayDurationMs / 60_000);
    lines.push({
      id: "minutes-today",
      value: roundedMinutes === 0 ? "<1" : `${roundedMinutes}`,
      label: "min read today",
    });
  } else if (totalDurationMs > 0) {
    lines.push({
      id: "minutes-total",
      value: formatTotalDurationShort(totalDurationMs),
      label: "read total",
    });
  }

  if (vocabTodayCount > VOCAB_TODAY_THRESHOLD) {
    lines.push({
      id: "vocab-today",
      value: `${vocabTodayCount}`,
      label: "words saved today",
    });
  } else if (vocabTotalCount > 0) {
    lines.push({
      id: "vocab-total",
      value: vocabHasMore ? `${vocabTotalCount}+` : `${vocabTotalCount}`,
      label: "words saved",
    });
  }

  if (booksCount > 0) {
    lines.push({
      id: "books-shelf",
      value: booksHasMore ? `${booksCount}+` : `${booksCount}`,
      label: booksCount === 1 && !booksHasMore ? "book on the shelf" : "books on the shelf",
    });
  }

  if (streakDays > 0) {
    lines.push({
      id: "streak",
      value: `${streakDays}`,
      label: "day streak",
    });
  }

  return lines;
}
