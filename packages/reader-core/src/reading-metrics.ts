/**
 * @lector/reader-core — Kindle-compatible location calculation, word-weighted
 * book metrics index, trustworthy reading speed estimation, and progress metric
 * formatting.
 *
 * RULE: Zero electron, mongoose, hono, persistence, DOM, or node:* imports.
 */

// ============================================================================
// Kindle Location (Cloud Reader / MOBI7 `locationFromPosition` convention)
// ============================================================================

/**
 * Legacy Amazon Cloud Reader `locationFromPosition` uses
 * `floor((byteOffset * 2) / 300) + 1`, equivalent to 150 uncompressed bytes
 * per location unit (1-indexed).
 */
export const KINDLE_BYTES_PER_LOCATION = 150;

/**
 * Computes a 1-indexed Kindle-style location number from a linear UTF-8 byte
 * offset in the book's content stream.
 */
export function calculateLocationFromByteOffset(byteOffset: number): number {
  const safeBytes = Number.isFinite(byteOffset) && byteOffset > 0 ? byteOffset : 0;
  return Math.floor((safeBytes * 2) / 300) + 1;
}

/** Computes total 1-indexed Kindle-style locations for a book byte length. */
export function calculateTotalLocations(totalBytes: number): number {
  return Math.max(1, calculateLocationFromByteOffset(totalBytes));
}

function utf8BytesForCodePoint(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

/**
 * Counts the exact UTF-8 byte length of `text` up to `utf16EndOffset` without
 * allocating an intermediate `Uint8Array`. Handles UTF-16 surrogate pairs.
 */
export function computeUtf8ByteOffset(text: string, utf16EndOffset: number): number {
  const limit = Number.isFinite(utf16EndOffset)
    ? Math.max(0, Math.min(text.length, Math.floor(utf16EndOffset)))
    : 0;
  let bytes = 0;
  for (let i = 0; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < limit) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
        continue;
      }
    }
    bytes += utf8BytesForCodePoint(code);
  }
  return bytes;
}

/** Counts the exact UTF-8 byte length of `text`. */
export function computeUtf8ByteLength(text: string): number {
  return computeUtf8ByteOffset(text, text.length);
}

// ============================================================================
// Word Counting & Book Metrics Index
// ============================================================================

const WORD_TOKEN_RE = /[\p{L}\p{N}]+(?:['’'-][\p{L}\p{N}]+)*/gu;

/** Counts human-readable words across scripts, splitting on punctuation and dashes. */
export function countWords(text: string): number {
  if (!text) return 0;
  const matches = text.match(WORD_TOKEN_RE);
  return matches ? matches.length : 0;
}

export interface BookMetricSection {
  readonly id: string;
  readonly href?: string | undefined;
  readonly byteLength: number;
  readonly wordCount: number;
}

export interface BookMetricChapter {
  readonly id: string;
  readonly label: string;
  readonly startSectionIndex: number;
}

export interface NormalizedBookChapter {
  readonly id: string;
  readonly label: string;
  readonly startSectionIndex: number;
  readonly endSectionIndex: number;
  readonly totalWords: number;
}

export interface BookMetricsIndex {
  readonly sections: readonly BookMetricSection[];
  readonly cumulativeBytes: readonly number[];
  readonly cumulativeWords: readonly number[];
  readonly chapters: readonly NormalizedBookChapter[];
  readonly totalBytes: number;
  readonly totalWords: number;
  readonly totalLocations: number;
  readonly totalPages?: number | undefined;
  /** True when word counts were extracted from document text (false for unparsed PDFs). */
  readonly hasWordCounts: boolean;
}

export interface BookPositionRef {
  readonly sectionIndex: number;
  readonly localProgression: number;
  readonly page?: number | undefined;
}

export interface PositionMetrics {
  readonly sectionIndex: number;
  readonly byteOffset: number;
  readonly totalBytes: number;
  readonly byteProgression: number;
  readonly location: number;
  readonly totalLocations: number;
  readonly wordOffset: number;
  readonly bookWordsTotal: number;
  readonly bookWordsRemaining: number;
  readonly chapterIndex: number;
  readonly chapterLabel?: string | undefined;
  readonly chapterWordsTotal: number;
  readonly chapterWordsRemaining: number;
  readonly hasWordCounts: boolean;
  readonly page?: number | undefined;
  readonly totalPages?: number | undefined;
}

