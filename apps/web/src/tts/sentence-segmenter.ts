import type { TextSentenceSegment, TtsVoice } from "./types.js";

const COMMON_ABBREVIATIONS = new Set([
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "st",
  "mt",
  "rev",
  "gen",
  "gov",
  "col",
  "lt",
  "sgt",
  "capt",
  "vol",
  "no",
  "vs",
  "etc",
  "eg",
  "ie",
  "cf",
  "al",
  "ed",
  "pp",
  "fig",
  "ch",
  "sec",
]);

const SENTENCE_CLOSERS = new Set(['"', "'", ")", "]", "}", "”", "’", "»", "›"]);
const CLAUSE_SPLIT_RE = /[,;:—–]\s+/g;

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

function isSentenceTerminator(ch: string): boolean {
  return ch === "." || ch === "!" || ch === "?";
}

function isAbbreviationBeforeDot(text: string, dotIndex: number): boolean {
  let start = dotIndex - 1;
  while (start >= 0 && /[A-Za-z.]/.test(text[start] ?? "")) {
    start -= 1;
  }
  const token = text.slice(start + 1, dotIndex).toLowerCase();
  if (token.length === 0) {
    return false;
  }
  // Single-letter initial like "J." or dotted acronym like "e.g." / "U.S."
  if (/^[a-z]$/.test(token) || /^(?:[a-z]\.)+[a-z]$/.test(token)) {
    return true;
  }
  const normalized = token.replace(/\./g, "");
  return COMMON_ABBREVIATIONS.has(normalized);
}

function isDecimalDot(text: string, dotIndex: number): boolean {
  const prev = text[dotIndex - 1] ?? "";
  const next = text[dotIndex + 1] ?? "";
  return /\d/.test(prev) && /\d/.test(next);
}

function isEllipsisDot(text: string, dotIndex: number): boolean {
  return text[dotIndex + 1] === "." || text[dotIndex - 1] === ".";
}

function splitLongSpan(
  fullText: string,
  start: number,
  end: number,
  maxChunkChars: number,
): Array<{ readonly start: number; readonly end: number }> {
  const length = end - start;
  if (length <= maxChunkChars) {
    return [{ start, end }];
  }

  const results: Array<{ readonly start: number; readonly end: number }> = [];
  let cursor = start;

  while (end - cursor > maxChunkChars) {
    const windowEnd = Math.min(end, cursor + maxChunkChars);
    const slice = fullText.slice(cursor, windowEnd);

    // Prefer splitting after clause punctuation inside the second half of the window.
    let splitOffset = -1;
    const minPreferred = Math.floor(maxChunkChars * 0.45);
    CLAUSE_SPLIT_RE.lastIndex = 0;
    let match = CLAUSE_SPLIT_RE.exec(slice);
    while (match !== null) {
      const candidate = match.index + match[0].length;
      if (candidate >= minPreferred) {
        splitOffset = candidate;
      }
      match = CLAUSE_SPLIT_RE.exec(slice);
    }

    // Fallback to last whitespace boundary.
    if (splitOffset <= 0) {
      for (let i = slice.length - 1; i >= minPreferred; i -= 1) {
        if (isWhitespace(slice[i] ?? "")) {
          splitOffset = i + 1;
          break;
        }
      }
    }

    // Last resort hard split at maxChunkChars.
    if (splitOffset <= 0) {
      splitOffset = maxChunkChars;
    }

    const chunkEnd = cursor + splitOffset;
    results.push({ start: cursor, end: chunkEnd });
    cursor = chunkEnd;
  }

  if (cursor < end) {
    results.push({ start: cursor, end });
  }
  return results;
}

function trimSpan(
  text: string,
  rawStart: number,
  rawEnd: number,
): { readonly start: number; readonly end: number } | null {
  let start = rawStart;
  let end = rawEnd;
  while (start < end && isWhitespace(text[start] ?? "")) {
    start += 1;
  }
  while (end > start && isWhitespace(text[end - 1] ?? "")) {
    end -= 1;
  }
  if (end <= start) {
    return null;
  }
  return { start, end };
}

/**
 * Splits prose into deterministic sentence segments with exact `[start, end)`
 * character offsets mapped back to `text`. Sub-splits segments exceeding
 * `maxChunkChars` on clause boundaries to avoid Chromium's ~15s Web Speech cutoff.
 */
