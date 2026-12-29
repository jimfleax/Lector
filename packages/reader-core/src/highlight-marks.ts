/**
 * @lector/reader-core — Theme-aware inline highlight background colors and
 * pure/DOM text-range mark painting helpers.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import type { ReaderDecoration } from "./contracts.js";

export type HighlightMarkColor = "yellow" | "green" | "blue" | "pink" | "purple";

export const LIGHT_HIGHLIGHT_BG: Readonly<Record<HighlightMarkColor, string>> = {
  yellow: "rgba(251, 191, 36, 0.38)",
  green: "rgba(52, 211, 153, 0.34)",
  blue: "rgba(96, 165, 250, 0.32)",
  pink: "rgba(251, 113, 133, 0.32)",
  purple: "rgba(167, 139, 250, 0.32)",
};

export const DARK_HIGHLIGHT_BG: Readonly<Record<HighlightMarkColor, string>> = {
  yellow: "rgba(251, 191, 36, 0.28)",
  green: "rgba(52, 211, 153, 0.26)",
  blue: "rgba(96, 165, 250, 0.28)",
  pink: "rgba(251, 113, 133, 0.26)",
  purple: "rgba(167, 139, 250, 0.28)",
};

const VALID_COLORS = new Set<string>(["yellow", "green", "blue", "pink", "purple"]);

export function resolveHighlightBackground(color: string | undefined, isDark: boolean): string {
  const palette = isDark ? DARK_HIGHLIGHT_BG : LIGHT_HIGHLIGHT_BG;
  if (color && VALID_COLORS.has(color)) {
    return palette[color as HighlightMarkColor];
  }
  return palette.yellow;
}

export interface TextMatchRange {
  readonly start: number;
  readonly end: number;
}

function commonSuffixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let len = 0;
  for (let i = 1; i <= max; i += 1) {
    if (a[a.length - i] === b[b.length - i]) {
      len += 1;
    } else {
      break;
    }
  }
  return len;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let len = 0;
  for (let i = 0; i < max; i += 1) {
    if (a[i] === b[i]) {
      len += 1;
    } else {
      break;
    }
  }
  return len;
}

function buildWhitespaceNormalizedMap(text: string): {
  readonly normalized: string;
  readonly origStarts: number[];
  readonly origEnds: number[];
} {
  let normalized = "";
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  let inSpace = false;
  let spaceStart = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (/\s/.test(ch)) {
      if (!inSpace) {
        inSpace = true;
        spaceStart = i;
      }
      continue;
    }
    if (inSpace) {
      normalized += " ";
      origStarts.push(spaceStart);
      origEnds.push(i);
      inSpace = false;
    }
    normalized += ch;
    origStarts.push(i);
    origEnds.push(i + 1);
  }
  if (inSpace) {
    normalized += " ";
    origStarts.push(spaceStart);
    origEnds.push(text.length);
  }
  return { normalized, origStarts, origEnds };
}

/**
 * Finds the best `[start, end)` match for `exact` in `fullText`, using optional
 * `prefix`/`suffix` context to disambiguate repeated quotes and falling back
 * to whitespace-collapsed matching for HTML/EPUB line wraps.
 */
export function findQuoteRangeInText(
  fullText: string,
  exact: string,
  prefix?: string | undefined,
  suffix?: string | undefined,
): TextMatchRange | null {
  const needle = exact.trim();
  if (needle === "" || fullText === "") {
    return null;
  }

  const candidates: TextMatchRange[] = [];
  let from = 0;
  while (from <= fullText.length - needle.length) {
    const idx = fullText.indexOf(needle, from);
    if (idx < 0) {
      break;
    }
    candidates.push({ start: idx, end: idx + needle.length });
    from = idx + 1;
  }

  if (candidates.length === 0) {
    const needleNorm = needle.replace(/\s+/g, " ");
    const mapped = buildWhitespaceNormalizedMap(fullText);
    let normFrom = 0;
    while (normFrom <= mapped.normalized.length - needleNorm.length) {
      const idx = mapped.normalized.indexOf(needleNorm, normFrom);
      if (idx < 0) {
        break;
      }
      const start = mapped.origStarts[idx];
      const end = mapped.origEnds[idx + needleNorm.length - 1];
      if (start !== undefined && end !== undefined && end > start) {
        candidates.push({ start, end });
      }
      normFrom = idx + 1;
    }
  }

  if (candidates.length === 0) {
    return null;
  }
  if (candidates.length === 1) {
    return candidates[0] ?? null;
  }

  const wantPrefix = prefix?.replace(/\s+/g, " ").trim() ?? "";
  const wantSuffix = suffix?.replace(/\s+/g, " ").trim() ?? "";
  if (wantPrefix === "" && wantSuffix === "") {
    return candidates[0] ?? null;
  }

  let best = candidates[0];
  let bestScore = -1;
  for (const cand of candidates) {
    const before = fullText
      .slice(Math.max(0, cand.start - Math.max(wantPrefix.length, 64)), cand.start)
      .replace(/\s+/g, " ")
      .trimEnd();
    const after = fullText
      .slice(cand.end, Math.min(fullText.length, cand.end + Math.max(wantSuffix.length, 64)))
      .replace(/\s+/g, " ")
      .trimStart();
    const score =
      (wantPrefix !== "" ? commonSuffixLength(before, wantPrefix) : 0) +
      (wantSuffix !== "" ? commonPrefixLength(after, wantSuffix) : 0);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best ?? null;
}

const SKIPPED_MARK_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG"]);
const MARK_ATTR_ID = "data-lector-highlight-id";
const MARK_ATTR_COLOR = "data-lector-highlight-color";

interface TextNodeSegment {
  readonly node: {
    textContent: string | null;
    parentNode: {
      insertBefore(newNode: unknown, refNode: unknown): unknown;
      replaceChild(newChild: unknown, oldChild: unknown): unknown;
      normalize?(): void;
      tagName?: string;
    } | null;
    splitText?(offset: number): unknown;
  };
  readonly start: number;
  readonly end: number;
}

interface MarkDomElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  style: Record<string, string>;
  firstChild: unknown;
  parentNode: {
    insertBefore(newNode: unknown, refNode: unknown): unknown;
    removeChild(child: unknown): unknown;
    normalize?(): void;
  } | null;
  appendChild(child: unknown): unknown;
}

