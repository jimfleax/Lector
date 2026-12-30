import { buildDomRangeFromOffsets, type ExtractedTextNodeSpan } from "./dom-text-extractor.js";
import type { TtsHighlightMode } from "./types.js";

const SENTENCE_HIGHLIGHT_NAME = "lector-tts-sentence";
const WORD_HIGHLIGHT_NAME = "lector-tts-word";
const STYLE_ATTR = "data-lector-tts-style";
const FALLBACK_MARK_ATTR = "data-lector-tts-mark";

interface CssHighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
}

interface HighlightGlobalLike {
  CSS?: { highlights?: CssHighlightRegistryLike };
  Highlight?: new (...ranges: Range[]) => unknown;
}

function getHighlightApi(doc: Document): {
  registry: CssHighlightRegistryLike;
  HighlightCtor: new (...ranges: Range[]) => unknown;
} | null {
  const win = (doc.defaultView ?? (typeof window !== "undefined" ? window : null)) as
    | HighlightGlobalLike
    | null;
  if (win?.CSS?.highlights && typeof win.Highlight === "function") {
    return { registry: win.CSS.highlights, HighlightCtor: win.Highlight };
  }
  const g = globalThis as unknown as HighlightGlobalLike;
  if (g.CSS?.highlights && typeof g.Highlight === "function") {
    return { registry: g.CSS.highlights, HighlightCtor: g.Highlight };
  }
  return null;
}

function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.trim().replace(/^#/, "");
  if (normalized.length !== 6) {
    return `rgba(57, 95, 162, ${alpha})`;
  }
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(57, 95, 162, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Ensures theme-matched `::highlight(...)` and fallback `<mark>` styles exist
 * inside the target document (host document or EPUB chapter iframe).
 */
export function syncTtsHighlightStyles(
  doc: Document,
  accentHex: string,
  isDark: boolean,
): void {
  if (!doc.head) {
    return;
  }
  let styleEl = doc.head.querySelector<HTMLStyleElement>(`style[${STYLE_ATTR}]`);
  if (!styleEl) {
    styleEl = doc.createElement("style");
    styleEl.setAttribute(STYLE_ATTR, "true");
    doc.head.appendChild(styleEl);
  }
  const sentenceBg = hexToRgba(accentHex, isDark ? 0.14 : 0.09);
  const wordBg = hexToRgba(accentHex, isDark ? 0.34 : 0.24);
  styleEl.textContent = `
::highlight(${SENTENCE_HIGHLIGHT_NAME}) {
  background-color: ${sentenceBg};
}
::highlight(${WORD_HIGHLIGHT_NAME}) {
  background-color: ${wordBg};
  color: inherit;
}
mark[${FALLBACK_MARK_ATTR}="sentence"] {
  background-color: ${sentenceBg};
  color: inherit;
  border-radius: 3px;
}
mark[${FALLBACK_MARK_ATTR}="word"] {
  background-color: ${wordBg};
  color: inherit;
  border-radius: 3px;
}
`;
}

function clearFallbackMarks(doc: Document): void {
  const marks = doc.querySelectorAll(`mark[${FALLBACK_MARK_ATTR}]`);
  for (let i = 0; i < marks.length; i += 1) {
    const mark = marks[i];
    if (!mark || !mark.parentNode) continue;
    while (mark.firstChild) {
      mark.parentNode.insertBefore(mark.firstChild, mark);
    }
    mark.parentNode.removeChild(mark);
  }
}

function applyFallbackMark(range: Range, kind: "sentence" | "word"): void {
  try {
    const mark = range.startContainer.ownerDocument?.createElement("mark");
    if (!mark) return;
    mark.setAttribute(FALLBACK_MARK_ATTR, kind);
    range.surroundContents(mark);
  } catch {
    // Crossing element boundaries is ignored cleanly in fallback mode.
  }
}

function scrollRangeIfNeeded(range: Range): void {
  const win = range.startContainer.ownerDocument?.defaultView;
  if (!win) {
    return;
  }
  const rect = range.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) {
    return;
  }
  const viewHeight = win.innerHeight || 0;
  if (viewHeight <= 0) {
    return;
  }
  const topPad = viewHeight * 0.14;
  const bottomPad = viewHeight * 0.16;
  if (rect.top < topPad || rect.bottom > viewHeight - bottomPad) {
    const el =
      range.startContainer.nodeType === 1
        ? (range.startContainer as Element)
        : range.startContainer.parentElement;
    el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }
}

export interface ApplyTtsHighlightInput {
  readonly doc: Document;
  readonly nodeSpans: readonly ExtractedTextNodeSpan[];
  readonly mode: TtsHighlightMode;
  readonly sentenceStart: number;
  readonly sentenceEnd: number;
  readonly wordStart?: number | undefined;
  readonly wordEnd?: number | undefined;
  readonly accentHex: string;
  readonly isDark: boolean;
  readonly autoScroll?: boolean | undefined;
}

/**
 * Paints live sentence & word TTS highlights without mutating the reader DOM
 * when the CSS Custom Highlight API is available, falling back gracefully to
 * transient `<mark>` wrappers otherwise.
 */
export function applyTtsHighlight(input: ApplyTtsHighlightInput): void {
  const {
    doc,
    nodeSpans,
    mode,
    sentenceStart,
    sentenceEnd,
    wordStart,
    wordEnd,
    accentHex,
    isDark,
    autoScroll = true,
  } = input;

  if (mode === "off") {
    clearTtsHighlights(doc);
    return;
  }

  syncTtsHighlightStyles(doc, accentHex, isDark);

  const sentenceRange = buildDomRangeFromOffsets(doc, nodeSpans, sentenceStart, sentenceEnd);
  const wordRange =
    mode === "word" && wordStart !== undefined && wordEnd !== undefined && wordEnd > wordStart
      ? buildDomRangeFromOffsets(doc, nodeSpans, wordStart, wordEnd)
      : null;

  const api = getHighlightApi(doc);
  if (api) {
    clearFallbackMarks(doc);
    if (sentenceRange) {
      api.registry.set(SENTENCE_HIGHLIGHT_NAME, new api.HighlightCtor(sentenceRange));
    } else {
      api.registry.delete(SENTENCE_HIGHLIGHT_NAME);
    }
    if (wordRange) {
      api.registry.set(WORD_HIGHLIGHT_NAME, new api.HighlightCtor(wordRange));
    } else {
      api.registry.delete(WORD_HIGHLIGHT_NAME);
    }
  } else {
    clearFallbackMarks(doc);
    const activeRange = wordRange ?? sentenceRange;
    if (activeRange) {
      applyFallbackMark(activeRange, wordRange ? "word" : "sentence");
    }
  }

  if (autoScroll) {
    const scrollTarget = wordRange ?? sentenceRange;
    if (scrollTarget) {
      scrollRangeIfNeeded(scrollTarget);
    }
  }
}

export function clearTtsHighlights(doc: Document | null | undefined): void {
  if (!doc) {
    return;
  }
  const api = getHighlightApi(doc);
  if (api) {
    api.registry.delete(SENTENCE_HIGHLIGHT_NAME);
    api.registry.delete(WORD_HIGHLIGHT_NAME);
  }
  clearFallbackMarks(doc);
}
