/**
 * @lector/domain — Annotation models and pure validation helpers.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import type { PublicId, ValidationResult } from "./library.js";

export const ANNOTATION_TYPES = ["highlight", "note", "bookmark"] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink", "purple", "none"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const ANCHOR_STATES = ["resolved", "reanchored", "unresolved"] as const;
export type AnchorState = (typeof ANCHOR_STATES)[number];

export const MAX_ANNOTATION_SELECTED_TEXT_LENGTH = 2000;
export const MAX_ANNOTATION_NOTE_LENGTH = 10000;
export const ANNOTATION_SCHEMA_VERSION = 1;

export interface AnnotationRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly bookId: PublicId;
  readonly type: AnnotationType;
  readonly selectedText?: string | undefined;
  readonly note?: string | undefined;
  readonly location: Readonly<Record<string, unknown>>;
  readonly color: HighlightColor;
  readonly anchorState: AnchorState;
  readonly anchorConfidence?: number | undefined;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt?: Date | null | undefined;
  readonly revision: number;
  readonly schemaVersion: number;
}

/** Rejects ASCII control characters except tab (0x09), LF (0x0a), and CR (0x0d). */
function hasDisallowedControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      return true;
    }
  }
  return false;
}

export function isAnnotationType(value: string): value is AnnotationType {
  return value === "highlight" || value === "note" || value === "bookmark";
}

export function isHighlightColor(value: string): value is HighlightColor {
  return (
    value === "yellow" ||
    value === "green" ||
    value === "blue" ||
    value === "pink" ||
    value === "purple" ||
    value === "none"
  );
}

export function isAnchorState(value: string): value is AnchorState {
  return value === "resolved" || value === "reanchored" || value === "unresolved";
}

export function defaultColorForAnnotationType(type: AnnotationType): HighlightColor {
  return type === "highlight" ? "yellow" : "none";
}

export function validateAnnotationSelectedText(text: string): ValidationResult<string> {
  if (hasDisallowedControlChars(text)) {
    return { ok: false, reason: "Selected text must not contain control characters" };
  }
  if (text.length > MAX_ANNOTATION_SELECTED_TEXT_LENGTH) {
    return {
      ok: false,
      reason: `Selected text must not exceed ${MAX_ANNOTATION_SELECTED_TEXT_LENGTH} characters`,
    };
  }
  return { ok: true, value: text };
}

export function validateAnnotationNote(note: string): ValidationResult<string> {
  if (hasDisallowedControlChars(note)) {
    return { ok: false, reason: "Note must not contain control characters" };
  }
  if (note.length > MAX_ANNOTATION_NOTE_LENGTH) {
    return {
      ok: false,
      reason: `Note must not exceed ${MAX_ANNOTATION_NOTE_LENGTH} characters`,
    };
  }
  return { ok: true, value: note };
}

/**
 * Optimistic concurrency guard for revisioned records.
 * Allows updates when `baseRevision` is omitted (single-device edit) or matches `currentRevision`.
 */
export function canApplyRevision(
  currentRevision: number,
  baseRevision?: number | undefined,
): boolean {
  if (!Number.isInteger(currentRevision) || currentRevision < 0) return false;
  if (baseRevision === undefined) return true;
  if (!Number.isInteger(baseRevision) || baseRevision < 0) return false;
  return baseRevision === currentRevision;
}

export function nextRevision(currentRevision: number): number {
  if (!Number.isInteger(currentRevision) || currentRevision < 0) {
    throw new RangeError("Revision must be a non-negative integer");
  }
  return currentRevision + 1;
}

export function isDeleted(record: { readonly deletedAt?: Date | null | undefined }): boolean {
  return record.deletedAt instanceof Date && Number.isFinite(record.deletedAt.getTime());
}
