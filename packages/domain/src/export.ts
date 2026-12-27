/**
 * @lector/domain — Export job metadata, limits, manifest types, and safe formatters.
 *
 * RULE: Pure domain module — zero node, framework, database, or browser imports.
 */

import type { PublicId } from "./library.js";

export const EXPORT_FORMAT_VERSION = "2026-12-v1" as const;

export const EXPORT_LIMITS = {
  maxBooks: 5_000,
  maxCollections: 500,
  maxAnnotations: 20_000,
  maxVocabulary: 20_000,
  maxReviews: 5_000,
  maxSessions: 50_000,
  maxArchiveBytes: 50 * 1024 * 1024,
} as const;

export const EXPORT_JOB_STATES = ["pending", "streaming", "completed", "failed"] as const;
export type ExportJobState = (typeof EXPORT_JOB_STATES)[number];

export interface ExportCounts {
  readonly books: number;
  readonly collections: number;
  readonly progress: number;
  readonly annotations: number;
  readonly vocabulary: number;
  readonly reviews: number;
  readonly goals: number;
  readonly sessions: number;
  readonly aiHistory?: number | undefined;
}

export interface ExportManifest {
  readonly formatVersion: string;
  readonly exportedAt: string;
  readonly jobId: PublicId;
  readonly excludesCommercialBinaries: true;
  readonly includeAiHistory: boolean;
  readonly counts: ExportCounts;
  readonly files: readonly string[];
}

export interface ExportJobRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly state: ExportJobState;
  readonly counts: ExportCounts;
  readonly byteSize?: number | undefined;
  readonly excludesCommercialBinaries: true;
  readonly includeAiHistory: boolean;
  readonly createdAt: Date;
  readonly completedAt?: Date | undefined;
  readonly errorCode?: string | undefined;
}

const CSV_FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);

/**
 * Neutralizes spreadsheet formula injection (CSV/TSV injection) by prefixing
 * dangerous leading characters with a single quote.
 */
export function neutralizeCsvFormula(value: string): string {
  if (value.length === 0) return value;
  const firstChar = value[0];
  if (firstChar !== undefined && CSV_FORMULA_PREFIXES.has(firstChar)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Safely encodes a single CSV cell: converts to string, neutralizes formula
 * injection, and quotes/doubles embedded quotes when needed.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const safe = neutralizeCsvFormula(String(value));
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/**
 * Escapes HTML metacharacters to prevent XSS in exported `.html` notes.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Escapes Markdown control characters for user-supplied text in exported `.md` notes.
 */
export function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]()<>#+\-!|]/g, (char) => `\\${char}`);
}

export function formatSafeMarkdownNote(input: {
  readonly title: string;
  readonly body: string;
  readonly sourceQuote?: string | undefined;
  readonly createdAt?: string | undefined;
}): string {
  const lines: string[] = [`## ${escapeMarkdown(input.title)}`];
  if (input.createdAt !== undefined && input.createdAt.length > 0) {
    lines.push("", `*Created:* ${escapeMarkdown(input.createdAt)}`);
  }
  if (input.sourceQuote !== undefined && input.sourceQuote.trim().length > 0) {
    const quoted = input.sourceQuote
      .split(/\r?\n/)
      .map((line) => `> ${escapeMarkdown(line)}`)
      .join("\n");
    lines.push("", quoted);
  }
  if (input.body.trim().length > 0) {
    lines.push("", escapeMarkdown(input.body));
  }
  return `${lines.join("\n")}\n`;
}
