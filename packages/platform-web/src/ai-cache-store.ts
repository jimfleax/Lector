/**
 * @lector/platform-web — Browser-safe Step 0 local AI cache helper.
 *
 * Pure deterministic key normalization (zero `node:crypto` dependency) backed
 * by the per-account IndexedDB `ai_cache` object store.
 */

import type { AiCacheRecord, IdbStore } from "./idb-store.js";

export const DEFAULT_CONTEXTUAL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DEFAULT_DEFINE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface LocalAiCacheKeyInput {
  readonly task: string;
  readonly selectedText: string;
  readonly contextText?: string | undefined;
  readonly sourceLanguage?: string | undefined;
  readonly targetLanguage?: string | undefined;
  readonly promptVersion: string;
  readonly policyVersion: string;
}

export interface LocalAiCacheValue {
  readonly responseText: string;
  readonly modelId: string;
  readonly providerSlug: string;
  readonly cacheScope?: string | undefined;
}

export interface CreateLocalAiCacheOptions {
  readonly defaultContextualTtlMs?: number | undefined;
  readonly defaultDefineTtlMs?: number | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface LocalAiCache {
  get(input: LocalAiCacheKeyInput, now?: Date | string): Promise<AiCacheRecord | null>;
  set(
    input: LocalAiCacheKeyInput,
    value: LocalAiCacheValue,
    ttlMs?: number,
    now?: Date | string,
  ): Promise<AiCacheRecord>;
  clear(): Promise<void>;
  pruneExpired(now?: Date | string): Promise<number>;
}

function normalizeText(value?: string): string {
  if (!value) {
    return "";
  }
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function toIso(value: Date | string | undefined, clock: () => Date): string {
  if (typeof value === "string") {
    return value;
  }
  return (value ?? clock()).toISOString();
}

function toMillis(value: Date | string | undefined, clock: () => Date): number {
  if (typeof value === "string") {
    return new Date(value).getTime();
  }
  return (value ?? clock()).getTime();
}

/**
 * Builds a deterministic, collision-resistant cache key for Step 0 local AI
 * lookup using normalized fields (lowercased, whitespace-collapsed, trimmed).
 */
export function buildLocalAiCacheKey(input: LocalAiCacheKeyInput): string {
  const normalizedTask = normalizeText(input.task);
  const normalizedSelected = normalizeText(input.selectedText);
  const normalizedContext = normalizeText(input.contextText);
  const normalizedSourceLang = normalizeText(input.sourceLanguage);
  const normalizedTargetLang = normalizeText(input.targetLanguage);
  const normalizedPromptVersion = input.promptVersion.trim();
  const normalizedPolicyVersion = input.policyVersion.trim();

  return JSON.stringify([
    normalizedTask,
    normalizedSelected,
    normalizedContext,
    normalizedSourceLang,
    normalizedTargetLang,
    normalizedPromptVersion,
    normalizedPolicyVersion,
  ]);
}

export function createLocalAiCache(
  store: IdbStore,
  options: CreateLocalAiCacheOptions = {},
): LocalAiCache {
  const defaultContextualTtlMs = options.defaultContextualTtlMs ?? DEFAULT_CONTEXTUAL_CACHE_TTL_MS;
  const defaultDefineTtlMs = options.defaultDefineTtlMs ?? DEFAULT_DEFINE_CACHE_TTL_MS;
  const clock = options.now ?? (() => new Date());

  function resolveDefaultTtlMs(input: LocalAiCacheKeyInput): number {
    const isBareDefine =
      normalizeText(input.task) === "define" && normalizeText(input.contextText).length === 0;
    return isBareDefine ? defaultDefineTtlMs : defaultContextualTtlMs;
  }

  return {
    async get(input: LocalAiCacheKeyInput, now?: Date | string): Promise<AiCacheRecord | null> {
      const cacheKey = buildLocalAiCacheKey(input);
      return store.getAiCache(cacheKey, toIso(now, clock));
    },

    async set(
      input: LocalAiCacheKeyInput,
      value: LocalAiCacheValue,
      ttlMs?: number,
      now?: Date | string,
    ): Promise<AiCacheRecord> {
      const nowMs = toMillis(now, clock);
      const effectiveTtlMs = ttlMs ?? resolveDefaultTtlMs(input);
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + effectiveTtlMs).toISOString();

      const record: AiCacheRecord = {
        cacheKey: buildLocalAiCacheKey(input),
        task: normalizeText(input.task),
        responseText: value.responseText,
        modelId: value.modelId,
        providerSlug: value.providerSlug,
        promptVersion: input.promptVersion.trim(),
        policyVersion: input.policyVersion.trim(),
        ...(input.sourceLanguage !== undefined
          ? { sourceLanguage: normalizeText(input.sourceLanguage) }
          : {}),
        ...(input.targetLanguage !== undefined
          ? { targetLanguage: normalizeText(input.targetLanguage) }
          : {}),
        ...(value.cacheScope !== undefined ? { cacheScope: value.cacheScope } : {}),
        createdAt,
        expiresAt,
      };

      await store.putAiCache(record);
      return record;
    },

    async clear(): Promise<void> {
      await store.clearAiCache();
    },

    async pruneExpired(now?: Date | string): Promise<number> {
      return store.pruneExpiredAiCache(toIso(now, clock));
    },
  };
}