export interface LocationPositionResult {
  readonly sectionIndex: number;
  readonly localProgression: number;
  readonly globalProgression: number;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function sanitizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/**
 * Builds a deterministic, reflow-invariant metrics index over linear book
 * sections and optional chapter boundaries.
 */
export function buildBookMetricsIndex(
  sections: readonly BookMetricSection[],
  chapters?: readonly BookMetricChapter[],
  options?: { readonly totalPages?: number | undefined },
): BookMetricsIndex {
  const normalizedSections: BookMetricSection[] = sections.map((s) => ({
    ...s,
    byteLength: sanitizeNonNegative(s.byteLength),
    wordCount: sanitizeNonNegative(s.wordCount),
  }));

  const cumulativeBytes: number[] = [];
  const cumulativeWords: number[] = [];
  let runningBytes = 0;
  let runningWords = 0;

  for (const section of normalizedSections) {
    cumulativeBytes.push(runningBytes);
    cumulativeWords.push(runningWords);
    runningBytes += section.byteLength;
    runningWords += section.wordCount;
  }

  const totalBytes = runningBytes;
  const totalWords = runningWords;
  const totalLocations = calculateTotalLocations(totalBytes);

  const normalizedChapters: NormalizedBookChapter[] = [];
  if (normalizedSections.length > 0) {
    const rawChapters =
      chapters && chapters.length > 0
        ? [...chapters]
            .map((ch) => ({
              id: ch.id,
              label: ch.label,
              startSectionIndex: Math.max(
                0,
                Math.min(normalizedSections.length - 1, Math.floor(ch.startSectionIndex)),
              ),
            }))
            .sort((a, b) => a.startSectionIndex - b.startSectionIndex)
        : normalizedSections.map((s, idx) => ({
            id: s.id,
            label: `Section ${idx + 1}`,
            startSectionIndex: idx,
          }));

    // Deduplicate chapters starting at the exact same spine index (keep first).
    const deduped: typeof rawChapters = [];
    for (const ch of rawChapters) {
      const prev = deduped[deduped.length - 1];
      if (prev && prev.startSectionIndex === ch.startSectionIndex) {
        continue;
      }
      deduped.push(ch);
    }

    for (let i = 0; i < deduped.length; i += 1) {
      const current = deduped[i];
      if (!current) continue;
      const next = deduped[i + 1];
      const endSectionIndex = next ? next.startSectionIndex - 1 : normalizedSections.length - 1;
      const startWords = cumulativeWords[current.startSectionIndex] ?? 0;
      const endSectionBaseWords = cumulativeWords[endSectionIndex] ?? 0;
      const endSectionWords = normalizedSections[endSectionIndex]?.wordCount ?? 0;
      const chapterTotalWords = Math.max(0, endSectionBaseWords + endSectionWords - startWords);
      normalizedChapters.push({
        id: current.id,
        label: current.label,
        startSectionIndex: current.startSectionIndex,
        endSectionIndex,
        totalWords: chapterTotalWords,
      });
    }
  }

  return {
    sections: normalizedSections,
    cumulativeBytes,
    cumulativeWords,
    chapters: normalizedChapters,
    totalBytes,
    totalWords,
    totalLocations,
    ...(options?.totalPages !== undefined && options.totalPages > 0
      ? { totalPages: Math.floor(options.totalPages) }
      : {}),
    hasWordCounts: totalWords > 0,
  };
}

function findChapterIndex(
  chapters: readonly NormalizedBookChapter[],
  sectionIndex: number,
): number {
  if (chapters.length === 0) return -1;
  let result = 0;
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    if (!ch) continue;
    if (sectionIndex >= ch.startSectionIndex) {
      result = i;
    } else {
      break;
    }
  }
  return result;
}

/**
 * Resolves exact Kindle location, byte offset, and chapter/book word counts
 * for a given `(sectionIndex, localProgression)` position.
 */
