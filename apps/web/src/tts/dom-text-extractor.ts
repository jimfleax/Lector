import { segmentTextIntoSentences } from "./sentence-segmenter.js";
import type { TextSentenceSegment } from "./types.js";

export interface ExtractedTextNodeSpan {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
}

export interface ExtractedReaderSurface {
  readonly doc: Document;
  readonly root: HTMLElement;
  readonly fullText: string;
  readonly nodeSpans: readonly ExtractedTextNodeSpan[];
  readonly sentences: readonly TextSentenceSegment[];
  readonly startSentenceIndex: number;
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
    if (SKIP_TAGS.has(curr.tagName.toUpperCase())) {
      return true;
    }
    if (
      curr.getAttribute("aria-hidden") === "true" ||
      curr.hasAttribute("data-lector-tts-ignore") ||
      curr.hasAttribute("hidden")
    ) {
      return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

function findActiveEpubIframeDoc(host: ParentNode): { doc: Document; root: HTMLElement; iframeRect: DOMRect } | null {
  const candidates: Array<{ doc: Document; root: HTMLElement; iframeRect: DOMRect; score: number }> = [];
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
        const overlapX = Math.max(0, Math.min(rect.right, hostRect.right) - Math.max(rect.left, hostRect.left));
        const overlapY = Math.max(0, Math.min(rect.bottom, hostRect.bottom) - Math.max(rect.top, hostRect.top));
        score = overlapX * overlapY;
      }
      if (score > 0) {
        candidates.push({ doc, root: doc.body, iframeRect: rect, score });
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

function collectTextNodes(doc: Document, root: HTMLElement): {
  fullText: string;
  nodeSpans: ExtractedTextNodeSpan[];
} {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodeSpans: ExtractedTextNodeSpan[] = [];
  let fullText = "";
  let lastBlock: Element | null = null;

  let current = walker.nextNode();
  while (current !== null) {
    const textNode = current as Text;
    const raw = textNode.nodeValue ?? "";
    if (raw.length > 0 && !isNodeHiddenOrIgnored(textNode)) {
      let block: Element | null = textNode.parentElement;
      while (block && block !== root && !BLOCK_TAGS.has(block.tagName.toUpperCase())) {
        block = block.parentElement;
      }
      if (lastBlock !== null && block !== null && block !== lastBlock && fullText.length > 0) {
        if (!fullText.endsWith("\n\n")) {
          fullText += "\n\n";
        }
      } else if (fullText.length > 0 && !/\s$/.test(fullText) && !/^\s/.test(raw)) {
        // Avoid gluing adjacent PDF textLayer spans together without spaces.
        const prevEl = textNode.parentElement;
        if (prevEl?.closest(".textLayer")) {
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
 * Finds the first sentence visibly intersecting the active reader viewport so
 * read-aloud begins on the current page rather than the top of the chapter.
 */
function findFirstVisibleSentenceIndex(
  doc: Document,
  nodeSpans: readonly ExtractedTextNodeSpan[],
  sentences: readonly TextSentenceSegment[],
  hostViewport: DOMRect,
  iframeOrigin: { readonly x: number; readonly y: number },
): number {
  for (let i = 0; i < sentences.length; i += 1) {
    const seg = sentences[i];
    if (!seg) continue;
    const range = buildDomRangeFromOffsets(doc, nodeSpans, seg.start, seg.end);
    if (!range) continue;
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      continue;
    }
    const top = rect.top + iframeOrigin.y;
    const bottom = rect.bottom + iframeOrigin.y;
    const left = rect.left + iframeOrigin.x;
    const right = rect.right + iframeOrigin.x;
    const verticallyVisible = bottom >= hostViewport.top + 4 && top <= hostViewport.bottom - 4;
    const horizontallyVisible = right >= hostViewport.left + 4 && left <= hostViewport.right - 4;
    if (verticallyVisible && horizontallyVisible) {
      return i;
    }
  }
  return 0;
}

/**
 * Extracts readable prose segments and DOM offset mappings from the active
 * reader surface (EPUB shadow-DOM iframe, TXT/HTML container, or PDF textLayer).
 */
export function extractActiveReaderSurface(
  surfaceElement: HTMLElement | null | undefined,
  maxChunkChars = 240,
): ExtractedReaderSurface | null {
  if (typeof document === "undefined" || !surfaceElement) {
    return null;
  }

  const hostRect = surfaceElement.getBoundingClientRect();
  const epubTarget = findActiveEpubIframeDoc(surfaceElement);
  const doc = epubTarget?.doc ?? document;
  const pdfLayer = !epubTarget ? surfaceElement.querySelector<HTMLElement>(".textLayer") : null;
  const root = epubTarget?.root ?? pdfLayer ?? surfaceElement;

  const { fullText, nodeSpans } = collectTextNodes(doc, root);
  if (fullText.trim() === "" || nodeSpans.length === 0) {
    return null;
  }

  const sentences = segmentTextIntoSentences(fullText, maxChunkChars);
  if (sentences.length === 0) {
    return null;
  }

  const iframeOrigin = epubTarget
    ? { x: epubTarget.iframeRect.left, y: epubTarget.iframeRect.top }
    : { x: 0, y: 0 };

  const startSentenceIndex =
    hostRect.width > 0 && hostRect.height > 0
      ? findFirstVisibleSentenceIndex(doc, nodeSpans, sentences, hostRect, iframeOrigin)
      : 0;

  return {
    doc,
    root,
    fullText,
    nodeSpans,
    sentences,
    startSentenceIndex,
  };
}
