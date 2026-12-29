/**
 * @lector/domain — Fail-closed validator and waterfall ordering for verified free AI allowlist (R-13).
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import { AI_LIMITS, type AiTask, isAiTask } from "./ai.js";
import type { ValidationResult } from "./library.js";

export const AI_ALLOWLIST_SCHEMA_VERSION = 1 as const;

export const AI_RETENTION_CLASSES = ["safety_only_disclosed", "no_retention_documented"] as const;
export type AiRetentionClass = (typeof AI_RETENTION_CLASSES)[number];

export const AI_TRAINING_POLICIES = ["no", "disclosed_free_tier"] as const;
export type AiTrainingPolicy = (typeof AI_TRAINING_POLICIES)[number];

export const AI_ROUTING_HINTS = ["default", "long_passage"] as const;
export type AiRoutingHint = (typeof AI_ROUTING_HINTS)[number];

export const ALLOWED_AI_BASE_URL_HOSTS = [
  "generativelanguage.googleapis.com",
  "api.mistral.ai",
  "api.cloudflare.com",
] as const;

const ALLOWED_AI_BASE_URL_HOST_SET: ReadonlySet<string> = new Set(ALLOWED_AI_BASE_URL_HOSTS);

export interface AiAllowlistEntry {
  readonly verified: true;
  readonly modelId: string;
  readonly providerSlug: string;
  readonly priority: number;
  readonly baseUrl: string;
  readonly apiKeyEnv: string;
  readonly rpmLimit: number;
  readonly rpdLimit: number;
  readonly routingHint: AiRoutingHint;
  readonly priceInputUsd: 0;
  readonly priceOutputUsd: 0;
  readonly trainingPolicy: AiTrainingPolicy;
  readonly disclosureWarning?: string | undefined;
  readonly retentionClass: AiRetentionClass;
  readonly supportedTasks: readonly AiTask[];
  readonly maxInputChars: number;
  readonly maxOutputTokens: number;
  readonly verifiedAt: string;
  readonly expiresAt: string;
  readonly sourceUrl: string;
}

export interface AiAllowlist {
  readonly schemaVersion: 1;
  readonly policyVersion: string;
  readonly entries: readonly AiAllowlistEntry[];
}

const ALLOWED_TOP_LEVEL_KEYS = new Set(["schemaVersion", "policyVersion", "entries"]);

const ALLOWED_ENTRY_KEYS = new Set([
  "verified",
  "modelId",
  "providerSlug",
  "priority",
  "baseUrl",
  "apiKeyEnv",
  "rpmLimit",
  "rpdLimit",
  "routingHint",
  "priceInputUsd",
  "priceOutputUsd",
  "trainingPolicy",
  "disclosureWarning",
  "retentionClass",
  "supportedTasks",
  "maxInputChars",
  "maxOutputTokens",
  "verifiedAt",
  "expiresAt",
  "sourceUrl",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isRetentionClass(value: unknown): value is AiRetentionClass {
  return value === "safety_only_disclosed" || value === "no_retention_documented";
}

function isTrainingPolicy(value: unknown): value is AiTrainingPolicy {
  return value === "no" || value === "disclosed_free_tier";
}

function isRoutingHint(value: unknown): value is AiRoutingHint {
  return value === "default" || value === "long_passage";
}

function isValidHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  const withoutScheme = value.slice("https://".length);
  if (withoutScheme.length === 0 || /\s/.test(withoutScheme)) return false;
  const authorityEnd = withoutScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? withoutScheme : withoutScheme.slice(0, authorityEnd);
  return authority.length > 0 && !authority.startsWith(".") && !authority.endsWith(".");
}

function isValidAllowedBaseUrl(value: unknown): value is string {
  if (!isValidHttpsUrl(value)) return false;
  const withoutScheme = value.slice("https://".length);
  const authorityEnd = withoutScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? withoutScheme : withoutScheme.slice(0, authorityEnd);
  // Reject userinfo (@) or explicit ports (:)
  if (authority.includes("@") || authority.includes(":")) return false;
  if (!ALLOWED_AI_BASE_URL_HOST_SET.has(authority)) return false;

  const rest = authorityEnd === -1 ? "" : withoutScheme.slice(authorityEnd);
  // Only allow the {CLOUDFLARE_ACCOUNT_ID} placeholder in Cloudflare Workers AI URLs
  let cursor = 0;
  while (cursor < rest.length) {
    const open = rest.indexOf("{", cursor);
    if (open === -1) break;
    const close = rest.indexOf("}", open + 1);
    if (close === -1) break;
    if (authority !== "api.cloudflare.com") return false;
    const placeholder = rest.slice(open, close + 1);
    if (placeholder !== "{CLOUDFLARE_ACCOUNT_ID}") return false;
    cursor = close + 1;
  }
  return true;
}

function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function validateEntry(
  raw: unknown,
  index: number,
  nowMs: number,
): ValidationResult<AiAllowlistEntry> {
  if (!isPlainRecord(raw)) {
    return { ok: false, reason: `entries[${index}] must be an object` };
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_ENTRY_KEYS.has(key)) {
      return { ok: false, reason: `entries[${index}] contains unknown field: ${key}` };
    }
  }

  if (raw.verified !== true) {
    return { ok: false, reason: `entries[${index}].verified must be true` };
  }
  if (!isNonEmptyString(raw.modelId)) {
    return { ok: false, reason: `entries[${index}].modelId must be a non-empty string` };
  }
  if (!isNonEmptyString(raw.providerSlug)) {
    return { ok: false, reason: `entries[${index}].providerSlug must be a non-empty string` };
  }
  if (!isPositiveSafeInt(raw.priority)) {
    return { ok: false, reason: `entries[${index}].priority must be a positive safe integer` };
  }
  if (!isValidAllowedBaseUrl(raw.baseUrl)) {
    return {
      ok: false,
      reason: `entries[${index}].baseUrl must be an HTTPS URL on an approved provider host`,
    };
  }
  if (!isNonEmptyString(raw.apiKeyEnv)) {
    return { ok: false, reason: `entries[${index}].apiKeyEnv must be a non-empty string` };
  }
  if (!isPositiveSafeInt(raw.rpmLimit)) {
    return { ok: false, reason: `entries[${index}].rpmLimit must be a positive safe integer` };
  }
  if (!isPositiveSafeInt(raw.rpdLimit)) {
    return { ok: false, reason: `entries[${index}].rpdLimit must be a positive safe integer` };
  }
  if (!isRoutingHint(raw.routingHint)) {
    return { ok: false, reason: `entries[${index}].routingHint is invalid` };
  }
  if (raw.priceInputUsd !== 0) {
    return { ok: false, reason: `entries[${index}].priceInputUsd must be 0` };
  }
  if (raw.priceOutputUsd !== 0) {
    return { ok: false, reason: `entries[${index}].priceOutputUsd must be 0` };
  }
  if (!isTrainingPolicy(raw.trainingPolicy)) {
    return {
      ok: false,
      reason: `entries[${index}].trainingPolicy must be "no" or "disclosed_free_tier"`,
    };
  }
  if (raw.trainingPolicy === "disclosed_free_tier" && !isNonEmptyString(raw.disclosureWarning)) {
    return {
      ok: false,
      reason: `entries[${index}].disclosureWarning is required when trainingPolicy is "disclosed_free_tier"`,
    };
  }
  if (raw.disclosureWarning !== undefined && !isNonEmptyString(raw.disclosureWarning)) {
    return {
      ok: false,
      reason: `entries[${index}].disclosureWarning must be a non-empty string when provided`,
    };
  }
  if (!isRetentionClass(raw.retentionClass)) {
    return { ok: false, reason: `entries[${index}].retentionClass is invalid` };
  }

  if (!Array.isArray(raw.supportedTasks) || raw.supportedTasks.length === 0) {
    return { ok: false, reason: `entries[${index}].supportedTasks must be a non-empty array` };
  }
  const tasks: AiTask[] = [];
  for (const task of raw.supportedTasks) {
    if (typeof task !== "string" || !isAiTask(task)) {
      return { ok: false, reason: `entries[${index}].supportedTasks contains invalid task` };
    }
    if (!tasks.includes(task)) tasks.push(task);
  }

  if (!isPositiveSafeInt(raw.maxInputChars)) {
    return {
      ok: false,
      reason: `entries[${index}].maxInputChars must be a positive safe integer`,
    };
  }
  if (!isPositiveSafeInt(raw.maxOutputTokens)) {
    return {
      ok: false,
      reason: `entries[${index}].maxOutputTokens must be a positive safe integer`,
    };
  }

  const verifiedAtMs = parseIsoTimestamp(raw.verifiedAt);
  if (verifiedAtMs === null || verifiedAtMs > nowMs) {
    return {
      ok: false,
      reason: `entries[${index}].verifiedAt must be a valid non-future ISO date`,
    };
  }
  const expiresAtMs = parseIsoTimestamp(raw.expiresAt);
  if (expiresAtMs === null || expiresAtMs <= nowMs) {
    return { ok: false, reason: `entries[${index}].expiresAt must be a valid future ISO date` };
  }
  if (expiresAtMs <= verifiedAtMs) {
    return { ok: false, reason: `entries[${index}].expiresAt must be after verifiedAt` };
  }

  if (!isValidHttpsUrl(raw.sourceUrl)) {
    return { ok: false, reason: `entries[${index}].sourceUrl must be an HTTPS URL` };
  }

  return {
    ok: true,
    value: {
      verified: true,
      modelId: raw.modelId.trim(),
      providerSlug: raw.providerSlug.trim(),
      priority: raw.priority,
      baseUrl: raw.baseUrl,
      apiKeyEnv: raw.apiKeyEnv.trim(),
      rpmLimit: raw.rpmLimit,
      rpdLimit: raw.rpdLimit,
      routingHint: raw.routingHint,
      priceInputUsd: 0,
      priceOutputUsd: 0,
      trainingPolicy: raw.trainingPolicy,
      ...(isNonEmptyString(raw.disclosureWarning)
        ? { disclosureWarning: raw.disclosureWarning.trim() }
        : {}),
      retentionClass: raw.retentionClass,
      supportedTasks: tasks,
      maxInputChars: raw.maxInputChars,
      maxOutputTokens: raw.maxOutputTokens,
      verifiedAt: raw.verifiedAt as string,
      expiresAt: raw.expiresAt as string,
      sourceUrl: raw.sourceUrl,
    },
  };
}

/**
 * Strictly validates an AI allowlist document against `now`.
 * Accepts empty `entries: []` (fail-closed default).
 * Rejects unknown fields, unverified/paid/trainingPolicy==="yes"/expired entries,
 * missing disclosureWarning for disclosed_free_tier, and non-HTTPS or disallowed URLs.
 */
