import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiAllowlistEntry } from "@lector/domain";
import { afterEach, describe, expect, it } from "vitest";
import {
  createStaticAiAllowlistProvider,
  defaultAllowlistPath,
  loadAiAllowlistFromFile,
  resolveProviderEndpointUrl,
} from "./allowlist-loader.js";

const VALID_NOW = new Date("2026-12-28T12:00:00.000Z");

const CLOUDFLARE_ENTRY: AiAllowlistEntry = {
  verified: true,
  modelId: "@cf/mistralai/mistral-small-3.1-24b-instruct",
  providerSlug: "cloudflare-workers-ai",
  priority: 5,
  baseUrl: "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
  apiKeyEnv: "CLOUDFLARE_AI_API_TOKEN",
  rpmLimit: 30,
  rpdLimit: 500,
  routingHint: "default",
  priceInputUsd: 0,
  priceOutputUsd: 0,
  trainingPolicy: "disclosed_free_tier",
  disclosureWarning: "Free tier disclosure.",
  retentionClass: "safety_only_disclosed",
  supportedTasks: ["define", "explain", "translate", "summarize"],
  maxInputChars: 6800,
  maxOutputTokens: 1024,
  verifiedAt: "2026-12-28T00:00:00.000Z",
  expiresAt: "2027-01-27T00:00:00.000Z",
  sourceUrl: "https://developers.cloudflare.com/workers-ai/",
};

const GEMINI_ENTRY: AiAllowlistEntry = {
  ...CLOUDFLARE_ENTRY,
  modelId: "gemma-4-31b-it",
  providerSlug: "google-ai-studio",
  priority: 1,
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  apiKeyEnv: "GEMINI_API_KEY",
  sourceUrl: "https://ai.google.dev/gemini-api/docs/openai",
};

const tempDirs: string[] = [];

function writeTempJson(filename: string, content: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "lector-allowlist-test-"));
  tempDirs.push(dir);
  const fullPath = join(dir, filename);
  writeFileSync(fullPath, typeof content === "string" ? content : JSON.stringify(content), "utf8");
  return fullPath;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("allowlist-loader", () => {
  it("loads and validates the real config/ai-allowlist.json with all 5 waterfall entries", () => {
    const allowlist = loadAiAllowlistFromFile(defaultAllowlistPath(), VALID_NOW);
    expect(allowlist.schemaVersion).toBe(1);
    expect(allowlist.policyVersion).toBe("2026-12-28.v2");
    expect(allowlist.entries.map((entry) => entry.modelId)).toEqual([
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
      "gemini-3.5-flash-lite",
      "mistral-small-latest",
      "@cf/mistralai/mistral-small-3.1-24b-instruct",
    ]);
  });

  it("throws a clear error when the allowlist file is missing", () => {
    expect(() => loadAiAllowlistFromFile("/nonexistent/path/ai-allowlist.json", VALID_NOW)).toThrow(
      /failed to read/i,
    );
  });

  it("throws on malformed JSON", () => {
    const path = writeTempJson("bad.json", "{not-valid-json");
    expect(() => loadAiAllowlistFromFile(path, VALID_NOW)).toThrow(/invalid json/i);
  });

  it("throws on schema violations such as non-allowlisted host or expired entry", () => {
    const badHostPath = writeTempJson("bad-host.json", {
      schemaVersion: 1,
      policyVersion: "test-v1",
      entries: [{ ...GEMINI_ENTRY, baseUrl: "https://openrouter.ai/api/v1" }],
    });
    expect(() => loadAiAllowlistFromFile(badHostPath, VALID_NOW)).toThrow(/invalid ai allowlist/i);

    const expiredPath = writeTempJson("expired.json", {
      schemaVersion: 1,
      policyVersion: "test-v1",
      entries: [{ ...GEMINI_ENTRY, expiresAt: "2026-12-01T00:00:00.000Z" }],
    });
    expect(() => loadAiAllowlistFromFile(expiredPath, VALID_NOW)).toThrow(/invalid ai allowlist/i);
  });

  it("creates a static AiAllowlistProvider exposing policyVersion and eligible entries", () => {
    const allowlist = loadAiAllowlistFromFile(defaultAllowlistPath(), VALID_NOW);
    const provider = createStaticAiAllowlistProvider(allowlist);
    expect(provider.policyVersion).toBe("2026-12-28.v2");
    expect(provider.getEligibleEntries("define", VALID_NOW)).toHaveLength(5);
    expect(provider.getEligibleEntries("define", new Date("2027-02-01T00:00:00.000Z"))).toEqual([]);
  });

  describe("resolveProviderEndpointUrl", () => {
    it("resolves standard provider endpoints with /chat/completions appended", () => {
      expect(resolveProviderEndpointUrl(GEMINI_ENTRY, { GEMINI_API_KEY: "test-key" })).toBe(
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      );
    });

    it("returns null when the required API key env var is missing or blank", () => {
      expect(resolveProviderEndpointUrl(GEMINI_ENTRY, {})).toBeNull();
      expect(resolveProviderEndpointUrl(GEMINI_ENTRY, { GEMINI_API_KEY: "   " })).toBeNull();
    });

    it("substitutes a valid CLOUDFLARE_ACCOUNT_ID and skips cleanly when unset", () => {
      expect(
        resolveProviderEndpointUrl(CLOUDFLARE_ENTRY, { CLOUDFLARE_AI_API_TOKEN: "cf-token" }),
      ).toBeNull();

      expect(
        resolveProviderEndpointUrl(CLOUDFLARE_ENTRY, {
          CLOUDFLARE_AI_API_TOKEN: "cf-token",
          CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
        }),
      ).toBe(
        "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions",
      );
    });

    it.each([
      "evil/../../other",
      "acct?foo=bar",
      "acct#fragment",
      "user@evil.com",
      "short",
      "acct:12345678",
      "has space 12345",
    ])("rejects unsafe CLOUDFLARE_ACCOUNT_ID value %j to prevent URL injection", (accountId) => {
      expect(
        resolveProviderEndpointUrl(CLOUDFLARE_ENTRY, {
          CLOUDFLARE_AI_API_TOKEN: "cf-token",
          CLOUDFLARE_ACCOUNT_ID: accountId,
        }),
      ).toBeNull();
    });

    it("rejects non-allowlisted or non-HTTPS base URLs even if passed directly", () => {
      const injectedEntry: AiAllowlistEntry = {
        ...GEMINI_ENTRY,
        baseUrl: "https://evil.example.com/v1",
      };
      expect(resolveProviderEndpointUrl(injectedEntry, { GEMINI_API_KEY: "key" })).toBeNull();

      const httpEntry: AiAllowlistEntry = {
        ...GEMINI_ENTRY,
        baseUrl: "http://generativelanguage.googleapis.com/v1beta/openai",
      };
      expect(resolveProviderEndpointUrl(httpEntry, { GEMINI_API_KEY: "key" })).toBeNull();
    });
  });
});