export function resolvePositionMetrics(
  index: BookMetricsIndex,
  position: BookPositionRef,
): PositionMetrics {
  const sectionCount = index.sections.length;
  if (sectionCount === 0) {
    return {
      sectionIndex: 0,
      byteOffset: 0,
      totalBytes: index.totalBytes,
      byteProgression: 0,
      location: 1,
      totalLocations: index.totalLocations,
      wordOffset: 0,
      bookWordsTotal: index.totalWords,
      bookWordsRemaining: index.totalWords,
      chapterIndex: -1,
      chapterWordsTotal: 0,
      chapterWordsRemaining: 0,
      hasWordCounts: index.hasWordCounts,
      ...(position.page !== undefined ? { page: position.page } : {}),
      ...(index.totalPages !== undefined ? { totalPages: index.totalPages } : {}),
    };
  }

  const sectionIndex = Math.max(0, Math.min(sectionCount - 1, Math.floor(position.sectionIndex)));
  const localProg = clampUnit(position.localProgression);
  const section = index.sections[sectionIndex] as BookMetricSection;
  const baseBytes = index.cumulativeBytes[sectionIndex] ?? 0;
  const baseWords = index.cumulativeWords[sectionIndex] ?? 0;

  const byteOffset = Math.min(
    index.totalBytes,
    Math.round(baseBytes + localProg * section.byteLength),
  );
  const wordOffset = Math.min(
    index.totalWords,
    Math.round(baseWords + localProg * section.wordCount),
  );

  const location = Math.min(index.totalLocations, calculateLocationFromByteOffset(byteOffset));
  const byteProgression = index.totalBytes > 0 ? clampUnit(byteOffset / index.totalBytes) : 0;
  const bookWordsRemaining = Math.max(0, index.totalWords - wordOffset);

  const chapterIndex = findChapterIndex(index.chapters, sectionIndex);
  const chapter = chapterIndex >= 0 ? index.chapters[chapterIndex] : undefined;
  const chapterStartWords = chapter ? (index.cumulativeWords[chapter.startSectionIndex] ?? 0) : 0;
  const chapterWordsTotal = chapter?.totalWords ?? index.totalWords;
  const chapterWordsConsumed = Math.max(0, wordOffset - chapterStartWords);
  const chapterWordsRemaining = Math.max(0, chapterWordsTotal - chapterWordsConsumed);

  return {
    sectionIndex,
    byteOffset,
    totalBytes: index.totalBytes,
    byteProgression,
    location,
    totalLocations: index.totalLocations,
    wordOffset,
    bookWordsTotal: index.totalWords,
    bookWordsRemaining,
    chapterIndex,
    ...(chapter ? { chapterLabel: chapter.label } : {}),
    chapterWordsTotal,
    chapterWordsRemaining,
    hasWordCounts: index.hasWordCounts,
    ...(position.page !== undefined ? { page: position.page } : {}),
    ...(index.totalPages !== undefined ? { totalPages: index.totalPages } : {}),
  };
}

/**
 * Converts a 1-indexed Kindle-style location back to a section index, local
 * progression within that section, and overall byte-weighted progression.
 */
export function locationToPosition(
  index: BookMetricsIndex,
  targetLocation: number,
): LocationPositionResult {
  const sectionCount = index.sections.length;
  if (sectionCount === 0 || index.totalBytes <= 0) {
    return { sectionIndex: 0, localProgression: 0, globalProgression: 0 };
  }

  const clampedLoc = Number.isFinite(targetLocation)
    ? Math.max(1, Math.min(index.totalLocations, Math.floor(targetLocation)))
    : 1;
  const targetByte = Math.min(index.totalBytes, (clampedLoc - 1) * KINDLE_BYTES_PER_LOCATION);

  if (clampedLoc >= index.totalLocations) {
    return { sectionIndex: sectionCount - 1, localProgression: 1, globalProgression: 1 };
  }

  for (let i = 0; i < sectionCount; i += 1) {
    const section = index.sections[i] as BookMetricSection;
    const startByte = index.cumulativeBytes[i] ?? 0;
    const endByte = startByte + section.byteLength;
    if (targetByte < endByte || i === sectionCount - 1) {
      const localProgression =
        section.byteLength > 0 ? clampUnit((targetByte - startByte) / section.byteLength) : 0;
      const globalProgression = clampUnit(targetByte / index.totalBytes);
      return { sectionIndex: i, localProgression, globalProgression };
    }
  }

  return { sectionIndex: 0, localProgression: 0, globalProgression: 0 };
}

// ============================================================================
// Trustworthy Reading Speed Estimator
// ============================================================================

/**
 * Average adult silent reading speed across English fiction and non-fiction
 * (Brysbaert, 2019 meta-analysis).
 */
