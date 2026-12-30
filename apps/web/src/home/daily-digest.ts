import type { AnnotationRecord, VocabularyEntry } from "@lector/contracts";
import { formatLocalDateKey } from "./home-helpers.js";

export const DIGEST_SPLIT_THRESHOLD = 3;
export const DIGEST_MIN_ITEMS = 3;
export const DIGEST_MAX_ITEMS = 5;

const DEFAULT_HIGHLIGHT_MAX_CHARS = 180;
const DEFAULT_DEFINITION_MAX_CHARS = 140;

export interface HighlightDigestItem {
  readonly kind: "highlight";
  readonly id: string;
  readonly annotation: AnnotationRecord;
  readonly text: string;
  readonly bookId: string;
  readonly createdAt: string;
}

export interface VocabDigestItem {
  readonly kind: "vocab";
  readonly id: string;
  readonly entry: VocabularyEntry;
  readonly term: string;
  readonly definition?: string;
  readonly bookId?: string;
  readonly createdAt: string;
}

export type DigestItem = HighlightDigestItem | VocabDigestItem;

export interface SelectDailyDigestOptions {
  readonly highlights?: readonly AnnotationRecord[];
  readonly vocab?: readonly VocabularyEntry[];
  readonly now?: Date;
  readonly shuffleSeed?: number;
  readonly maxItems?: number;
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function truncateDigestText(text: string, maxLength = DEFAULT_HIGHLIGHT_MAX_CHARS): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  if (maxLength <= 1) {
    return "…";
  }
  const limit = maxLength - 1;
  const slice = normalized.slice(0, limit);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(limit * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\s]+$/, "")}…`;
}

function isResurfaceableHighlight(annotation: AnnotationRecord): boolean {
  if (annotation.deletedAt) {
    return false;
  }
  if (annotation.type !== "highlight") {
    return false;
  }
  return Boolean(annotation.selectedText && annotation.selectedText.trim().length > 0);
}

function isResurfaceableVocab(entry: VocabularyEntry): boolean {
  if (entry.deletedAt) {
    return false;
  }
  return entry.term.trim().length > 0;
}

function toHighlightDigestItem(annotation: AnnotationRecord): HighlightDigestItem {
  const rawText = annotation.selectedText ?? "";
  return {
    kind: "highlight",
    id: `highlight:${annotation.publicId}`,
    annotation,
    text: truncateDigestText(rawText, DEFAULT_HIGHLIGHT_MAX_CHARS),
    bookId: annotation.bookId,
    createdAt: annotation.createdAt,
  };
}

function toVocabDigestItem(entry: VocabularyEntry): VocabDigestItem {
  const rawDefinition = entry.aiDefinition ?? entry.note ?? entry.context;
  const trimmedDefinition = rawDefinition?.trim();
  return {
    kind: "vocab",
    id: `vocab:${entry.publicId}`,
    entry,
    term: entry.term.trim(),
    ...(trimmedDefinition
      ? { definition: truncateDigestText(trimmedDefinition, DEFAULT_DEFINITION_MAX_CHARS) }
      : {}),
    ...(entry.bookId ? { bookId: entry.bookId } : {}),
    createdAt: entry.createdAt,
  };
}

export function shouldShowDailyDigest(
  highlights: readonly AnnotationRecord[] = [],
  vocab: readonly VocabularyEntry[] = [],
): boolean {
  let count = 0;
  for (const annotation of highlights) {
    if (isResurfaceableHighlight(annotation)) {
      count += 1;
      if (count >= DIGEST_SPLIT_THRESHOLD) {
        return true;
      }
    }
  }
  for (const entry of vocab) {
    if (isResurfaceableVocab(entry)) {
      count += 1;
      if (count >= DIGEST_SPLIT_THRESHOLD) {
        return true;
      }
    }
  }
  return false;
}

export function selectDailyDigestItems(options: SelectDailyDigestOptions): readonly DigestItem[] {
  const {
    highlights = [],
    vocab = [],
    now = new Date(),
    shuffleSeed = 0,
    maxItems = DIGEST_MAX_ITEMS,
  } = options;

  const pool: DigestItem[] = [];
  for (const annotation of highlights) {
    if (isResurfaceableHighlight(annotation)) {
      pool.push(toHighlightDigestItem(annotation));
    }
  }
  for (const entry of vocab) {
    if (isResurfaceableVocab(entry)) {
      pool.push(toVocabDigestItem(entry));
    }
  }

  if (pool.length === 0) {
    return [];
  }

  // Sort deterministically before shuffling so input order does not change the daily pick.
  pool.sort((a, b) => a.id.localeCompare(b.id));

  const dateKey = formatLocalDateKey(now);
  const seed = hashSeed(`${dateKey}:${shuffleSeed}`);
  const random = createMulberry32(seed);

  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const current = pool[i];
    const target = pool[j];
    if (current !== undefined && target !== undefined) {
      pool[i] = target;
      pool[j] = current;
    }
  }

  const clampedMax = Math.max(DIGEST_MIN_ITEMS, Math.min(DIGEST_MAX_ITEMS, Math.floor(maxItems)));
  return pool.slice(0, Math.min(clampedMax, pool.length));
}

export function formatDigestDate(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
    }).format(now);
  } catch {
    return formatLocalDateKey(now);
  }
}
