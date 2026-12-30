import type { ReadableReaderContent } from "@lector/reader-core";
import { segmentTextIntoSentences } from "./sentence-segmenter.js";
import type { TextSentenceSegment } from "./types.js";

export interface ExtractedTextNodeSpan {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
}

export interface ExtractedReaderSurface {
  readonly doc: Document | null;
  readonly root: HTMLElement | null;
  readonly fullText: string;
  readonly nodeSpans: readonly ExtractedTextNodeSpan[];
  readonly sentences: readonly TextSentenceSegment[];
  readonly startSentenceIndex: number;
  readonly isPaginated?: boolean | undefined;
}

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "MATH", "TEXTAREA"]);
const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "SECTION",
  "ARTICLE",
  "TR",
  "BR",
  "HR",
]);

function isNodeHiddenOrIgnored(node: Node): boolean {
  let curr: Element | null = node.nodeType === 1 ? (node as Element) : node.parentElement;
  while (curr) {
    if (typeof curr.tagName === "string" && SKIP_TAGS.has(curr.tagName.toUpperCase())) {
      return true;
    }
    if (
      curr.getAttribute?.("aria-hidden") === "true" ||
      curr.hasAttribute?.("data-lector-tts-ignore") ||
      curr.hasAttribute?.("hidden")
    ) {
      return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

function findActiveEpubIframeDoc(host: ParentNode): { doc: Document; root: HTMLElement } | null {
  const candidates: Array<{ doc: Document; root: HTMLElement; score: number }> = [];
  const hostRect = host instanceof Element ? host.getBoundingClientRect() : null;

  const visit = (node: ParentNode) => {
    const iframes = node.querySelectorAll?.("iframe") ?? [];
    for (let i = 0; i < iframes.length; i += 1) {
      const iframe = iframes[i] as HTMLIFrameElement | undefined;
      if (!iframe) continue;
      let doc: Document | null = null;
      try {
        doc = iframe.contentDocument;
      } catch {
        continue;
      }
      if (!doc?.body || (doc.body.textContent ?? "").trim() === "") {
        continue;
      }
      const rect = iframe.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      let score = rect.width * rect.height;
      if (hostRect) {
        const overlapX = Math.max(
          0,
          Math.min(rect.right, hostRect.right) - Math.max(rect.left, hostRect.left),
        );
        const overlapY = Math.max(
          0,
          Math.min(rect.bottom, hostRect.bottom) - Math.max(rect.top, hostRect.top),
        );
        score = overlapX * overlapY;
      }
      if (score > 0) {
        candidates.push({ doc, root: doc.body, score });
      }
    }

    const elements = node.querySelectorAll?.("*") ?? [];
    for (let i = 0; i < elements.length; i += 1) {
      const shadow = (elements[i] as { shadowRoot?: ShadowRoot | null } | undefined)?.shadowRoot;
      if (shadow) {
        visit(shadow);
      }
    }
  };

  visit(host);
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ?? null;
}

function collectTextNodes(
  doc: Document,
  root: HTMLElement,
): {
  fullText: string;
  nodeSpans: ExtractedTextNodeSpan[];
} {
  const showText = typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_TEXT : 4;
  const walker = doc.createTreeWalker(root, showText);
  const nodeSpans: ExtractedTextNodeSpan[] = [];
  let fullText = "";
  let lastBlock: Element | null = null;

  let current = walker.nextNode();
  while (current !== null) {
    const textNode = current as Text;
    const raw = textNode.nodeValue ?? "";
    if (raw.length > 0 && !isNodeHiddenOrIgnored(textNode)) {
      let block: Element | null = textNode.parentElement;
      while (
        block &&
        block !== root &&
        !(typeof block.tagName === "string" && BLOCK_TAGS.has(block.tagName.toUpperCase()))
      ) {
        block = block.parentElement;
      }
      if (lastBlock !== null && block !== null && block !== lastBlock && fullText.length > 0) {
        if (!fullText.endsWith("\n\n")) {
          fullText += "\n\n";
        }
      } else if (fullText.length > 0 && !/\s$/.test(fullText) && !/^\s/.test(raw)) {
        const prevEl = textNode.parentElement;
        if (prevEl?.closest?.(".textLayer")) {
          fullText += " ";
        }
      }

      const start = fullText.length;
      fullText += raw;
      nodeSpans.push({ node: textNode, start, end: fullText.length });
      if (block) {
        lastBlock = block;
      }
    }
    current = walker.nextNode();
  }

  return { fullText, nodeSpans };
}

function findSpanIndexForOffset(
  nodeSpans: readonly ExtractedTextNodeSpan[],
  offset: number,
  isEnd: boolean,
): number {
  let lo = 0;
  let hi = nodeSpans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = nodeSpans[mid];
    if (!span) break;
    if (offset < span.start) {
      hi = mid - 1;
    } else if (offset > span.end || (!isEnd && offset === span.end)) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return Math.max(0, Math.min(nodeSpans.length - 1, lo));
}

/**
 * Constructs a native DOM `Range` in `doc` spanning `[start, end)` within the
 * extracted `nodeSpans` buffer.
 */
export function buildDomRangeFromOffsets(
  doc: Document,
  nodeSpans: readonly ExtractedTextNodeSpan[],
  start: number,
  end: number,
): Range | null {
  if (nodeSpans.length === 0 || end <= start) {
    return null;
  }
  const startIdx = findSpanIndexForOffset(nodeSpans, start, false);
  const endIdx = findSpanIndexForOffset(nodeSpans, end, true);
  const startSpan = nodeSpans[startIdx];
  const endSpan = nodeSpans[endIdx];
  if (!startSpan || !endSpan) {
    return null;
  }

  const startOffset = Math.max(0, Math.min(startSpan.node.length, start - startSpan.start));
  const endOffset = Math.max(0, Math.min(endSpan.node.length, end - endSpan.start));
  if (startSpan.node === endSpan.node && endOffset <= startOffset) {
    return null;
  }

  try {
    const range = doc.createRange();
    range.setStart(startSpan.node, startOffset);
    range.setEnd(endSpan.node, endOffset);
    return range;
  } catch {
    return null;
  }
}

/**
 * Finds the first sentence visibly intersecting `viewportBounds`.
 * Evaluating against the iframe's own `doc.defaultView.innerWidth / innerHeight`
 * works cleanly across closed Shadow DOM and multi-column EPUB spreads.
 */
function findFirstVisibleSentenceIndex(
  doc: Document,
  nodeSpans: readonly ExtractedTextNodeSpan[],
  sentences: readonly TextSentenceSegment[],
  viewportBounds: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  },
): number {
  for (let i = 0; i < sentences.length; i += 1) {
    const seg = sentences[i];
    if (!seg) continue;
    const range = buildDomRangeFromOffsets(doc, nodeSpans, seg.start, seg.end);
    if (!range || typeof range.getBoundingClientRect !== "function") continue;
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      continue;
    }
    const verticallyVisible =
      rect.bottom >= viewportBounds.top + 4 && rect.top <= viewportBounds.bottom - 4;
    const horizontallyVisible =
      rect.right >= viewportBounds.left + 4 && rect.left <= viewportBounds.right - 4;
    if (verticallyVisible && horizontallyVisible) {
      return i;
    }
  }
  return 0;
}

function findSentenceIndexAtVisibleRange(
  doc: Document,
  nodeSpans: readonly ExtractedTextNodeSpan[],
  sentences: readonly TextSentenceSegment[],
  visibleStartRange: unknown,
): number | null {
  const visible = visibleStartRange as {
    readonly startContainer?: { readonly ownerDocument?: unknown } | null;
    compareBoundaryPoints?: (how: number, sourceRange: unknown) => number;
  } | null;
  if (!visible || visible.startContainer?.ownerDocument !== doc) {
    return null;
  }
  // DOM spec: `a.compareBoundaryPoints(how, b)` compares:
  //   Range.START_TO_END (1): a.end   vs b.start
  //   Range.END_TO_START (3): a.start vs b.end
  // We want the FIRST sentence whose END is strictly after `visible.start`,
  // i.e. `visible.compareBoundaryPoints(Range.END_TO_START, sentenceRange) < 0`.
  const END_TO_START = typeof Range !== "undefined" ? Range.END_TO_START : 3;
  for (let i = 0; i < sentences.length; i += 1) {
    const seg = sentences[i];
    if (!seg) continue;
    const range = buildDomRangeFromOffsets(doc, nodeSpans, seg.start, seg.end);
    if (!range || typeof visible.compareBoundaryPoints !== "function") continue;
    try {
      if (visible.compareBoundaryPoints(END_TO_START, range) < 0) {
        return i;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Builds an `ExtractedReaderSurface` directly from an engine-supplied
 * `ReadableReaderContent` handle (works across EPUB closed Shadow DOM, PDF
 * canvas pages, sandboxed HTML iframes, and TXT containers).
 */
export function buildExtractedSurfaceFromContent(
  content: ReadableReaderContent | null | undefined,
  maxChunkChars = 240,
): ExtractedReaderSurface | null {
  if (!content) {
    return null;
  }

  if (content.kind === "text") {
    const text = content.text.trim();
    if (text === "") {
      return null;
    }
    const sentences = segmentTextIntoSentences(text, maxChunkChars);
    if (sentences.length === 0) {
      return null;
    }
    return {
      doc: null,
      root: null,
      fullText: text,
      nodeSpans: [],
      sentences,
      startSentenceIndex: 0,
      isPaginated: false,
    };
  }

  const doc = content.doc as Document | null | undefined;
  const root = content.root as HTMLElement | null | undefined;
  if (!doc || !root || typeof doc.createTreeWalker !== "function") {
    return null;
  }

  const { fullText, nodeSpans } = collectTextNodes(doc, root);
  if (fullText.trim() === "" || nodeSpans.length === 0) {
    return null;
  }

  const sentences = segmentTextIntoSentences(fullText, maxChunkChars);
  if (sentences.length === 0) {
    return null;
  }

  let startSentenceIndex = 0;
  const fromVisibleRange = content.visibleStartRange
    ? findSentenceIndexAtVisibleRange(doc, nodeSpans, sentences, content.visibleStartRange)
    : null;

  if (fromVisibleRange !== null) {
    startSentenceIndex = fromVisibleRange;
  } else if (!content.isPaginated) {
    const win = doc.defaultView;
    if (win && win.innerWidth > 0 && win.innerHeight > 0) {
      startSentenceIndex = findFirstVisibleSentenceIndex(doc, nodeSpans, sentences, {
        left: 0,
        top: 0,
        right: win.innerWidth,
        bottom: win.innerHeight,
      });
    } else if (typeof root.getBoundingClientRect === "function") {
      const rect = root.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        startSentenceIndex = findFirstVisibleSentenceIndex(doc, nodeSpans, sentences, rect);
      }
    }
  }

  return {
    doc,
    root,
    fullText,
    nodeSpans,
    sentences,
    startSentenceIndex,
    isPaginated: Boolean(content.isPaginated),
  };
}

/**
 * Fallback light-DOM extractor used when an engine does not implement
 * `getReadableContent()` (e.g., standalone tests or legacy adapters).
 */
export function extractActiveReaderSurface(
  surfaceElement: HTMLElement | null | undefined,
  maxChunkChars = 240,
): ExtractedReaderSurface | null {
  if (typeof document === "undefined" || !surfaceElement) {
    return null;
  }

  const epubTarget = findActiveEpubIframeDoc(surfaceElement);
  const doc = epubTarget?.doc ?? document;
  const pdfLayer = !epubTarget ? surfaceElement.querySelector<HTMLElement>(".textLayer") : null;
  const root = epubTarget?.root ?? pdfLayer ?? surfaceElement;

  const extracted = buildExtractedSurfaceFromContent({ kind: "dom", doc, root }, maxChunkChars);
  if (!extracted) {
    return null;
  }

  if (!epubTarget) {
    const hostRect = surfaceElement.getBoundingClientRect();
    if (hostRect.width > 0 && hostRect.height > 0) {
      return {
        ...extracted,
        startSentenceIndex: findFirstVisibleSentenceIndex(
          doc,
          extracted.nodeSpans,
          extracted.sentences,
          hostRect,
        ),
      };
    }
  }

  return extracted;
}
