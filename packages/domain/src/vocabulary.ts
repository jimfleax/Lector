/**
 * @lector/domain — Vocabulary entry models and normalization helpers (D-17, no SRS).
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import type { PublicId, ValidationResult } from "./library.js";

/** Simple user-toggleable vocabulary review status. SRS/flashcards deferred per D-17. */
export const VOCAB_REVIEW_STATUSES = ["new", "learning", "saved"] as const;
export type VocabReviewStatus = (typeof VOCAB_REVIEW_STATUSES)[number];

export const MAX_VOCAB_TERM_LENGTH = 200;
export const MAX_VOCAB_CONTEXT_LENGTH = 500;
export const MAX_VOCAB_NOTE_LENGTH = 5000;
export const MAX_VOCAB_AI_DEFINITION_LENGTH = 2000;
export const MAX_VOCAB_LANGUAGE_LENGTH = 16;
export const VOCABULARY_SCHEMA_VERSION = 1;

export interface VocabularyEntryRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly bookId?: PublicId | undefined;
  readonly term: string;
  readonly normalizedTerm: string;
  readonly language?: string | undefined;
  readonly context?: string | undefined;
  readonly note?: string | undefined;
  readonly aiDefinition?: string | undefined;
  readonly sourceAnnotationId?: PublicId | undefined;
  readonly reviewStatus: VocabReviewStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt?: Date | null | undefined;
  readonly revision: number;
  readonly schemaVersion: number;
}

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

export function isVocabReviewStatus(value: string): value is VocabReviewStatus {
  return value === "new" || value === "learning" || value === "saved";
}

/**
 * Normalizes a vocabulary term for consistent search and deduplication:
 * Unicode NFC, trimmed, collapsed internal whitespace, lowercased.
 */
export function normalizeTerm(term: string): string {
  return term.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function validateVocabTerm(term: string): ValidationResult<string> {
  if (hasDisallowedControlChars(term)) {
    return { ok: false, reason: "Term must not contain control characters" };
  }
  const trimmed = term.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "Term must not be empty" };
  }
  if (trimmed.length > MAX_VOCAB_TERM_LENGTH) {
    return {
      ok: false,
      reason: `Term must not exceed ${MAX_VOCAB_TERM_LENGTH} characters`,
    };
  }
  return { ok: true, value: trimmed };
}

export function validateVocabContext(context: string): ValidationResult<string> {
  if (hasDisallowedControlChars(context)) {
    return { ok: false, reason: "Context must not contain control characters" };
  }
  if (context.length > MAX_VOCAB_CONTEXT_LENGTH) {
    return {
      ok: false,
      reason: `Context must not exceed ${MAX_VOCAB_CONTEXT_LENGTH} characters`,
    };
  }
  return { ok: true, value: context };
}

export function validateVocabNote(note: string): ValidationResult<string> {
  if (hasDisallowedControlChars(note)) {
    return { ok: false, reason: "Note must not contain control characters" };
  }
  if (note.length > MAX_VOCAB_NOTE_LENGTH) {
    return {
      ok: false,
      reason: `Note must not exceed ${MAX_VOCAB_NOTE_LENGTH} characters`,
    };
  }
  return { ok: true, value: note };
}

export function validateVocabAiDefinition(aiDefinition: string): ValidationResult<string> {
  if (hasDisallowedControlChars(aiDefinition)) {
    return { ok: false, reason: "AI definition must not contain control characters" };
  }
  if (aiDefinition.length > MAX_VOCAB_AI_DEFINITION_LENGTH) {
    return {
      ok: false,
      reason: `AI definition must not exceed ${MAX_VOCAB_AI_DEFINITION_LENGTH} characters`,
    };
  }
  return { ok: true, value: aiDefinition };
}