interface MarkDomRoot {
  querySelectorAll?(selector: string): ArrayLike<MarkDomElement>;
  ownerDocument?: {
    createElement(tagName: string): MarkDomElement;
    createTreeWalker?(
      root: unknown,
      whatToShow: number,
    ): {
      nextNode(): unknown;
    };
  } | null;
}

/**
 * Unwraps every `<mark data-lector-highlight-id="...">` inside `root` and normalizes
 * adjacent text nodes so repeated calls are completely idempotent.
 */
export function clearHighlightMarks(root: MarkDomRoot | null | undefined): void {
  if (!root || typeof root.querySelectorAll !== "function") {
    return;
  }
  const marks = Array.from(root.querySelectorAll(`mark[${MARK_ATTR_ID}]`));
  const parents = new Set<{ normalize?(): void }>();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) {
      continue;
    }
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parents.add(parent);
  }
  for (const parent of parents) {
    parent.normalize?.();
  }
}

function collectTextSegments(
  root: MarkDomRoot,
  doc: NonNullable<MarkDomRoot["ownerDocument"]>,
): { readonly segments: TextNodeSegment[]; readonly fullText: string } {
  const segments: TextNodeSegment[] = [];
  let fullText = "";
  if (typeof doc.createTreeWalker !== "function") {
    return { segments, fullText };
  }
  // NodeFilter.SHOW_TEXT === 4 (avoid referencing global NodeFilter in headless runtimes)
  const walker = doc.createTreeWalker(root, 4);
  let current = walker.nextNode() as
    | (TextNodeSegment["node"] & { readonly parentElement?: { tagName?: string } | null })
    | null;
  while (current !== null) {
    const parentTag = (current.parentElement?.tagName ?? current.parentNode?.tagName ?? "")
      .toString()
      .toUpperCase();
    const content = current.textContent ?? "";
    if (!SKIPPED_MARK_TAGS.has(parentTag) && content.length > 0) {
      const start = fullText.length;
      fullText += content;
      segments.push({ node: current, start, end: fullText.length });
    }
    current = walker.nextNode() as
      | (TextNodeSegment["node"] & { readonly parentElement?: { tagName?: string } | null })
      | null;
  }
  return { segments, fullText };
}

function wrapTextSlice(
  doc: NonNullable<MarkDomRoot["ownerDocument"]>,
  node: TextNodeSegment["node"],
  sliceStart: number,
  sliceEnd: number,
  decoration: ReaderDecoration,
  bgColor: string,
): void {
  if (typeof node.splitText !== "function" || !node.parentNode) {
    return;
  }
  const len = (node.textContent ?? "").length;
  const clampedStart = Math.max(0, Math.min(len, sliceStart));
  const clampedEnd = Math.max(clampedStart, Math.min(len, sliceEnd));
  if (clampedEnd <= clampedStart) {
    return;
  }

  let target = node;
  if (clampedStart > 0) {
    target = node.splitText(clampedStart) as TextNodeSegment["node"];
  }
  if (clampedEnd - clampedStart < (target.textContent ?? "").length) {
    target.splitText?.(clampedEnd - clampedStart);
  }
  const parent = target.parentNode;
  if (!parent) {
    return;
  }
  const mark = doc.createElement("mark");
  mark.setAttribute(MARK_ATTR_ID, decoration.id);
  mark.setAttribute(MARK_ATTR_COLOR, decoration.color ?? "yellow");
  mark.style.backgroundColor = bgColor;
  mark.style.color = "inherit";
  mark.style.borderRadius = "2px";
  mark.style.padding = "0";
  mark.style.cursor = "pointer";
  parent.insertBefore(mark, target);
  mark.appendChild(target);
}

