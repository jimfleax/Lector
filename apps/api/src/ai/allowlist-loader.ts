import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AiAllowlistProvider } from "@lector/application";
import {
  ALLOWED_AI_BASE_URL_HOSTS,
  type AiAllowlist,
  type AiAllowlistEntry,
  type AiTask,
  getEligibleAiEntriesForTask,
  validateAiAllowlist,
} from "@lector/domain";
import { bundledAiAllowlistJson } from "../config-data.js";

const ALLOWED_HOST_SET: ReadonlySet<string> = new Set(ALLOWED_AI_BASE_URL_HOSTS);
const SAFE_CLOUDFLARE_ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const CLOUDFLARE_ACCOUNT_PLACEHOLDER = "{CLOUDFLARE_ACCOUNT_ID}";

export interface ResolvedProviderConfig {
  readonly endpointUrl: string;
  readonly apiKey: string;
}

/**
 * Resolves the default `config/ai-allowlist.json` path relative to this module.
 * Works identically under `tsx` (`apps/api/src/ai/`) and compiled output (`apps/api/dist/ai/`).
 */
export function defaultAllowlistPath(): string {
  return fileURLToPath(new URL("../../../../config/ai-allowlist.json", import.meta.url));
}

/**
 * Reads and strictly validates the AI allowlist JSON file against `now`.
 * Throws a descriptive error if the file is missing, unreadable, malformed JSON,
 * or fails `validateAiAllowlist` (fail-closed).
 */
export function loadAiAllowlistFromFile(
  filePath: string = defaultAllowlistPath(),
  now: Date = new Date(),
): AiAllowlist {
  let rawText: string;
  try {
    rawText = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(`Failed to read AI allowlist file at ${filePath}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`Invalid JSON in AI allowlist file at ${filePath}`);
  }

  const validation = validateAiAllowlist(parsed, now);
  if (!validation.ok) {
    throw new Error(`Invalid AI allowlist: ${validation.reason}`);
  }
  return validation.value;
}

/**
 * Validates and returns the statically bundled default AI allowlist against `now`.
 * Works reliably in serverless runtimes without filesystem path assumptions.
 */
export function loadDefaultAiAllowlist(now: Date = new Date()): AiAllowlist {
  const validation = validateAiAllowlist(bundledAiAllowlistJson, now);
  if (!validation.ok) {
    throw new Error(`Invalid AI allowlist: ${validation.reason}`);
  }
  return validation.value;
}

/**
 * Returns an empty, fail-closed AI allowlist with no eligible entries.
 */
export function createDisabledAiAllowlist(policyVersion = "disabled"): AiAllowlist {
  return {
    schemaVersion: 1,
    policyVersion,
    entries: [],
  };
}

/**
 * Wraps an already-validated `AiAllowlist` as an `AiAllowlistProvider`.
 */
export function createStaticAiAllowlistProvider(allowlist: AiAllowlist): AiAllowlistProvider {
  return {
    policyVersion: allowlist.policyVersion,
    getEligibleEntries(task: AiTask, now: Date): readonly AiAllowlistEntry[] {
      return getEligibleAiEntriesForTask(allowlist, task, now);
    },
  };
}

/**
 * Resolves the API key and full `/chat/completions` HTTPS endpoint URL for an allowlist entry.
 * Returns `null` when required credentials/account IDs are unset, fail strict format validation,
 * or the resulting URL violates HTTPS + exact host allowlist rules.
 */
export function resolveProviderConfig(
  entry: AiAllowlistEntry,
  env: Readonly<Record<string, string | undefined>>,
): ResolvedProviderConfig | null {
  const apiKey = env[entry.apiKeyEnv]?.trim();
  if (!apiKey) return null;

  let resolvedBaseUrl = entry.baseUrl;
  if (resolvedBaseUrl.includes(CLOUDFLARE_ACCOUNT_PLACEHOLDER)) {
    const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
    if (!accountId || !SAFE_CLOUDFLARE_ACCOUNT_ID_RE.test(accountId)) {
      return null;
    }
    resolvedBaseUrl = resolvedBaseUrl.replaceAll(CLOUDFLARE_ACCOUNT_PLACEHOLDER, accountId);
  }

  // Reject any remaining unresolved placeholder tokens.
  if (resolvedBaseUrl.includes("{") || resolvedBaseUrl.includes("}")) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(resolvedBaseUrl);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:") return null;
  if (parsedUrl.username !== "" || parsedUrl.password !== "" || parsedUrl.port !== "") {
    return null;
  }
  if (parsedUrl.search !== "" || parsedUrl.hash !== "") return null;
  if (!ALLOWED_HOST_SET.has(parsedUrl.hostname)) return null;

  const trimmedPath = parsedUrl.pathname.replace(/\/+$/, "");
  parsedUrl.pathname = `${trimmedPath}/chat/completions`;

  return {
    endpointUrl: parsedUrl.toString(),
    apiKey,
  };
}

/**
 * Resolves the full `/chat/completions` HTTPS endpoint URL for an allowlist entry,
 * or `null` if required credentials/variables are unset or fail safety validation.
 */
export function resolveProviderEndpointUrl(
  entry: AiAllowlistEntry,
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  return resolveProviderConfig(entry, env)?.endpointUrl ?? null;
}
