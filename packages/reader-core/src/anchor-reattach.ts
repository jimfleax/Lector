/**
 * @lector/reader-core — Deterministic 4-step anchor reattachment resolver
 * and PDF normalized rectangle conversion helpers.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import type {
  DecorationAnchorState,
  NormalizedPdfRect,
  PdfAnchorRectBox,
  ReaderAnchor,
  TextQuoteAnchor,
} from "./contracts.js";

export type AnchorReattachState = DecorationAnchorState;
export type AnchorReattachStrategy = "native" | "text_quote" | "none";

export interface AnchorResolvedRange {
  readonly startOffset?: number | undefined;
  readonly endOffset?: number | undefined;
  readonly page?: number | undefined;
  readonly rects?: ReadonlyArray<NormalizedPdfRect> | undefined;
  readonly cfi?: string | undefined;
  readonly href?: string | undefined;
  readonly progression?: number | undefined;
  readonly cssSelector?: string | undefined;
  readonly matchedText?: string | undefined;
}

export interface NativeAnchorResolution {
  readonly text?: string | undefined;
  readonly range?: AnchorResolvedRange | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

export interface AnchorSnapshot {
  readonly text: string;
  readonly contentFingerprint?: string | undefined;
  readonly resolveNative?: ((anchor: ReaderAnchor) => NativeAnchorResolution | null) | undefined;
}

export interface AnchorReattachOptions {
  readonly minConfidence?: number | undefined;
  readonly minAmbiguityMargin?: number | undefined;
}

export interface AnchorReattachResult {
  readonly state: AnchorReattachState;
  readonly confidence: number;
  readonly strategy: AnchorReattachStrategy;
  readonly resolvedRange?: AnchorResolvedRange | undefined;
  readonly reason?: string | undefined;
}

const DEFAULT_MIN_CONFIDENCE = 0.75;
const DEFAULT_MIN_AMBIGUITY_MARGIN = 0.2;
const UNIQUE_NO_CONTEXT_EXACT_CONFIDENCE = 0.9;
const UNIQUE_NO_CONTEXT_NORMALIZED_CONFIDENCE = 0.85;
const CONTEXT_WINDOW_CHARS = 64;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Converts a normalized PDF corner-coordinate tuple `[x1, y1, x2, y2]`
 * into a clamped `{ x, y, width, height }` box in `[0, 1]` space.
 */
export function pdfRectTupleToBox(rect: NormalizedPdfRect): PdfAnchorRectBox {
  const x1 = clampUnit(Math.min(rect[0], rect[2]));
  const y1 = clampUnit(Math.min(rect[1], rect[3]));
  const x2 = clampUnit(Math.max(rect[0], rect[2]));
  const y2 = clampUnit(Math.max(rect[1], rect[3]));
  return {
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  };
}

/**
 * Converts a normalized `{ x, y, width, height }` box into a clamped
 * PDF corner-coordinate tuple `[x1, y1, x2, y2]` in `[0, 1]` space.
 */
export function pdfRectBoxToTuple(box: PdfAnchorRectBox): NormalizedPdfRect {
  const x1 = clampUnit(box.x);
  const y1 = clampUnit(box.y);
  const x2 = clampUnit(box.x + Math.max(0, box.width));
  const y2 = clampUnit(box.y + Math.max(0, box.height));
  return [x1, y1, x2, y2];
}

const COMBINING_MARK_RE = /\p{M}/u;
const WHITESPACE_CHAR_RE = /\s/;

function foldCharCluster(cluster: string): string {
  return cluster
    .normalize("NFC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-");
}

function normalizeWhitespace(value: string): string {
  return foldCharCluster(value).replace(/\s+/g, " ").trim();
}

interface NormalizedTextWithOffsets {
  readonly text: string;
  readonly origStarts: readonly number[];
  readonly origEnds: readonly number[];
}

