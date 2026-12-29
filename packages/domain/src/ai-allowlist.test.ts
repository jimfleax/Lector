import { describe, expect, it } from "vitest";
import {
  AI_ALLOWLIST_SCHEMA_VERSION,
  getEligibleAiEntriesForTask,
  orderEligibleAiEntriesForTask,
  validateAiAllowlist,
  type AiAllowlistEntry,
} from "./index.js";

const NOW = new Date("2026-12-28T00:00:00.000Z");

function makeValidEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    verified: true,
    modelId: "gemma-4-31b-it",
    providerSlug: "google-ai-studio",
    priority: 1,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    rpmLimit: 30,
    rpdLimit: 14400,
    routingHint: "default",
    priceInputUsd: 0,
    priceOutputUsd: 0,
    trainingPolicy: "no",
    retentionClass: "safety_only_disclosed",
    supportedTasks: ["define", "explain"],
    maxInputChars: 6800,
    maxOutputTokens: 1024,
    verifiedAt: "2026-12-27T00:00:00.000Z",
    expiresAt: "2027-01-27T00:00:00.000Z",
    sourceUrl: "https://ai.google.dev/gemini-api/docs/openai",
    ...overrides,
  };
}

describe("validateAiAllowlist", () => {
  it("accepts empty fail-closed allowlist", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: AI_ALLOWLIST_SCHEMA_VERSION,
        policyVersion: "2026-12-28.v2",
        entries: [],
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entries).toEqual([]);
      expect(getEligibleAiEntriesForTask(result.value, "define", NOW)).toEqual([]);
      expect(orderEligibleAiEntriesForTask(result.value, "define", 10, NOW)).toEqual([]);
    }
  });

  it("accepts valid no-training and disclosed_free_tier entries including Cloudflare placeholder URL", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v2",
        entries: [
          makeValidEntry(),
          makeValidEntry({
            modelId: "@cf/mistralai/mistral-small-3.1-24b-instruct",
            providerSlug: "cloudflare-workers-ai",
            priority: 5,
            baseUrl: "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
            apiKeyEnv: "CLOUDFLARE_AI_API_TOKEN",
            trainingPolicy: "disclosed_free_tier",
            disclosureWarning: "Free tier may retain submitted snippets.",
            sourceUrl: "https://developers.cloudflare.com/workers-ai/",
          }),
        ],
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entries).toHaveLength(2);
      const entry: AiAllowlistEntry | undefined = result.value.entries[1];
      expect(entry?.trainingPolicy).toBe("disclosed_free_tier");
      expect(entry?.disclosureWarning).toBe("Free tier may retain submitted snippets.");
      expect(getEligibleAiEntriesForTask(result.value, "define", NOW)).toHaveLength(2);
      expect(getEligibleAiEntriesForTask(result.value, "translate", NOW)).toEqual([]);
    }
  });

  it("rejects verified !== true", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v2",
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
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ priceInputUsd: 0.0001 })],
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ priceOutputUsd: 1 })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("rejects trainingPolicy 'yes' or unknown, and requires disclosureWarning for disclosed_free_tier", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ trainingPolicy: "yes" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ trainingPolicy: "unknown" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ trainingPolicy: "disclosed_free_tier" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [
            makeValidEntry({ trainingPolicy: "disclosed_free_tier", disclosureWarning: "   " }),
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("rejects disallowed baseUrl hosts, non-HTTPS URLs, and unknown placeholders", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ baseUrl: "https://openrouter.ai/api/v1" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ baseUrl: "http://api.mistral.ai/v1" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [
            makeValidEntry({
              baseUrl: "https://api.cloudflare.com/client/v4/accounts/{OTHER}/ai/v1",
            }),
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ sourceUrl: "http://example.com/policy" })],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [
            makeValidEntry({
              baseUrl:
                "https://api.cloudflare.com/client/v4/accounts/{{CLOUDFLARE_ACCOUNT_ID}}/ai/v1",
            }),
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [
            makeValidEntry({
              baseUrl:
                "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/{OTHER}/ai/v1",
            }),
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [
            makeValidEntry({
              baseUrl: "https://api.mistral.ai/v1/{CLOUDFLARE_ACCOUNT_ID}",
            }),
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("handles pathological repeated brace sequences in linear time", () => {
    const repeatedOpen = "{{".repeat(25_000);
    const start = performance.now();
    const unclosed = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v2",
        entries: [
          makeValidEntry({
            baseUrl: `https://api.cloudflare.com/client/v4/accounts/${repeatedOpen}`,
          }),
        ],
      },
      NOW,
    );
    const closed = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v2",
        entries: [
          makeValidEntry({
            baseUrl: `https://api.cloudflare.com/client/v4/accounts/${repeatedOpen}}`,
          }),
        ],
      },
      NOW,
    );
    const elapsedMs = performance.now() - start;

    expect(unclosed.ok).toBe(true);
    expect(closed.ok).toBe(false);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("rejects expired expiresAt and future verifiedAt", () => {
    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ expiresAt: "2026-12-28T00:00:00.000Z" })],
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      validateAiAllowlist(
        {
          schemaVersion: 1,
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ verifiedAt: "2026-12-29T00:00:00.000Z" })],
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
          policyVersion: "2026-12-28.v2",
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
          policyVersion: "2026-12-28.v2",
          entries: [makeValidEntry({ allowFallback: true })],
        },
        NOW,
      ).ok,
    ).toBe(false);
  });
});

describe("orderEligibleAiEntriesForTask", () => {
  it("orders by priority for normal inputs and promotes long_passage for summarize/explain >= 1200 chars", () => {
    const result = validateAiAllowlist(
      {
        schemaVersion: 1,
        policyVersion: "2026-12-28.v2",
        entries: [
          makeValidEntry({
            modelId: "mistral-small-latest",
            providerSlug: "mistral",
            priority: 4,
            baseUrl: "https://api.mistral.ai/v1",
            apiKeyEnv: "MISTRAL_API_KEY",
            supportedTasks: ["define", "explain", "summarize"],
          }),
          makeValidEntry({
            modelId: "gemma-4-31b-it",
            priority: 1,
            supportedTasks: ["define", "explain", "summarize"],
          }),
          makeValidEntry({
            modelId: "gemini-3.5-flash-lite",
            priority: 3,
            routingHint: "long_passage",
            supportedTasks: ["define", "explain", "summarize"],
          }),
          makeValidEntry({
            modelId: "gemma-4-26b-a4b-it",
            priority: 2,
            supportedTasks: ["define", "explain", "summarize"],
          }),
        ],
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const normalDefine = orderEligibleAiEntriesForTask(result.value, "define", 2000, NOW);
    expect(normalDefine.map((e) => e.modelId)).toEqual([
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
      "gemini-3.5-flash-lite",
      "mistral-small-latest",
    ]);

    const shortSummarize = orderEligibleAiEntriesForTask(result.value, "summarize", 1199, NOW);
    expect(shortSummarize.map((e) => e.modelId)).toEqual([
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
      "gemini-3.5-flash-lite",
      "mistral-small-latest",
    ]);

    const longSummarize = orderEligibleAiEntriesForTask(result.value, "summarize", 1200, NOW);
    expect(longSummarize.map((e) => e.modelId)).toEqual([
      "gemini-3.5-flash-lite",
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
      "mistral-small-latest",
    ]);

    const longExplain = orderEligibleAiEntriesForTask(result.value, "explain", 1500, NOW);
    expect(longExplain[0]?.modelId).toBe("gemini-3.5-flash-lite");
  });
});
