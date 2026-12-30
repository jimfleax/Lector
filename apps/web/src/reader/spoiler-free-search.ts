import { clampProgress } from "./catchup-glossary-store.js";

export interface SearchableSegment {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly progress: number;
  readonly anchor?: string | undefined;
}

export interface MatchRange {
  readonly start: number;
  readonly end: number;
}

export interface SpoilerFreeMatch {
  readonly segmentId: string;
  readonly label: string;
  readonly progress: number;
  readonly anchor?: string | undefined;
  readonly snippet: string;
  readonly matchRanges: ReadonlyArray<MatchRange>;
  readonly matchCount: number;
}

export interface SpoilerFreeSearchOptions {
  /** When true, segments with `progress === currentProgress` are also treated as ahead. */
  readonly excludeEqualProgress?: boolean | undefined;
  /** When true, matches whole words only. */
  readonly wholeWord?: boolean | undefined;
  /** Characters of surrounding context before and after the first match. */
  readonly contextChars?: number | undefined;
  /** Maximum number of safe segment results returned. */
  readonly maxResults?: number | undefined;
}

export interface SpoilerFreeSearchResult {
  readonly query: string;
  readonly currentProgress: number;
  readonly results: ReadonlyArray<SpoilerFreeMatch>;
  /** Total occurrences found in segments ahead of currentProgress. Never exposes spoiler text. */
  readonly hiddenMatchCount: number;
  /** Number of ahead segments containing at least one match. Never exposes segment labels/ids. */
  readonly hiddenSegmentCount: number;
  readonly totalSafeMatches: number;
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildMatcher(query: string, wholeWord: boolean): RegExp {
  const escaped = escapeRegExp(query);
  if (wholeWord) {
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu");
  }
  return new RegExp(escaped, "giu");
}

function findMatches(text: string, matcher: RegExp): MatchRange[] {
  const ranges: MatchRange[] = [];
  matcher.lastIndex = 0;
  let match: RegExpExecArray | null = matcher.exec(text);
  while (match !== null) {
    const matchedText = match[0];
    if (matchedText.length === 0) {
      matcher.lastIndex += 1;
    } else {
      ranges.push({
        start: match.index,
        end: match.index + matchedText.length,
      });
    }
    match = matcher.exec(text);
  }
  return ranges;
}

function extractBoundedSnippet(
  text: string,
  allMatches: ReadonlyArray<MatchRange>,
  contextChars: number,
): { readonly snippet: string; readonly matchRanges: MatchRange[] } {
  const first = allMatches[0];
  if (!first) {
    return { snippet: "", matchRanges: [] };
  }
  const safeContext = Math.max(10, Math.floor(contextChars));
  const rawStart = Math.max(0, first.start - safeContext);
  const rawEnd = Math.min(text.length, first.end + safeContext);

  const prefix = rawStart > 0 ? "…" : "";
  const suffix = rawEnd < text.length ? "…" : "";
  const body = text.slice(rawStart, rawEnd);
  const snippet = `${prefix}${body}${suffix}`;
  const offset = prefix.length - rawStart;

  const matchRanges: MatchRange[] = [];
  for (const range of allMatches) {
    if (range.start >= rawStart && range.end <= rawEnd) {
      matchRanges.push({
        start: range.start + offset,
        end: range.end + offset,
      });
    }
  }

  return { snippet, matchRanges };
}

function isSegmentSafe(
  progress: number,
  currentProgress: number,
  excludeEqualProgress: boolean,
): boolean {
  if (!Number.isFinite(progress)) {
    return false;
  }
  if (excludeEqualProgress) {
    return progress < currentProgress;
  }
  return progress <= currentProgress;
}

/**
 * Pure, offline, spoiler-free search over reading segments.
 * Strictly excludes segments ahead of `currentProgress` and exposes only
 * aggregate counts (`hiddenMatchCount`, `hiddenSegmentCount`) for later matches.
 */
export function searchSpoilerFree(
  segments: ReadonlyArray<SearchableSegment>,
  rawQuery: string,
  currentProgress: number,
  options: SpoilerFreeSearchOptions = {},
): SpoilerFreeSearchResult {
  const query = rawQuery.trim();
  const safeProgress = clampProgress(currentProgress);
  if (query.length === 0 || segments.length === 0) {
    return {
      query,
      currentProgress: safeProgress,
      results: [],
      hiddenMatchCount: 0,
      hiddenSegmentCount: 0,
      totalSafeMatches: 0,
    };
  }

  const excludeEqualProgress = Boolean(options.excludeEqualProgress);
  const wholeWord = Boolean(options.wholeWord);
  const contextChars = options.contextChars ?? 60;
  const maxResults = options.maxResults ?? 50;
  const matcher = buildMatcher(query, wholeWord);

  const results: SpoilerFreeMatch[] = [];
  let hiddenMatchCount = 0;
  let hiddenSegmentCount = 0;
  let totalSafeMatches = 0;

  for (const segment of segments) {
    if (!segment.text) {
      continue;
    }
    const matches = findMatches(segment.text, matcher);
    if (matches.length === 0) {
      continue;
    }

    if (!isSegmentSafe(segment.progress, safeProgress, excludeEqualProgress)) {
      hiddenMatchCount += matches.length;
      hiddenSegmentCount += 1;
      continue;
    }

    totalSafeMatches += matches.length;
    if (results.length < maxResults) {
      const { snippet, matchRanges } = extractBoundedSnippet(segment.text, matches, contextChars);
      results.push({
        segmentId: segment.id,
        label: segment.label,
        progress: clampProgress(segment.progress),
        ...(segment.anchor !== undefined ? { anchor: segment.anchor } : {}),
        snippet,
        matchRanges,
        matchCount: matches.length,
      });
    }
  }

  return {
    query,
    currentProgress: safeProgress,
    results,
    hiddenMatchCount,
    hiddenSegmentCount,
    totalSafeMatches,
  };
}