export const DEFAULT_BASELINE_WPM = 238;
export const DEFAULT_PAGE_LINGER_MS = 120_000;
export const MIN_PAGE_LINGER_MS = 120_000;
export const MAX_PAGE_LINGER_MS = 240_000;
export const PAGE_LINGER_MULTIPLIER = 2.5;
export const MIN_INTERVAL_MS = 3_000;
export const MAX_INTERVAL_MS = MAX_PAGE_LINGER_MS;

/**
 * Computes an adaptive page-linger idle timeout (ms):
 * - Defaults to 120s (matching KOReader's max page dwell limit).
 * - When page word count and reader WPM are known, allows up to 2.5× the
 *   expected dwell time, clamped to `[120s, 240s]` so dense pages get grace
 *   without letting real distractions poison timers or WPM calibration.
 */
export function computePageLingerTimeoutMs(options?: {
  readonly wordsPerPage?: number | undefined;
  readonly wpm?: number | undefined;
}): number {
  const words = options?.wordsPerPage;
  if (typeof words !== "number" || !Number.isFinite(words) || words <= 0) {
    return DEFAULT_PAGE_LINGER_MS;
  }
  const rawWpm = options?.wpm;
  const safeWpm =
    typeof rawWpm === "number" && Number.isFinite(rawWpm) && rawWpm >= 60 && rawWpm <= 900
      ? rawWpm
      : DEFAULT_BASELINE_WPM;
  const expectedMs = (words / safeWpm) * 60_000;
  return Math.round(
    Math.max(MIN_PAGE_LINGER_MS, Math.min(MAX_PAGE_LINGER_MS, expectedMs * PAGE_LINGER_MULTIPLIER)),
  );
}
export const MIN_WORD_DELTA = 20;
export const MAX_WORD_DELTA = 2_000;
export const MIN_VALID_WPM = 60;
export const MAX_VALID_WPM = 900;
export const SPEED_OUTLIER_MIN_SAMPLES = 6;
export const SPEED_MODIFIED_Z_THRESHOLD = 3.5;
export const SPEED_MAX_WINDOW_SIZE = 20;
export const SPEED_MEDIAN_SMOOTH_WINDOW = 5;
export const SPEED_EMA_ALPHA = 0.25;
export const SPEED_ESTIMATING_MIN_SAMPLES = 2;
export const SPEED_CALIBRATED_MIN_SAMPLES = 5;

export type ReadingSpeedStatus = "learning" | "estimating" | "calibrated";

export interface ReadingSpeedSampleInput {
  readonly timestampMs: number;
  readonly wordOffset: number;
  readonly sectionIndex?: number | undefined;
}

export interface ReadingSpeedRecordResult {
  readonly accepted: boolean;
  readonly reason?:
    | "anchored"
    | "reanchored"
    | "invalid-input"
    | "backward-or-zero"
    | "too-fast-turn"
    | "idle-timeout"
    | "tiny-delta"
    | "jump-delta"
    | "wpm-out-of-bounds"
    | "statistical-outlier";
  readonly sampleWpm?: number | undefined;
}

export interface ReadingSpeedSnapshot {
  readonly emaWpm: number | null;
  readonly recentWpms: readonly number[];
  readonly sampleCount: number;
  readonly globalBaselineWpm: number | null;
  readonly updatedAt: string;
}

export interface ReadingSpeedState {
  readonly effectiveWpm: number;
  readonly status: ReadingSpeedStatus;
  readonly sampleCount: number;
  readonly hasGlobalBaseline: boolean;
}

export interface ReadingSpeedEstimatorOptions {
  readonly globalBaselineWpm?: number | undefined;
  readonly snapshot?: ReadingSpeedSnapshot | undefined;
}

export interface ReadingSpeedEstimator {
  recordPosition(input: ReadingSpeedSampleInput): ReadingSpeedRecordResult;
  notifyJump(): void;
  notifyReflow(): void;
  pause(): void;
  reset(options?: { readonly includeGlobal?: boolean }): void;
  getState(): ReadingSpeedState;
  toSnapshot(nowIso?: string): ReadingSpeedSnapshot;
}

export function isValidWpm(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_VALID_WPM &&
    value <= MAX_VALID_WPM
  );
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return DEFAULT_BASELINE_WPM;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] as number;
  }
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

