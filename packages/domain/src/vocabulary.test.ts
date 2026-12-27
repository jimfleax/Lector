import { describe, expect, it } from "vitest";
import {
  isVocabReviewStatus,
  MAX_VOCAB_AI_DEFINITION_LENGTH,
  MAX_VOCAB_CONTEXT_LENGTH,
  MAX_VOCAB_NOTE_LENGTH,
  MAX_VOCAB_TERM_LENGTH,
  normalizeTerm,
  validateVocabAiDefinition,
  validateVocabContext,
  validateVocabNote,
  validateVocabTerm,
  VOCAB_REVIEW_STATUSES,
  type VocabReviewStatus,
  type VocabularyEntryRecord,
} from "./index.js";

describe("vocabulary domain types", () => {
  it("exposes exact D-17 non-SRS review statuses", () => {
    const statuses: readonly VocabReviewStatus[] = VOCAB_REVIEW_STATUSES;
    expect(statuses).toEqual(["new", "learning", "saved"]);
    expect(isVocabReviewStatus("new")).toBe(true);
    expect(isVocabReviewStatus("learning")).toBe(true);
    expect(isVocabReviewStatus("saved")).toBe(true);
    expect(isVocabReviewStatus("mastered")).toBe(false);
    expect(isVocabReviewStatus("due")).toBe(false);
  });

  it("supports VocabularyEntryRecord without SRS scheduling fields", () => {
    const now = new Date("2026-12-27T10:00:00.000Z");
    const entry: VocabularyEntryRecord = {
      publicId: "bbbb1111-1111-4111-8111-111111111111",
      ownerId: "11111111-1111-4111-8111-111111111111",
      bookId: "22222222-2222-4222-8222-222222222222",
      term: "Ephemeral",
      normalizedTerm: "ephemeral",
      language: "en",
      context: "The moment was ephemeral.",
      note: "Lasting for a very short time",
      sourceAnnotationId: undefined,
      reviewStatus: "new",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    };

    expect(entry.normalizedTerm).toBe("ephemeral");
    expect("nextReviewAt" in entry).toBe(false);
    expect("easeFactor" in entry).toBe(false);
    expect("intervalDays" in entry).toBe(false);
  });
});

describe("normalizeTerm", () => {
  it("trims, collapses internal whitespace, and lowercases", () => {
    expect(normalizeTerm("   Seren   Dipity \t\n  ")).toBe("seren dipity");
    expect(normalizeTerm("  UBIQUITOUS ")).toBe("ubiquitous");
  });

  it("normalizes Unicode strings to NFC", () => {
    // 'e' + combining acute accent (NFD) -> 'é' (NFC)
    const nfd = "cafe\u0301";
    const nfc = "caf\u00e9";
    expect(normalizeTerm(nfd)).toBe(nfc);
    expect(normalizeTerm(`  ${nfd}  `)).toBe(normalizeTerm(nfc));
    // Devanagari term preserved in NFC
    const hindi = "पुस्तक";
    expect(normalizeTerm(`  ${hindi}  `)).toBe(hindi.normalize("NFC"));
  });
});

describe("vocabulary field validation", () => {
  it("validates term non-emptiness, control chars, and length bounds", () => {
    expect(validateVocabTerm("  Gom Jabbar  ")).toEqual({ ok: true, value: "Gom Jabbar" });
    expect(validateVocabTerm("").ok).toBe(false);
    expect(validateVocabTerm("   \t  ").ok).toBe(false);
    expect(validateVocabTerm("bad\u0000term").ok).toBe(false);
    expect(validateVocabTerm("a".repeat(MAX_VOCAB_TERM_LENGTH)).ok).toBe(true);
    expect(validateVocabTerm("a".repeat(MAX_VOCAB_TERM_LENGTH + 1)).ok).toBe(false);
  });

  it("validates context and note bounds", () => {
    expect(validateVocabContext("Short context").ok).toBe(true);
    expect(validateVocabContext("bad\u0000context").ok).toBe(false);
    expect(validateVocabContext("a".repeat(MAX_VOCAB_CONTEXT_LENGTH + 1)).ok).toBe(false);

    expect(validateVocabNote("Personal note").ok).toBe(true);
    expect(validateVocabNote("bad\u0007note").ok).toBe(false);
    expect(validateVocabNote("a".repeat(MAX_VOCAB_NOTE_LENGTH + 1)).ok).toBe(false);

    expect(MAX_VOCAB_AI_DEFINITION_LENGTH).toBe(2000);
    expect(validateVocabAiDefinition("Short AI definition.").ok).toBe(true);
    expect(validateVocabAiDefinition("bad\u0000def").ok).toBe(false);
    expect(validateVocabAiDefinition("a".repeat(MAX_VOCAB_AI_DEFINITION_LENGTH)).ok).toBe(true);
    expect(validateVocabAiDefinition("a".repeat(MAX_VOCAB_AI_DEFINITION_LENGTH + 1)).ok).toBe(
      false,
    );
  });
});