export function validateAiAllowlist(raw: unknown, now: Date): ValidationResult<AiAllowlist> {
  const nowMs = now.getTime();
  if (!(now instanceof Date) || !Number.isFinite(nowMs)) {
    return { ok: false, reason: "now must be a valid Date" };
  }
  if (!isPlainRecord(raw)) {
    return { ok: false, reason: "Allowlist must be an object" };
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return { ok: false, reason: `Allowlist contains unknown field: ${key}` };
    }
  }
  if (raw.schemaVersion !== AI_ALLOWLIST_SCHEMA_VERSION) {
    return { ok: false, reason: `schemaVersion must be ${AI_ALLOWLIST_SCHEMA_VERSION}` };
  }
  if (!isNonEmptyString(raw.policyVersion)) {
    return { ok: false, reason: "policyVersion must be a non-empty string" };
  }
  if (!Array.isArray(raw.entries)) {
    return { ok: false, reason: "entries must be an array" };
  }

  const entries: AiAllowlistEntry[] = [];
  for (let i = 0; i < raw.entries.length; i += 1) {
    const entryResult = validateEntry(raw.entries[i], i, nowMs);
    if (!entryResult.ok) return entryResult;
    entries.push(entryResult.value);
  }

  return {
    ok: true,
    value: {
      schemaVersion: AI_ALLOWLIST_SCHEMA_VERSION,
      policyVersion: raw.policyVersion.trim(),
      entries,
    },
  };
}