function isStatisticalOutlier(candidateWpm: number, window: readonly number[]): boolean {
  if (window.length < SPEED_OUTLIER_MIN_SAMPLES) {
    return false;
  }
  const med = computeMedian(window);
  const deviations = window.map((v) => Math.abs(v - med));
  const mad = computeMedian(deviations);

  if (mad === 0) {
    // Perfectly consistent window: fall back to a generous relative band.
    return candidateWpm < med * 0.35 || candidateWpm > med * 2.5;
  }

  // Iglewicz & Hoaglin Modified Z-Score (0.6745 scales MAD to normal sigma).
  const modifiedZ = Math.abs((0.6745 * (candidateWpm - med)) / mad);
  return modifiedZ > SPEED_MODIFIED_Z_THRESHOLD;
}

/**
 * Creates a reading speed estimator combining:
 * 1. Sequential-turn & active-time filtering (idle cap, fast-flip, jump rejection).
 * 2. Hard physiological WPM bounds (60–900 WPM, Kindle ReadingTimer ceiling).
 * 3. Modified Z-Score (MAD) statistical outlier rejection once calibrated.
 * 4. Median(5) pre-filter feeding an EMA (alpha = 0.25) for responsive stability.
 */
export function createReadingSpeedEstimator(
  options: ReadingSpeedEstimatorOptions = {},
): ReadingSpeedEstimator {
  const snap = options.snapshot;
  let globalBaselineWpm: number | null = isValidWpm(options.globalBaselineWpm)
    ? Math.round(options.globalBaselineWpm)
    : isValidWpm(snap?.globalBaselineWpm)
      ? Math.round(snap.globalBaselineWpm)
      : null;

  let emaWpm: number | null = isValidWpm(snap?.emaWpm) ? snap.emaWpm : null;
  let recentWpms: number[] = snap
    ? snap.recentWpms.filter(isValidWpm).slice(-SPEED_MAX_WINDOW_SIZE)
    : [];
  let sampleCount =
    snap && Number.isFinite(snap.sampleCount) && snap.sampleCount >= 0
      ? Math.max(recentWpms.length, Math.floor(snap.sampleCount))
      : 0;

  let lastAnchor: ReadingSpeedSampleInput | null = null;
  let skipNext = false;

  const resolveState = (): ReadingSpeedState => {
    const hasGlobal = globalBaselineWpm !== null;
    const effectiveRaw = emaWpm ?? globalBaselineWpm ?? DEFAULT_BASELINE_WPM;
    const effectiveWpm = Math.round(Math.max(MIN_VALID_WPM, Math.min(MAX_VALID_WPM, effectiveRaw)));

    let status: ReadingSpeedStatus;
    if (sampleCount >= SPEED_CALIBRATED_MIN_SAMPLES) {
      status = "calibrated";
    } else if (sampleCount >= SPEED_ESTIMATING_MIN_SAMPLES || hasGlobal) {
      status = "estimating";
    } else {
      status = "learning";
    }

    return {
      effectiveWpm,
      status,
      sampleCount,
      hasGlobalBaseline: hasGlobal,
    };
  };

  const reanchor = (input: ReadingSpeedSampleInput) => {
    lastAnchor = input;
  };

  return {
    recordPosition(input: ReadingSpeedSampleInput): ReadingSpeedRecordResult {
      if (
        !Number.isFinite(input.timestampMs) ||
        !Number.isFinite(input.wordOffset) ||
        input.wordOffset < 0
      ) {
        return { accepted: false, reason: "invalid-input" };
      }

      if (skipNext) {
        skipNext = false;
        reanchor(input);
        return { accepted: false, reason: "reanchored" };
      }

      if (lastAnchor === null) {
        reanchor(input);
        return { accepted: false, reason: "anchored" };
      }

      const elapsedMs = input.timestampMs - lastAnchor.timestampMs;
      const deltaWords = input.wordOffset - lastAnchor.wordOffset;
      reanchor(input);

      if (deltaWords <= 0) {
        return { accepted: false, reason: "backward-or-zero" };
      }
      if (elapsedMs < MIN_INTERVAL_MS) {
        return { accepted: false, reason: "too-fast-turn" };
      }
      if (deltaWords < MIN_WORD_DELTA) {
        return { accepted: false, reason: "tiny-delta" };
      }
      if (deltaWords > MAX_WORD_DELTA) {
        return { accepted: false, reason: "jump-delta" };
      }
      const adaptiveMaxMs = computePageLingerTimeoutMs({
        wordsPerPage: deltaWords,
        wpm: emaWpm ?? globalBaselineWpm ?? DEFAULT_BASELINE_WPM,
      });
      if (elapsedMs > adaptiveMaxMs) {
        return { accepted: false, reason: "idle-timeout" };
      }

      const sampleWpm = deltaWords / (elapsedMs / 60_000);
      if (!isValidWpm(sampleWpm)) {
        return { accepted: false, reason: "wpm-out-of-bounds", sampleWpm };
      }

      if (isStatisticalOutlier(sampleWpm, recentWpms)) {
        return { accepted: false, reason: "statistical-outlier", sampleWpm };
      }

      recentWpms.push(sampleWpm);
      if (recentWpms.length > SPEED_MAX_WINDOW_SIZE) {
        recentWpms = recentWpms.slice(-SPEED_MAX_WINDOW_SIZE);
      }
      sampleCount += 1;

      const smoothWindow = recentWpms.slice(-SPEED_MEDIAN_SMOOTH_WINDOW);
      const smoothedSample = computeMedian(smoothWindow);

      if (emaWpm === null) {
        const seed = globalBaselineWpm ?? smoothedSample;
        emaWpm =
          globalBaselineWpm !== null
            ? SPEED_EMA_ALPHA * smoothedSample + (1 - SPEED_EMA_ALPHA) * seed
            : smoothedSample;
      } else {
        emaWpm = SPEED_EMA_ALPHA * smoothedSample + (1 - SPEED_EMA_ALPHA) * emaWpm;
      }

      return { accepted: true, sampleWpm };
    },

    notifyJump(): void {
      skipNext = true;
    },

    notifyReflow(): void {
      skipNext = true;
    },

    pause(): void {
      lastAnchor = null;
    },

    reset(resetOpts?: { readonly includeGlobal?: boolean }): void {
      emaWpm = null;
      recentWpms = [];
      sampleCount = 0;
      lastAnchor = null;
      skipNext = false;
      if (resetOpts?.includeGlobal) {
        globalBaselineWpm = null;
      }
    },

    getState: resolveState,

    toSnapshot(nowIso = new Date().toISOString()): ReadingSpeedSnapshot {
      return {
        emaWpm: emaWpm !== null ? Math.round(emaWpm * 100) / 100 : null,
        recentWpms: recentWpms.map((v) => Math.round(v * 100) / 100),
        sampleCount,
        globalBaselineWpm,
        updatedAt: nowIso,
      };
    },
  };
}