function normalizeWithOffsets(raw: string): NormalizedTextWithOffsets {
  const parts: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  let i = 0;
  let pendingSpaceStart = -1;

  while (i < raw.length) {
    const cp = raw.codePointAt(i) ?? 0;
    const cpLen = cp > 0xffff ? 2 : 1;
    const ch = raw.slice(i, i + cpLen);

    if (WHITESPACE_CHAR_RE.test(ch)) {
      if (parts.length > 0 && pendingSpaceStart === -1) {
        pendingSpaceStart = i;
      }
      i += cpLen;
      continue;
    }

    const cStart = i;
    i += cpLen;
    while (i < raw.length) {
      const nextCp = raw.codePointAt(i) ?? 0;
      const nextLen = nextCp > 0xffff ? 2 : 1;
      const nextCh = raw.slice(i, i + nextLen);
      if (!COMBINING_MARK_RE.test(nextCh)) break;
      i += nextLen;
    }
    const cEnd = i;

    if (pendingSpaceStart !== -1) {
      parts.push(" ");
      origStarts.push(pendingSpaceStart);
      origEnds.push(cStart);
      pendingSpaceStart = -1;
    }

    const folded = foldCharCluster(raw.slice(cStart, cEnd));
    for (let j = 0; j < folded.length; j += 1) {
      parts.push(folded[j] ?? "");
      origStarts.push(cStart);
      origEnds.push(cEnd);
    }
  }

  return { text: parts.join(""), origStarts, origEnds };
}

function isValidOffsetRange(start: number, end: number, length: number): boolean {
  return (
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start && end <= length
  );
}

function resolveBuiltinNative(
  anchor: ReaderAnchor,
  snapshotText: string,
): NativeAnchorResolution | null {
  const { payload } = anchor;
  if (payload.kind === "txt" || payload.kind === "html") {
    if (!isValidOffsetRange(payload.startOffset, payload.endOffset, snapshotText.length)) {
      return null;
    }
    const text = snapshotText.slice(payload.startOffset, payload.endOffset);
    const prefixStart = Math.max(0, payload.startOffset - CONTEXT_WINDOW_CHARS);
    const suffixEnd = Math.min(snapshotText.length, payload.endOffset + CONTEXT_WINDOW_CHARS);
    const baseRange: AnchorResolvedRange = {
      startOffset: payload.startOffset,
      endOffset: payload.endOffset,
      matchedText: text,
      ...(payload.kind === "html" && payload.cssSelector !== undefined
        ? { cssSelector: payload.cssSelector }
        : {}),
    };
    return {
      text,
      prefix: snapshotText.slice(prefixStart, payload.startOffset),
      suffix: snapshotText.slice(payload.endOffset, suffixEnd),
      range: baseRange,
    };
  }
  return null;
}

function computeSuffixOverlapScore(expectedPrefix: string, actualBefore: string): number {
  const exp = normalizeWhitespace(expectedPrefix);
  if (exp.length === 0) return 1;
  const act = normalizeWhitespace(actualBefore);
  if (act.length === 0) return 0;
  let matched = 0;
  const maxLen = Math.min(exp.length, act.length);
  while (matched < maxLen && exp[exp.length - 1 - matched] === act[act.length - 1 - matched]) {
    matched += 1;
  }
  return matched / exp.length;
}

function computePrefixOverlapScore(expectedSuffix: string, actualAfter: string): number {
  const exp = normalizeWhitespace(expectedSuffix);
  if (exp.length === 0) return 1;
  const act = normalizeWhitespace(actualAfter);
  if (act.length === 0) return 0;
  let matched = 0;
  const maxLen = Math.min(exp.length, act.length);
  while (matched < maxLen && exp[matched] === act[matched]) {
    matched += 1;
  }
  return matched / exp.length;
}

function scoreContext(
  quote: TextQuoteAnchor,
  actualBefore: string | undefined,
  actualAfter: string | undefined,
): { readonly hasContext: boolean; readonly score: number } {
  const hasPrefix = quote.prefix !== undefined && normalizeWhitespace(quote.prefix).length > 0;
  const hasSuffix = quote.suffix !== undefined && normalizeWhitespace(quote.suffix).length > 0;
  if (!hasPrefix && !hasSuffix) {
    return { hasContext: false, score: 1 };
  }

  let total = 0;
  let count = 0;
  if (hasPrefix && actualBefore !== undefined) {
    total += computeSuffixOverlapScore(quote.prefix ?? "", actualBefore);
    count += 1;
  }
  if (hasSuffix && actualAfter !== undefined) {
    total += computePrefixOverlapScore(quote.suffix ?? "", actualAfter);
    count += 1;
  }
  if (count === 0) {
    return { hasContext: false, score: 1 };
  }
  return { hasContext: true, score: total / count };
}

