import { describe, expect, it } from "vitest";
import {
  AI_CONSENT_VERSION,
  AiCapabilitiesEnvelopeSchema,
  AiRequestSchema,
  AiResponseEnvelopeSchema,
  AiTaskSchema,
  AiUsageEnvelopeSchema,
  CreateVocabularyRequestSchema,
  ErrorCodeSchema,
  UpdateVocabularyRequestSchema,
  VocabularyEntrySchema,
} from "./index.js";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("AI contracts", () => {
  it("validates AiTaskSchema", () => {
    expect(AiTaskSchema.parse("define")).toBe("define");
    expect(AiTaskSchema.parse("explain")).toBe("explain");
    expect(AiTaskSchema.parse("translate")).toBe("translate");
    expect(AiTaskSchema.parse("summarize")).toBe("summarize");
    expect(AiTaskSchema.safeParse("chat").success).toBe(false);
  });

  it("accepts valid AiRequestSchema payloads and enforces strict/ceiling rules", () => {
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "define",
        selectedText: "ephemeral",
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(true);

    // Rejects missing consentVersion
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "define",
        selectedText: "ephemeral",
      }).success,
    ).toBe(false);

    // Rejects client-supplied model, provider, ownerId
    for (const forbidden of [
      { model: "openai/gpt-4o" },
      { provider: "openai" },
      { ownerId: VALID_UUID },
    ]) {
      expect(
        AiRequestSchema.safeParse({
          requestId: VALID_UUID,
          task: "define",
          selectedText: "ephemeral",
          consentVersion: AI_CONSENT_VERSION,
          ...forbidden,
        }).success,
      ).toBe(false);
    }

    // Enforces define selectedText ceiling (120)
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "define",
        selectedText: "a".repeat(121),
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(false);

    // Enforces explain/translate selectedText ceiling (1500)
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "explain",
        selectedText: "a".repeat(1501),
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(false);
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "translate",
        selectedText: "a".repeat(1501),
        targetLanguage: "es",
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(false);

    // Requires targetLanguage for translate
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "translate",
        selectedText: "hello world",
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(false);

    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "translate",
        selectedText: "hello world",
        targetLanguage: "es",
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(true);

    // Allows summarize up to 6000 selected chars and rejects above 6000
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "summarize",
        selectedText: "a".repeat(6000),
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(true);
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "summarize",
        selectedText: "a".repeat(6001),
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(false);

    // Enforces combined input ceiling (6800)
    expect(
      AiRequestSchema.safeParse({
        requestId: VALID_UUID,
        task: "summarize",
        selectedText: "a".repeat(6000),
        contextBefore: "b".repeat(400),
        contextAfter: "c".repeat(400),
        consentVersion: AI_CONSENT_VERSION,
      }).success,
    ).toBe(true);
  });

  it("validates response, usage, and capabilities envelopes", () => {
    const meta = {
      requestId: VALID_UUID,
      timestamp: "2026-12-28T00:00:00.000Z",
    };

    expect(
      AiResponseEnvelopeSchema.safeParse({
        data: {
          requestId: VALID_UUID,
          task: "define",
          outputText: "Lasting for a very short time.",
          cacheScope: "shared_public",
          cacheTier: "server_shared",
          cacheHit: true,
          modelId: "gemma-4-31b-it",
          providerSlug: "google-ai-studio",
          retentionClass: "safety_only_disclosed",
          latencyMs: 12,
          remainingDailyForTask: 19,
        },
        meta,
      }).success,
    ).toBe(true);

    expect(
      AiUsageEnvelopeSchema.safeParse({
        data: {
          available: true,
          policyVersion: "2026-12-28.v2",
          dateUtc: "2026-12-28",
          tasks: {
            define: { used: 0, limit: 20, remaining: 20, cacheHits: 0 },
            explain: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
            translate: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
            summarize: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
          },
          tokens: { used: 0, limit: 12000, remaining: 12000 },
        },
        meta,
      }).success,
    ).toBe(true);

    expect(
      AiCapabilitiesEnvelopeSchema.safeParse({
        data: {
          available: true,
          consentVersion: AI_CONSENT_VERSION,
          policyVersion: "2026-12-28.v2",
          tasks: { define: true, explain: true, translate: true, summarize: true },
          limits: {
            defineMaxChars: 120,
            explainMaxChars: 1500,
            translateMaxChars: 1500,
            summarizeMaxChars: 6000,
            longPassageThresholdChars: 1200,
            maxContextBeforeChars: 400,
            maxContextAfterChars: 400,
            maxCombinedInputChars: 6800,
          },
          retentionDisclosure:
            "Free-tier providers may retain or use submitted excerpts to improve services.",
          disclosureWarnings: [
            "Google AI Studio unpaid tier may retain and use submitted text snippets to improve Google services.",
          ],
        },
        meta,
      }).success,
    ).toBe(true);
  });

  it("includes additive AI error codes", () => {
    for (const code of [
      "AI_UNAVAILABLE",
      "AI_QUOTA_EXCEEDED",
      "AI_CONSENT_REQUIRED",
      "AI_PROVIDER_REJECTED",
      "PAYLOAD_TOO_LARGE",
    ]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it("supports optional/nullable aiDefinition in vocabulary contracts", () => {
    expect(
      CreateVocabularyRequestSchema.safeParse({
        term: "ephemeral",
        aiDefinition: "Lasting for a very short time.",
      }).success,
    ).toBe(true);

    expect(
      CreateVocabularyRequestSchema.safeParse({
        term: "ephemeral",
        aiDefinition: "a".repeat(2001),
      }).success,
    ).toBe(false);

    expect(
      UpdateVocabularyRequestSchema.safeParse({
        aiDefinition: null,
      }).success,
    ).toBe(true);

    expect(
      VocabularyEntrySchema.safeParse({
        publicId: VALID_UUID,
        term: "ephemeral",
        normalizedTerm: "ephemeral",
        aiDefinition: "Lasting for a very short time.",
        reviewStatus: "new",
        createdAt: "2026-12-28T00:00:00.000Z",
        updatedAt: "2026-12-28T00:00:00.000Z",
        revision: 1,
        schemaVersion: 1,
      }).success,
    ).toBe(true);
  });
});