// ============================================================================
// Time Formatting & Progress Metric Personalization
// ============================================================================

export function estimateTimeRemainingMs(wordsRemaining: number, wpm: number): number {
  if (!Number.isFinite(wordsRemaining) || wordsRemaining <= 0) {
    return 0;
  }
  const safeWpm = isValidWpm(wpm) ? wpm : DEFAULT_BASELINE_WPM;
  return Math.round((wordsRemaining / safeWpm) * 60_000);
}

export function formatTimeRemaining(ms: number, style: "long" | "compact" = "long"): string {
  if (!Number.isFinite(ms) || ms < 60_000) {
    return style === "compact" ? "<1m" : "< 1 min";
  }
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return style === "compact" ? `${minutes}m` : `${minutes} min`;
  }
  if (minutes === 0) {
    return style === "compact" ? `${hours}h` : `${hours} hr`;
  }
  return style === "compact" ? `${hours}h ${minutes}m` : `${hours} hr ${minutes} min`;
}

export const PROGRESS_DISPLAY_METRICS = [
  "percentage",
  "location",
  "time-left-in-chapter",
  "time-left-in-book",
  "page",
] as const;

export type ProgressDisplayMetric = (typeof PROGRESS_DISPLAY_METRICS)[number];

export const DEFAULT_PROGRESS_DISPLAY_METRIC: ProgressDisplayMetric = "percentage";

export function isProgressDisplayMetric(value: unknown): value is ProgressDisplayMetric {
  return (
    typeof value === "string" && (PROGRESS_DISPLAY_METRICS as readonly string[]).includes(value)
  );
}