interface QuoteMatchCandidate {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly exact: boolean;
  readonly score: number;
}

function findQuoteMatches(
  text: string,
  exactQuote: string,
): { readonly exact: boolean; readonly spans: ReadonlyArray<readonly [number, number]> } {
  const directSpans: Array<readonly [number, number]> = [];
  let cursor = 0;
  while (cursor <= text.length - exactQuote.length) {
    const idx = text.indexOf(exactQuote, cursor);
    if (idx === -1) break;
    directSpans.push([idx, idx + exactQuote.length]);
    cursor = idx + 1;
  }
  if (directSpans.length > 0) {
    return { exact: true, spans: directSpans };
  }

  const normalizedQuote = normalizeWhitespace(exactQuote);
  if (normalizedQuote.length === 0) {
    return { exact: false, spans: [] };
  }

  const { text: normText, origStarts, origEnds } = normalizeWithOffsets(text);
  const normalizedSpans: Array<readonly [number, number]> = [];
  let normCursor = 0;
  while (normCursor <= normText.length - normalizedQuote.length) {
    const idx = normText.indexOf(normalizedQuote, normCursor);
    if (idx === -1) break;
    const origStart = origStarts[idx];
    const origEnd = origEnds[idx + normalizedQuote.length - 1];
    if (origStart !== undefined && origEnd !== undefined && origEnd >= origStart) {
      normalizedSpans.push([origStart, origEnd]);
    }
    normCursor = idx + 1;
  }
  return { exact: false, spans: normalizedSpans };
}

function mergeNativeRange(
  anchor: ReaderAnchor,
  nativeRange: AnchorResolvedRange | undefined,
  matchedText: string | undefined,
): AnchorResolvedRange {
  const { payload } = anchor;
  const base: AnchorResolvedRange = {
    ...(payload.kind === "epub"
      ? {
          ...(payload.cfi !== undefined ? { cfi: payload.cfi } : {}),
          ...(payload.href !== undefined ? { href: payload.href } : {}),
          ...(payload.progression !== undefined ? { progression: payload.progression } : {}),
          ...(payload.cssSelector !== undefined ? { cssSelector: payload.cssSelector } : {}),
        }
      : {}),
    ...(payload.kind === "pdf"
      ? {
          page: payload.page,
          ...(payload.rects !== undefined ? { rects: payload.rects } : {}),
        }
      : {}),
    ...(payload.kind === "txt"
      ? {
          startOffset: payload.startOffset,
          endOffset: payload.endOffset,
        }
      : {}),
    ...(payload.kind === "html"
      ? {
          startOffset: payload.startOffset,
          endOffset: payload.endOffset,
          ...(payload.cssSelector !== undefined ? { cssSelector: payload.cssSelector } : {}),
        }
      : {}),
    ...(nativeRange ?? {}),
    ...(matchedText !== undefined ? { matchedText } : {}),
  };
  return base;
}

/**
 * Deterministic 4-step anchor reattachment resolver (`docs/06` §6.1):
 * 1. Resolve native anchor (`snapshot.resolveNative` or built-in TXT/HTML offsets).
 * 2. Verify extracted text & optional context/fingerprint match against `textQuote`.
 * 3. Fallback to `textQuote` exact/whitespace-normalized match with prefix/suffix scoring.
 * 4. Return `unresolved` when ambiguous, missing, or below confidence threshold.
 */