export function segmentTextIntoSentences(
  text: string,
  maxChunkChars = 240,
): readonly TextSentenceSegment[] {
  if (text.trim() === "") {
    return [];
  }

  const limit = Math.max(40, Math.floor(maxChunkChars));
  const rawSpans: Array<{ readonly start: number; readonly end: number }> = [];
  let spanStart = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";

    // Treat blank lines (paragraph breaks) as hard sentence boundaries.
    if (ch === "\n") {
      let nextIdx = i + 1;
      let newlineCount = 1;
      while (
        nextIdx < text.length &&
        (text[nextIdx] === "\n" ||
          text[nextIdx] === "\r" ||
          text[nextIdx] === " " ||
          text[nextIdx] === "\t")
      ) {
        if (text[nextIdx] === "\n") {
          newlineCount += 1;
        }
        nextIdx += 1;
      }
      if (newlineCount >= 2) {
        const trimmed = trimSpan(text, spanStart, i);
        if (trimmed) {
          rawSpans.push(trimmed);
        }
        spanStart = nextIdx;
        i = nextIdx - 1;
      }
      continue;
    }

    if (!isSentenceTerminator(ch)) {
      continue;
    }

    if (
      ch === "." &&
      (isDecimalDot(text, i) || isEllipsisDot(text, i) || isAbbreviationBeforeDot(text, i))
    ) {
      continue;
    }

    // Consume trailing terminators (e.g., "?!", "...") and closing quotes/parens.
    let endIdx = i + 1;
    while (
      endIdx < text.length &&
      (isSentenceTerminator(text[endIdx] ?? "") || SENTENCE_CLOSERS.has(text[endIdx] ?? ""))
    ) {
      endIdx += 1;
    }

    // Require whitespace or end-of-text after the terminator sequence.
    if (endIdx < text.length && !isWhitespace(text[endIdx] ?? "")) {
      continue;
    }

    const trimmed = trimSpan(text, spanStart, endIdx);
    if (trimmed) {
      rawSpans.push(trimmed);
    }
    spanStart = endIdx;
    i = endIdx - 1;
  }

  const tail = trimSpan(text, spanStart, text.length);
  if (tail) {
    rawSpans.push(tail);
  }

  const segments: TextSentenceSegment[] = [];
  for (const span of rawSpans) {
    const chunks = splitLongSpan(text, span.start, span.end, limit);
    for (const chunk of chunks) {
      const trimmed = trimSpan(text, chunk.start, chunk.end);
      if (!trimmed) {
        continue;
      }
      segments.push({
        index: segments.length,
        text: text.slice(trimmed.start, trimmed.end),
        start: trimmed.start,
        end: trimmed.end,
      });
    }
  }

  return segments;
}

/**
 * Resolves exact word bounds within `text` from a provider boundary event.
 * Falls back to scanning until whitespace/punctuation when `charLength` is omitted.
 */
export function resolveWordRangeAtOffset(
  text: string,
  charIndex: number,
  charLength?: number | undefined,
): { readonly start: number; readonly end: number } | null {
  if (text.length === 0 || !Number.isFinite(charIndex)) {
    return null;
  }
  const safeStart = Math.max(0, Math.min(text.length - 1, Math.floor(charIndex)));

  if (typeof charLength === "number" && Number.isFinite(charLength) && charLength > 0) {
    const safeEnd = Math.min(text.length, safeStart + Math.floor(charLength));
    if (safeEnd > safeStart) {
      return { start: safeStart, end: safeEnd };
    }
  }

  // Scan forward past leading whitespace if charIndex landed on a space.
  let start = safeStart;
  while (start < text.length && isWhitespace(text[start] ?? "")) {
    start += 1;
  }
  if (start >= text.length) {
    return null;
  }

  let end = start;
  while (
    end < text.length &&
    !isWhitespace(text[end] ?? "") &&
    !/^[,.;:!?()[\]{}"'”’»›—–]$/.test(text[end] ?? "")
  ) {
    end += 1;
  }
  if (end === start) {
    end = Math.min(text.length, start + 1);
  }
  return { start, end };
}

function normalizeLang(lang: string | undefined): string {
  return (lang ?? "").trim().replace(/_/g, "-").toLowerCase();
}

function langSubtag(lang: string): string {
  return lang.split("-")[0] ?? "";
}

/**
 * Picks the best available voice using a deterministic local-first priority cascade:
 * 1. Exact preferredVoiceId
 * 2. Local voice matching exact targetLang (e.g., "en-us")
 * 3. Local voice matching language subtag (e.g., "en")
 * 4. Any voice matching exact targetLang
 * 5. Any voice matching language subtag
 * 6. First local voice
 * 7. First available voice
 */
export function pickPreferredVoice(
  voices: readonly TtsVoice[],
  preferredVoiceId?: string | undefined,
  targetLang?: string | undefined,
): TtsVoice | null {
  if (voices.length === 0) {
    return null;
  }

  if (preferredVoiceId) {
    const exact = voices.find((v) => v.id === preferredVoiceId);
    if (exact) {
      return exact;
    }
  }

  const normalizedTarget = normalizeLang(targetLang);
  const targetSub = langSubtag(normalizedTarget);

  if (normalizedTarget !== "") {
    const localExact = voices.find(
      (v) => v.localService && normalizeLang(v.lang) === normalizedTarget,
    );
    if (localExact) {
      return localExact;
    }
  }

  if (targetSub !== "") {
    const localSub = voices.find(
      (v) => v.localService && langSubtag(normalizeLang(v.lang)) === targetSub,
    );
    if (localSub) {
      return localSub;
    }
  }

  if (normalizedTarget !== "") {
    const remoteExact = voices.find((v) => normalizeLang(v.lang) === normalizedTarget);
    if (remoteExact) {
      return remoteExact;
    }
  }

  if (targetSub !== "") {
    const remoteSub = voices.find((v) => langSubtag(normalizeLang(v.lang)) === targetSub);
    if (remoteSub) {
      return remoteSub;
    }
  }

  const anyLocal = voices.find((v) => v.localService);
  if (anyLocal) {
    return anyLocal;
  }

  return voices[0] ?? null;
}