/**
 * Paints highlight decorations directly as `<mark>` background colors inside `root`.
 * Clears previously painted marks first so updates/deletions are clean and idempotent.
 */
export function applyHighlightMarksToRoot(
  root: MarkDomRoot | null | undefined,
  decorations: readonly ReaderDecoration[],
  isDark: boolean,
  options?: {
    readonly offsetWindowStart?: number;
  },
): number {
  if (!root) {
    return 0;
  }
  clearHighlightMarks(root);
  const doc = root.ownerDocument;
  if (
    !doc ||
    typeof doc.createElement !== "function" ||
    typeof doc.createTreeWalker !== "function"
  ) {
    return 0;
  }

  const highlights = decorations.filter(
    (d) => d.kind === "highlight" && d.color !== undefined && d.color !== "none",
  );
  if (highlights.length === 0) {
    return 0;
  }

  const { segments, fullText } = collectTextSegments(root, doc);
  if (segments.length === 0 || fullText.length === 0) {
    return 0;
  }

  interface PlannedMark {
    readonly decoration: ReaderDecoration;
    readonly start: number;
    readonly end: number;
    readonly bgColor: string;
  }

  const planned: PlannedMark[] = [];
  const winStart = options?.offsetWindowStart ?? 0;

  for (const dec of highlights) {
    const payload = dec.anchor.payload;
    let range: TextMatchRange | null = null;
    if (
      (payload.kind === "txt" || payload.kind === "html") &&
      typeof payload.startOffset === "number" &&
      typeof payload.endOffset === "number" &&
      payload.endOffset > payload.startOffset
    ) {
      const localStart = payload.startOffset - winStart;
      const localEnd = payload.endOffset - winStart;
      if (localEnd > 0 && localStart < fullText.length) {
        range = {
          start: Math.max(0, localStart),
          end: Math.min(fullText.length, localEnd),
        };
      }
    }
    if (!range && payload.textQuote?.exact) {
      range = findQuoteRangeInText(
        fullText,
        payload.textQuote.exact,
        payload.textQuote.prefix,
        payload.textQuote.suffix,
      );
    }
    if (!range || range.end <= range.start) {
      continue;
    }
    planned.push({
      decoration: dec,
      start: range.start,
      end: range.end,
      bgColor: resolveHighlightBackground(dec.color, isDark),
    });
  }

  if (planned.length === 0) {
    return 0;
  }

  // Apply slices in reverse document order so splitting a Text node never shifts earlier offsets.
  interface SliceOp {
    readonly segIndex: number;
    readonly sliceStart: number;
    readonly sliceEnd: number;
    readonly decoration: ReaderDecoration;
    readonly bgColor: string;
  }

  const ops: SliceOp[] = [];
  for (const plan of planned) {
    // Binary search for the first segment whose end is strictly after plan.start.
    let lo = 0;
    let hi = segments.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const seg = segments[mid];
      if (seg && seg.end <= plan.start) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    for (let i = lo; i < segments.length; i += 1) {
      const seg = segments[i];
      if (!seg) continue;
      if (seg.start >= plan.end) break;
      const sliceStart = Math.max(0, plan.start - seg.start);
      const sliceEnd = Math.min(seg.end - seg.start, plan.end - seg.start);
      if (sliceEnd > sliceStart) {
        ops.push({
          segIndex: i,
          sliceStart,
          sliceEnd,
          decoration: plan.decoration,
          bgColor: plan.bgColor,
        });
      }
    }
  }

  // Deterministic tie-break (longest span first when sharing start offset), then split
  // overlapping ops into disjoint intervals per segment so <mark> never nests inside <mark>.
  ops.sort(
    (a, b) =>
      a.segIndex - b.segIndex ||
      a.sliceStart - b.sliceStart ||
      b.sliceEnd - a.sliceEnd ||
      (a.decoration.id < b.decoration.id ? -1 : a.decoration.id > b.decoration.id ? 1 : 0),
  );
  const disjointOps: SliceOp[] = [];
  let activeSegIndex = -1;
  let coveredEnd = 0;
  for (const op of ops) {
    if (op.segIndex !== activeSegIndex) {
      activeSegIndex = op.segIndex;
      coveredEnd = 0;
    }
    const effectiveStart = Math.max(op.sliceStart, coveredEnd);
    if (op.sliceEnd > effectiveStart) {
      disjointOps.push({
        ...op,
        sliceStart: effectiveStart,
      });
      coveredEnd = op.sliceEnd;
    }
  }

  for (let i = disjointOps.length - 1; i >= 0; i -= 1) {
    const op = disjointOps[i];
    if (!op) continue;
    const seg = segments[op.segIndex];
    if (!seg) continue;
    wrapTextSlice(doc, seg.node, op.sliceStart, op.sliceEnd, op.decoration, op.bgColor);
  }

  return planned.length;
}
