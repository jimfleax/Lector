/**
 * @lector/domain — Fail-closed validator for verified free no-training AI allowlist (R-13).
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import { type AiTask, isAiTask } from "./ai.js";
import type { ValidationResult } from "./library.js";

export const AI_ALLOWLIST_SCHEMA_VERSION = 1 as const;

export const AI_RETENTION_CLASSES = ["safety_only_disclosed", "no_retention_documented"] as const;
export type AiRetentionClass = (typeof AI_RETENTION_CLASSES)[number];

export interface AiAllowlistEntry {
  readonly verified: true;
  readonly modelId: string;
  readonly providerSlug: string;
  readonly priceInputUsd: 0;
  readonly priceOutputUsd: 0;
  readonly trainingPolicy: "no";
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
  "priceInputUsd",
  "priceOutputUsd",
  "trainingPolicy",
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

function isValidHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  const withoutScheme = value.slice("https://".length);
  if (withoutScheme.length === 0 || /\s/.test(withoutScheme)) return false;
  const authorityEnd = withoutScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? withoutScheme : withoutScheme.slice(0, authorityEnd);
  return authority.length > 0 && !authority.startsWith(".") && !authority.endsWith(".");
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
  if (raw.priceInputUsd !== 0) {
    return { ok: false, reason: `entries[${index}].priceInputUsd must be 0` };
  }
  if (raw.priceOutputUsd !== 0) {
    return { ok: false, reason: `entries[${index}].priceOutputUsd must be 0` };
  }
  if (raw.trainingPolicy !== "no") {
    return { ok: false, reason: `entries[${index}].trainingPolicy must be "no"` };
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
      priceInputUsd: 0,
      priceOutputUsd: 0,
      trainingPolicy: "no",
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
 * Rejects unknown fields, unverified/paid/training-allowed/expired entries, and non-HTTPS source URLs.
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
    return (
      entry.verified === true &&
      entry.priceInputUsd === 0 &&
      entry.priceOutputUsd === 0 &&
      entry.trainingPolicy === "no" &&
      Number.isFinite(expiresAtMs) &&
      expiresAtMs > nowMs &&
      entry.supportedTasks.includes(task)
    );
  });
}
