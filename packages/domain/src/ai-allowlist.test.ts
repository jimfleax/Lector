import { describe, expect, it } from "vitest";
import {
  AI_ALLOWLIST_SCHEMA_VERSION,
  getEligibleAiEntriesForTask,
  validateAiAllowlist,
  type AiAllowlistEntry,
} from "./index.js";

const NOW = new Date("2026-12-28T00:00:00.000Z");

/** Test-only synthetic fixture — NEVER placed in config/ai-allowlist.json. */
function makeValidEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    verified: true,
    modelId: "test-vendor/test-model:free",
    providerSlug: "test-provider",
    priceInputUsd: 0,
    priceOutputUsd: 0,
    trainingPolicy: "no",
    retentionClass: "safety_only_disclosed",
    supportedTasks: ["define", "explain"],
    maxInputChars: 2300,
    maxOutputTokens: 512,
    verifiedAt: "2026-12-27T00:00:00.000Z",
    expiresAt: "2027-01-26T00:00:00.000Z",
    sourceUrl: "https://example.com/provider-policy",
    ...overrides,
  };
}

describe("validateAiAllowlist", () => {
  it("accepts empty fail-closed allowlist", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: AI_ALLOWLIST_SCHEMA_VERSION,
        policyVersion: "2026-12-28.v1",
        entries: [],
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entries).toEqual([]);
      expect(getEligibleAiEntriesForTask(result.value, "define", NOW)).toEqual([]);
    }
  });

  it("accepts valid synthetic verified free no-training entry", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v1",
        entries: [makeValidEntry()],
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entries).toHaveLength(1);
      const entry: AiAllowlistEntry | undefined = result.value.entries[0];
      expect(entry?.modelId).toBe("test-vendor/test-model:free");
      expect(getEligibleAiEntriesForTask(result.value, "define", NOW)).toHaveLength(1);
      expect(getEligibleAiEntriesForTask(result.value, "translate", NOW)).toEqual([]);
    }
  });

  it("rejects verified !== true", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v1",
        entries: [makeValidEntry({ verified: false })],
      },
      NOW,
    );
    expect(result.ok).toBe(false);
  });

  it("rejects non-zero input or output price", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ priceInputUsd: 0.0001 })],
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ priceOutputUsd: 1 })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("rejects trainingPolicy !== 'no'", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ trainingPolicy: "yes" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ trainingPolicy: "unknown" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("rejects expired expiresAt and future verifiedAt", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ expiresAt: "2026-12-28T00:00:00.000Z" })],
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ verifiedAt: "2026-12-29T00:00:00.000Z" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("rejects non-HTTPS sourceUrl", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ sourceUrl: "http://example.com/policy" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("rejects unknown top-level and entry fields", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [],
          extra: true,
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v1",
          entries: [makeValidEntry({ allowFallback: true })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });
});
