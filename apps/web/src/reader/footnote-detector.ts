import type { ReaderReferenceKind, SelectionViewportRect } from "@lector/reader-core";

export const MAX_FOOTNOTE_SNIPPET_LENGTH = 480;

export interface FootnoteLinkHint {
  readonly href?: string | null | undefined;
  readonly epubType?: string | null | undefined;
  readonly role?: string | null | undefined;
  readonly rel?: string | null | undefined;
  readonly className?: string | null | undefined;
  readonly text?: string | null | undefined;
  readonly isSuperscript?: boolean | undefined;
}

export interface FootnoteDetectionResult {
  readonly isReference: boolean;
  readonly kind: ReaderReferenceKind;
}

const NOTE_CLASS_RE =
  /\b(?:footnote|endnote|noteref|footnoteref|endnoteref|bibref|biblioref|cite|citation)\b/i;
const BACKLINK_CLASS_RE = /\b(?:backlink|footnote-back|reversefootnote|doc-backlink)\b/i;
const ENDNOTE_HINT_RE = /\bendnote|edn|rearnotes?\b/i;
const CITATION_HINT_RE = /\bbib(?:lio(?:ref|entry)?)?|cit(?:e|ation|eref)\b/i;
const FRAGMENT_REF_RE =
  /^(?:fn|footnote|endnote|note|en|ref|bib|cite|ftn|edn|nt)[-_.:]?\d+[a-z0-9_-]*$/i;
