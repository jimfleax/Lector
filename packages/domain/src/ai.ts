/**
 * @lector/domain — AI contextual reading tool models, limits, and cache classification.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

export const AI_TASKS = ["define", "explain", "translate", "summarize"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const AI_CACHE_SCOPES = ["shared_public", "user_private"] as const;
export type AiCacheScope = (typeof AI_CACHE_SCOPES)[number];

export const AI_CONSENT_VERSION = "2026-12-v1" as const;
export const AI_PROMPT_VERSION = "2026-12-v1" as const;

export const AI_LIMITS = {
  defineMaxSelectedChars: 120,
  explainMaxSelectedChars: 1500,
  translateMaxSelectedChars: 1500,
  summarizeMaxSelectedChars: 6000,
  longPassageThresholdChars: 1200,
  maxContextBeforeChars: 400,
  maxContextAfterChars: 400,
  maxCombinedInputChars: 6800,
  maxLanguageLength: 16,
} as const;

export const AI_CACHE_TTL_MS = {
  sharedPublic: 30 * 24 * 60 * 60 * 1000,
  userPrivate: 7 * 24 * 60 * 60 * 1000,
} as const;

export function isAiTask(value: string): value is AiTask {
  return (
    value === "define" || value === "explain" || value === "translate" || value === "summarize"
  );
}

function hasNonEmptyContext(value: string | undefined): boolean {
  return value !== undefined && value.trim().length > 0;
}

/**
 * Classifies AI cache scope to prevent cross-user leakage (R-15).
 *
 * - `shared_public` ONLY for bare `define` with no surrounding context.
 * - `user_private` for ALL `explain`, ALL `translate`, ALL `summarize`, and ANY `define` with context.
 */
export function classifyAiCacheScope(input: {
  readonly task: AiTask;
  readonly contextBefore?: string | undefined;
  readonly contextAfter?: string | undefined;
}): AiCacheScope {
  if (
    input.task === "define" &&
    !hasNonEmptyContext(input.contextBefore) &&
    !hasNonEmptyContext(input.contextAfter)
  ) {
    return "shared_public";
  }
  return "user_private";
}

/**
 * Normalizes AI input text for deterministic cache keys:
 * Unicode NFC, trimmed, collapsed internal whitespace.
 */
export function normalizeAiText(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/g, " ");
}