/**
 * Returns non-expired allowlist entries supporting `task` as of `now`.
 */
export function getEligibleAiEntriesForTask(
  allowlist: AiAllowlist,
  task: AiTask,
  now: Date,
): readonly AiAllowlistEntry[] {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  return allowlist.entries.filter((entry) => {
    const expiresAtMs = Date.parse(entry.expiresAt);
    const trainingValid =
      entry.trainingPolicy === "no" ||
      (entry.trainingPolicy === "disclosed_free_tier" && isNonEmptyString(entry.disclosureWarning));
    return (
      entry.verified === true &&
      entry.priceInputUsd === 0 &&
      entry.priceOutputUsd === 0 &&
      trainingValid &&
      Number.isFinite(expiresAtMs) &&
      expiresAtMs > nowMs &&
      entry.supportedTasks.includes(task)
    );
  });
}

/**
 * Returns eligible allowlist entries ordered for the multi-provider waterfall.
 *
 * For `summarize` or `explain` when `inputChars >= AI_LIMITS.longPassageThresholdChars`,
 * entries with `routingHint === "long_passage"` are promoted to the front (sorted by `priority`),
 * followed by all remaining eligible entries sorted by `priority`.
 * Otherwise, eligible entries are sorted by `priority` ascending.
 */
export function orderEligibleAiEntriesForTask(
  allowlist: AiAllowlist,
  task: AiTask,
  inputChars: number,
  now: Date,
): readonly AiAllowlistEntry[] {
  const eligible = [...getEligibleAiEntriesForTask(allowlist, task, now)];
  const preferLongPassage =
    (task === "summarize" || task === "explain") &&
    inputChars >= AI_LIMITS.longPassageThresholdChars;

  eligible.sort((a, b) => {
    if (preferLongPassage) {
      const aLong = a.routingHint === "long_passage" ? 0 : 1;
      const bLong = b.routingHint === "long_passage" ? 0 : 1;
      if (aLong !== bLong) return aLong - bLong;
    }
    return a.priority - b.priority;
  });

  return eligible;
}