const FRAGMENT_PREFIX_RE = /^(?:_?ftn|_?edn|fnref|footnote-|endnote-|note-|bib-|cite-)/i;
const SHORT_SUPERSCRIPT_RE = /^\[?(?:\d{1,4}|[a-z]{1,2}|[ivxlcdm]{1,5}|[*†‡§¶#]+)\]?$/i;

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&mdash;": "—",
  "&ndash;": "–",
  "&hellip;": "…",
};

export function detectFootnoteLink(hint: FootnoteLinkHint): FootnoteDetectionResult {
  const epubType = (hint.epubType ?? "").toLowerCase();
  const role = (hint.role ?? "").toLowerCase();
  const rel = (hint.rel ?? "").toLowerCase();
  const className = (hint.className ?? "").toLowerCase();
  const text = (hint.text ?? "").trim();
  const href = (hint.href ?? "").trim();
  const hashIdx = href.indexOf("#");
  const fragment = hashIdx >= 0 ? href.slice(hashIdx + 1) : "";

  if (
    role === "doc-backlink" ||
    epubType.includes("backlink") ||
    BACKLINK_CLASS_RE.test(className)
  ) {
    return { isReference: true, kind: "backlink" };
  }

  if (
    epubType.includes("biblioref") ||
    epubType.includes("biblioentry") ||
    role === "doc-biblioref" ||
    CITATION_HINT_RE.test(className) ||
    (fragment.length > 0 && /^bib|^cite/i.test(fragment))
  ) {
    return { isReference: true, kind: "citation" };
  }

  if (
    epubType.includes("endnote") ||
    ENDNOTE_HINT_RE.test(className) ||
    ENDNOTE_HINT_RE.test(rel) ||
    (fragment.length > 0 && /^(?:endnote|_?edn|en[-_.]?\d)/i.test(fragment))
  ) {
    return { isReference: true, kind: "endnote" };
  }

  if (
    epubType.includes("noteref") ||
    epubType.includes("footnote") ||
    role === "doc-noteref" ||
    rel.includes("footnote") ||
    NOTE_CLASS_RE.test(className)
  ) {
    return { isReference: true, kind: "footnote" };
  }

  if (
    fragment.length > 0 &&
    (FRAGMENT_REF_RE.test(fragment) || FRAGMENT_PREFIX_RE.test(fragment))
  ) {
    return { isReference: true, kind: "footnote" };
  }

  if (
    hint.isSuperscript &&
    text.length > 0 &&
    text.length <= 8 &&
    SHORT_SUPERSCRIPT_RE.test(text)
  ) {
    return { isReference: true, kind: "footnote" };
  }

  return { isReference: false, kind: "reference" };
}

function isValidUnicodeScalar(code: number): boolean {
  return (
    Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
  );
}

export function normalizeReferenceSnippet(
  raw: string,
  maxLength = MAX_FOOTNOTE_SNIPPET_LENGTH,
): string {
  const withoutTags = raw.replace(/<[^>]*>/g, " ");
  const decoded = withoutTags.replace(/&[a-z0-9#]+;/gi, (entity) => {
    const lower = entity.toLowerCase();
    if (lower in HTML_ENTITIES) {
      return HTML_ENTITIES[lower] as string;
    }
    if (lower.startsWith("&#x")) {
      const code = Number.parseInt(lower.slice(3, -1), 16);
      return isValidUnicodeScalar(code) ? String.fromCodePoint(code) : "";
    }
    if (lower.startsWith("&#")) {
      const code = Number.parseInt(lower.slice(2, -1), 10);
      return isValidUnicodeScalar(code) ? String.fromCodePoint(code) : "";
    }
    return entity;
  });
  const collapsed = decoded.replace(/\s+/g, " ").trim();
  const limit = Math.max(16, maxLength);
  if (collapsed.length <= limit) {
    return collapsed;
  }
  const sliced = collapsed.slice(0, limit - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > limit * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

export function deriveReferenceLabel(
  rawText?: string | null,
  href?: string | null,
  kind?: ReaderReferenceKind,
): string {
  const trimmed = (rawText ?? "").replace(/\s+/g, " ").trim();
  if (trimmed.length > 0) {
    return trimmed.length <= 32 ? trimmed : `${trimmed.slice(0, 31).trimEnd()}…`;
  }
  const hashIdx = (href ?? "").indexOf("#");
  if (hashIdx >= 0 && href) {
    const fragment = href
      .slice(hashIdx + 1)
      .replace(/[-_]+/g, " ")
      .trim();
    if (fragment.length > 0) {
      return fragment.length <= 32 ? fragment : `${fragment.slice(0, 31).trimEnd()}…`;
    }
  }
  switch (kind) {
    case "endnote":
      return "Endnote";
    case "citation":
      return "Citation";
    case "backlink":
      return "Backlink";
    default:
      return "Footnote";
  }
}

export interface PopoverSize {
  readonly width: number;
  readonly height: number;
}

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface ClampedPopoverPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: "above" | "below";
}

export function clampPopoverPosition(
  anchorRect: SelectionViewportRect | undefined,
  viewport: ViewportSize,
  popover: PopoverSize,
  margin = 12,
): ClampedPopoverPosition {
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const pw = Math.min(popover.width, Math.max(1, vw - margin * 2));
  const ph = Math.min(popover.height, Math.max(1, vh - margin * 2));

  if (!anchorRect) {
    return {
      top: Math.max(margin, Math.round((vh - ph) / 2)),
      left: Math.max(margin, Math.round((vw - pw) / 2)),
      placement: "below",
    };
  }

  const gap = 8;
  const centerX = anchorRect.left + anchorRect.width / 2;
  const idealLeft = centerX - pw / 2;
  const left = Math.round(Math.max(margin, Math.min(vw - pw - margin, idealLeft)));

  const spaceBelow = vh - (anchorRect.top + anchorRect.height) - margin;
  const spaceAbove = anchorRect.top - margin;

  if (spaceBelow >= ph + gap || spaceBelow >= spaceAbove) {
    const rawTop = anchorRect.top + anchorRect.height + gap;
    const top = Math.round(Math.max(margin, Math.min(vh - ph - margin, rawTop)));
    return { top, left, placement: "below" };
  }

  const rawTop = anchorRect.top - ph - gap;
  const top = Math.round(Math.max(margin, Math.min(vh - ph - margin, rawTop)));
  return { top, left, placement: "above" };
}