export function reattachAnchor(
  anchor: ReaderAnchor,
  snapshot: AnchorSnapshot,
  options: AnchorReattachOptions = {},
): AnchorReattachResult {
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const minAmbiguityMargin = options.minAmbiguityMargin ?? DEFAULT_MIN_AMBIGUITY_MARGIN;

  const quote = anchor.payload.textQuote;
  const fingerprintMismatch =
    anchor.payload.contentFingerprint !== undefined &&
    snapshot.contentFingerprint !== undefined &&
    anchor.payload.contentFingerprint !== snapshot.contentFingerprint;

  // Step 1: Attempt native anchor resolution.
  const native =
    snapshot.resolveNative !== undefined
      ? snapshot.resolveNative(anchor)
      : resolveBuiltinNative(anchor, snapshot.text);

  // Step 2: Verify native text/context/fingerprint match.
  if (native !== null) {
    const resolvedRange = mergeNativeRange(anchor, native.range, native.text);

    if (quote === undefined) {
      if (fingerprintMismatch) {
        return {
          state: "unresolved",
          confidence: 0,
          strategy: "none",
          reason: "fingerprint_mismatch_without_quote",
        };
      }
      return {
        state: "resolved",
        confidence: 1,
        strategy: "native",
        resolvedRange,
      };
    }

    const nativeNorm = native.text !== undefined ? normalizeWhitespace(native.text) : "";
    const quoteNorm = normalizeWhitespace(quote.exact);
    const textMatches = quoteNorm.length > 0 && nativeNorm === quoteNorm;

    if (textMatches && !fingerprintMismatch) {
      const ctx = scoreContext(quote, native.prefix, native.suffix);
      if (!ctx.hasContext || ctx.score >= minConfidence) {
        return {
          state: "resolved",
          confidence: 1,
          strategy: "native",
          resolvedRange,
        };
      }
    }
  }

  // Step 3: Quote-based fallback within snapshot.text.
  if (quote === undefined || normalizeWhitespace(quote.exact).length === 0) {
    return {
      state: "unresolved",
      confidence: 0,
      strategy: "none",
      reason: "missing_text_quote",
    };
  }

  const { exact, spans } = findQuoteMatches(snapshot.text, quote.exact);
  if (spans.length === 0) {
    return {
      state: "unresolved",
      confidence: 0,
      strategy: "none",
      reason: "quote_not_found",
    };
  }

  const hasQuoteContext =
    (quote.prefix !== undefined && normalizeWhitespace(quote.prefix).length > 0) ||
    (quote.suffix !== undefined && normalizeWhitespace(quote.suffix).length > 0);

  if (spans.length > 1 && !hasQuoteContext) {
    return {
      state: "unresolved",
      confidence: 0.5,
      strategy: "none",
      reason: "ambiguous_quote",
    };
  }

  const candidates: QuoteMatchCandidate[] = spans.map(([startOffset, endOffset]) => {
    const before = snapshot.text.slice(
      Math.max(0, startOffset - CONTEXT_WINDOW_CHARS),
      startOffset,
    );
    const after = snapshot.text.slice(
      endOffset,
      Math.min(snapshot.text.length, endOffset + CONTEXT_WINDOW_CHARS),
    );
    const ctx = scoreContext(quote, before, after);
    let score: number;
    if (!ctx.hasContext) {
      score = exact ? UNIQUE_NO_CONTEXT_EXACT_CONFIDENCE : UNIQUE_NO_CONTEXT_NORMALIZED_CONFIDENCE;
    } else {
      const baseWeight = exact ? 0.5 : 0.45;
      score = baseWeight + 0.5 * ctx.score;
    }
    return {
      startOffset,
      endOffset,
      exact,
      score,
    };
  });

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] as QuoteMatchCandidate;
  const second = candidates[1];

  if (second !== undefined && best.score - second.score < minAmbiguityMargin) {
    return {
      state: "unresolved",
      confidence: best.score,
      strategy: "none",
      reason: "ambiguous_quote",
    };
  }

  if (best.score < minConfidence) {
    return {
      state: "unresolved",
      confidence: best.score,
      strategy: "none",
      reason: "low_confidence",
    };
  }

  return {
    state: "reanchored",
    confidence: best.score,
    strategy: "text_quote",
    resolvedRange: {
      startOffset: best.startOffset,
      endOffset: best.endOffset,
      matchedText: snapshot.text.slice(best.startOffset, best.endOffset),
    },
  };
}