export interface ProgressDisplayData {
  readonly progress: number;
  readonly location?: number | undefined;
  readonly totalLocations?: number | undefined;
  readonly chapterWordsRemaining?: number | undefined;
  readonly bookWordsRemaining?: number | undefined;
  readonly wpm?: number | undefined;
  readonly speedStatus?: ReadingSpeedStatus | undefined;
  readonly page?: number | undefined;
  readonly totalPages?: number | undefined;
}

export interface FormattedProgressMetric {
  readonly metric: ProgressDisplayMetric;
  readonly label: string;
  readonly detail?: string | undefined;
}

function formatInteger(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-US");
}

function formatPercentLabel(progress: number): string {
  const clamped = clampUnit(progress);
  return `${Math.round(clamped * 100)}%`;
}

export function formatProgressMetric(
  metric: ProgressDisplayMetric,
  data: ProgressDisplayData,
): FormattedProgressMetric {
  const fallback: FormattedProgressMetric = {
    metric: "percentage",
    label: formatPercentLabel(data.progress),
  };

  switch (metric) {
    case "percentage":
      return fallback;

    case "location": {
      if (
        typeof data.location !== "number" ||
        !Number.isFinite(data.location) ||
        typeof data.totalLocations !== "number" ||
        !Number.isFinite(data.totalLocations) ||
        data.totalLocations <= 0
      ) {
        return fallback;
      }
      return {
        metric: "location",
        label: `Loc ${formatInteger(data.location)} of ${formatInteger(data.totalLocations)}`,
      };
    }

    case "time-left-in-chapter": {
      if (
        typeof data.chapterWordsRemaining !== "number" ||
        !Number.isFinite(data.chapterWordsRemaining)
      ) {
        return fallback;
      }
      const wpm = data.wpm ?? DEFAULT_BASELINE_WPM;
      const ms = estimateTimeRemainingMs(data.chapterWordsRemaining, wpm);
      const timeText = formatTimeRemaining(ms, "long");
      const prefix = data.speedStatus === "learning" ? "~" : "";
      const detail =
        data.speedStatus === "learning"
          ? `Learning speed (~${Math.round(wpm)} WPM)`
          : data.speedStatus === "estimating"
            ? `Estimating (${Math.round(wpm)} WPM)`
            : `${Math.round(wpm)} WPM`;
      return {
        metric: "time-left-in-chapter",
        label: `${prefix}${timeText} left in chapter`,
        detail,
      };
    }

    case "time-left-in-book": {
      if (
        typeof data.bookWordsRemaining !== "number" ||
        !Number.isFinite(data.bookWordsRemaining)
      ) {
        return fallback;
      }
      const wpm = data.wpm ?? DEFAULT_BASELINE_WPM;
      const ms = estimateTimeRemainingMs(data.bookWordsRemaining, wpm);
      const timeText = formatTimeRemaining(ms, "long");
      const prefix = data.speedStatus === "learning" ? "~" : "";
      const detail =
        data.speedStatus === "learning"
          ? `Learning speed (~${Math.round(wpm)} WPM)`
          : data.speedStatus === "estimating"
            ? `Estimating (${Math.round(wpm)} WPM)`
            : `${Math.round(wpm)} WPM`;
      return {
        metric: "time-left-in-book",
        label: `${prefix}${timeText} left in book`,
        detail,
      };
    }

    case "page": {
      if (
        typeof data.page !== "number" ||
        !Number.isFinite(data.page) ||
        typeof data.totalPages !== "number" ||
        !Number.isFinite(data.totalPages) ||
        data.totalPages <= 0
      ) {
        return fallback;
      }
      return {
        metric: "page",
        label: `Page ${formatInteger(data.page)} of ${formatInteger(data.totalPages)}`,
      };
    }
  }
}

export function getNextProgressMetric(
  current: ProgressDisplayMetric,
  available: readonly ProgressDisplayMetric[] = PROGRESS_DISPLAY_METRICS,
): ProgressDisplayMetric {
  if (available.length === 0) {
    return DEFAULT_PROGRESS_DISPLAY_METRIC;
  }
  const idx = available.indexOf(current);
  if (idx < 0) {
    return available[0] ?? DEFAULT_PROGRESS_DISPLAY_METRIC;
  }
  return available[(idx + 1) % available.length] ?? DEFAULT_PROGRESS_DISPLAY_METRIC;
}
