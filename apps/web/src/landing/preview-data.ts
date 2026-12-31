import type { BookFormat } from "@lector/contracts";
import type { SelectableHighlightColor } from "../annotations/highlight-colors.js";

export const PREVIEW_TABS = ["read", "highlight", "vocabulary", "shelf"] as const;
export type PreviewTabId = (typeof PREVIEW_TABS)[number];

export interface PreviewTabDef {
  readonly id: PreviewTabId;
  readonly label: string;
}

export const PREVIEW_TAB_DEFS: readonly PreviewTabDef[] = [
  { id: "read", label: "Read" },
  { id: "highlight", label: "Highlight" },
  { id: "vocabulary", label: "Vocabulary" },
  { id: "shelf", label: "Shelf" },
];

export const PREVIEW_SECTION_HEADING = "Designed for unhurried reading.";
export const PREVIEW_SECTION_SUBTITLE =
  "Switch between a chapter, saved passages, collected words, and your shelf—all in one quiet workspace.";

/** Public-domain excerpt: Rabindranath Tagore, Gitanjali (1912), Song XXXV. */
export const GITANJALI_META = {
  title: "Gitanjali",
  chapter: "Song XXXV",
  author: "Rabindranath Tagore",
  format: "epub" as BookFormat,
  progress: 0.72,
  fileSizeBytes: 245_000,
} as const;

export const GITANJALI_LINES_BEFORE = [
  "Where the mind is without fear and the head is held high;",
  "Where knowledge is free;",
  "Where the world has not been broken up into fragments by narrow domestic walls;",
  "Where words come out from the depth of truth;",
  "Where tireless striving stretches its arms towards perfection;",
] as const;

export const GITANJALI_HIGHLIGHT_LINE =
  "Where the clear stream of reason has not lost its way into the dreary desert sand of dead habit;";

export const GITANJALI_LINES_AFTER = [
  "Where the mind is led forward by thee into ever-widening thought and action—",
  "Into that heaven of freedom, my Father, let my country awake.",
] as const;

export const PREVIEW_HIGHLIGHT_NOTE = "Clear thinking takes deliberate care against routine.";

export const PREVIEW_DEFAULT_HIGHLIGHT_COLOR: SelectableHighlightColor = "blue";

export interface PreviewVocabItem {
  readonly id: string;
  readonly term: string;
  readonly partOfSpeech: string;
  readonly definition: string;
  readonly contextQuote: string;
}

export const PREVIEW_VOCAB_WORDS: readonly PreviewVocabItem[] = [
  {
    id: "striving",
    term: "striving",
    partOfSpeech: "noun",
    definition: "Sustained, earnest effort toward something worthy or difficult.",
    contextQuote: "Where tireless striving stretches its arms towards perfection;",
  },
  {
    id: "fragments",
    term: "fragments",
    partOfSpeech: "noun",
    definition: "Small parts broken off or separated from a greater whole.",
    contextQuote: "Where the world has not been broken up into fragments by narrow domestic walls;",
  },
  {
    id: "dreary",
    term: "dreary",
    partOfSpeech: "adjective",
    definition: "Dull, bleak, and lifeless; wearing down spirit or clarity.",
    contextQuote:
      "Where the clear stream of reason has not lost its way into the dreary desert sand of dead habit;",
  },
];

export interface PreviewShelfBook {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly format: BookFormat;
  readonly progress: number;
  readonly fileSizeBytes: number;
}

export const PREVIEW_SHELF_BOOKS: readonly PreviewShelfBook[] = [
  {
    id: "gitanjali",
    title: "Gitanjali",
    author: "Rabindranath Tagore",
    format: "epub",
    progress: 0.72,
    fileSizeBytes: 245_000,
  },
  {
    id: "meditations",
    title: "Meditations",
    author: "Marcus Aurelius",
    format: "epub",
    progress: 0.44,
    fileSizeBytes: 420_000,
  },
  {
    id: "walden",
    title: "Walden",
    author: "Henry David Thoreau",
    format: "pdf",
    progress: 0.28,
    fileSizeBytes: 2_800_000,
  },
  {
    id: "pride-and-prejudice",
    title: "Pride and Prejudice",
    author: "Jane Austen",
    format: "txt",
    progress: 0.89,
    fileSizeBytes: 760_000,
  },
];
