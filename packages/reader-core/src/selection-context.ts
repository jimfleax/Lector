/**
 * @lector/reader-core — Pure helpers for paragraph-bounded selection context
 * and viewport rect normalization.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import type { SelectionViewportRect } from "./contracts.js";

export const DEFAULT_SELECTION_CONTEXT_CHARS = 300;

export interface SelectionContextSlice {
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

function clampMaxChars(maxChars?: number): number {
  if (typeof maxChars !== "number" || !Number.isFinite(maxChars) || maxChars <= 0) {
    return DEFAULT_SELECTION_CONTEXT_CHARS;
  }
  return Math.floor(maxChars);
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function findParagraphBoundaryBefore(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const idx = normalized.lastIndexOf("\n\n");
  return idx >= 0 ? normalized.slice(idx + 2) : normalized;
}

function findParagraphBoundaryAfter(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const idx = normalized.indexOf("\n\n");
  return idx >= 0 ? normalized.slice(0, idx) : normalized;
}

function trimLeadingWordBoundary(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  const sliced = value.slice(value.length - maxChars);
  const firstSpace = sliced.indexOf(" ");
  if (firstSpace > 0 && firstSpace < sliced.length - 1) {
    return sliced.slice(firstSpace + 1).trim();
  }
  return sliced.trim();
}

function trimTrailingWordBoundary(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  const sliced = value.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace > 0) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

/**
 * Extracts up to `maxChars` of surrounding context before and after a raw DOM
 * selection range, respecting blank-line paragraph boundaries and word edges.
 */
export function extractSelectionContextFromDomText(
  beforeRaw: string,
  afterRaw: string,
  maxChars: number = DEFAULT_SELECTION_CONTEXT_CHARS,
): SelectionContextSlice {
  const limit = clampMaxChars(maxChars);
  const beforeParagraph = normalizeWhitespace(findParagraphBoundaryBefore(beforeRaw));
  const afterParagraph = normalizeWhitespace(findParagraphBoundaryAfter(afterRaw));
  const prefix = trimLeadingWordBoundary(beforeParagraph, limit);
  const suffix = trimTrailingWordBoundary(afterParagraph, limit);

  return {
    ...(prefix.length > 0 ? { prefix } : {}),
    ...(suffix.length > 0 ? { suffix } : {}),
  };
}

/**
 * Extracts up to `maxChars` of surrounding context from a full chapter/document
 * string given `[startOffset, endOffset)`, without crossing paragraph breaks.
 */
export function extractSurroundingContext(
  fullText: string,
  startOffset: number,
  endOffset: number,
  maxChars: number = DEFAULT_SELECTION_CONTEXT_CHARS,
): SelectionContextSlice {
  const limit = clampMaxChars(maxChars);
  const safeStart = Math.max(0, Math.min(fullText.length, startOffset));
  const safeEnd = Math.max(safeStart, Math.min(fullText.length, endOffset));
  const lookbackStart = Math.max(0, safeStart - limit * 2);
  const lookaheadEnd = Math.min(fullText.length, safeEnd + limit * 2);
  return extractSelectionContextFromDomText(
    fullText.slice(lookbackStart, safeStart),
    fullText.slice(safeEnd, lookaheadEnd),
    limit,
  );
}

/**
 * Converts a DOMRect-like object into a finite plain `SelectionViewportRect`,
 * or returns `undefined` if dimensions are invalid or zero.
 */
export function normalizeViewportRect(
  rect:
    | {
        readonly top: number;
        readonly left: number;
        readonly width: number;
        readonly height: number;
      }
    | null
    | undefined,
  offsetX = 0,
  offsetY = 0,
): SelectionViewportRect | undefined {
  if (!rect) {
    return undefined;
  }
  const top = rect.top + offsetY;
  const left = rect.left + offsetX;
  const width = rect.width;
  const height = rect.height;
  if (
    !Number.isFinite(top) ||
    !Number.isFinite(left) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    (width <= 0 && height <= 0)
  ) {
    return undefined;
  }
  return { top, left, width: Math.max(0, width), height: Math.max(0, height) };
}
