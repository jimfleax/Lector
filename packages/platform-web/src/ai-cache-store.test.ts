import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONTEXTUAL_CACHE_TTL_MS,
  DEFAULT_DEFINE_CACHE_TTL_MS,
  buildLocalAiCacheKey,
  createLocalAiCache,
} from "./ai-cache-store.js";
import { openIdbStore } from "./idb-store.js";

function createTestFactory(): IDBFactory {
  return new IDBFactory();
}

describe("buildLocalAiCacheKey", () => {
  it("normalizes casing, leading/trailing spaces, and internal whitespace", () => {
    const a = buildLocalAiCacheKey({
      task: "define",
      selectedText: "  Word  ",
      contextText: "  In   a\t\nsentence.  ",
      sourceLanguage: " EN ",
      targetLanguage: " ES ",
      promptVersion: "v1",
      policyVersion: "p1",
    });
    const b = buildLocalAiCacheKey({
      task: "DEFINE",
      selectedText: "word",
      contextText: "in a sentence.",
      sourceLanguage: "en",
      targetLanguage: "es",
      promptVersion: "v1",
      policyVersion: "p1",
    });

    expect(a).toBe(b);
  });

  it("produces distinct keys when task, context, language, promptVersion, or policyVersion differ", () => {
    const base = {
      task: "define",
      selectedText: "bank",
      contextText: "river bank",
      sourceLanguage: "en",
      targetLanguage: "en",
      promptVersion: "v1",
      policyVersion: "p1",
    };
    const baseKey = buildLocalAiCacheKey(base);

    expect(buildLocalAiCacheKey({ ...base, task: "explain" })).not.toBe(baseKey);
    expect(buildLocalAiCacheKey({ ...base, contextText: "investment bank" })).not.toBe(baseKey);
    expect(buildLocalAiCacheKey({ ...base, contextText: "" })).not.toBe(baseKey);
    expect(buildLocalAiCacheKey({ ...base, sourceLanguage: "fr" })).not.toBe(baseKey);
    expect(buildLocalAiCacheKey({ ...base, targetLanguage: "de" })).not.toBe(baseKey);
    expect(buildLocalAiCacheKey({ ...base, promptVersion: "v2" })).not.toBe(baseKey);
    expect(buildLocalAiCacheKey({ ...base, policyVersion: "p2" })).not.toBe(baseKey);
  });

  it("avoids delimiter collisions between adjacent fields", () => {
    const a = buildLocalAiCacheKey({
      task: "explain",
      selectedText: "foo|bar",
      contextText: "baz",
      promptVersion: "v1",
      policyVersion: "p1",
    });
    const b = buildLocalAiCacheKey({
      task: "explain",
      selectedText: "foo",
      contextText: "bar|baz",
      promptVersion: "v1",
      policyVersion: "p1",
    });

    expect(a).not.toBe(b);
  });
});

describe("createLocalAiCache", () => {
  it("supports hit, miss, normalized lookup, default TTLs, expiration, prune, and clear", async () => {
    const factory = createTestFactory();
    const store = await openIdbStore({ accountId: "acct-ai", indexedDB: factory });
    const cache = createLocalAiCache(store);

    const t0 = new Date("2026-06-01T00:00:00.000Z");

    const bareDefineInput = {
      task: "define",
      selectedText: "  Ephemeral  ",
      sourceLanguage: "en",
      targetLanguage: "en",
      promptVersion: "v1",
      policyVersion: "p1",
    };

    // Miss before set
    expect(await cache.get(bareDefineInput, t0)).toBeNull();

    // Bare define defaults to 30 days
    const storedDefine = await cache.set(
      bareDefineInput,
      {
        responseText: "Lasting for a very short time.",
        modelId: "gemini-2.5-flash",
        providerSlug: "gemini",
      },
      undefined,
      t0,
    );
    expect(storedDefine.expiresAt).toBe(
      new Date(t0.getTime() + DEFAULT_DEFINE_CACHE_TTL_MS).toISOString(),
    );

    // Hit with normalized variant
    const hit = await cache.get(
      { ...bareDefineInput, selectedText: "ephemeral" },
      new Date(t0.getTime() + 1000),
    );
    expect(hit?.responseText).toBe("Lasting for a very short time.");

    // Contextual / explain / translate / summarize default to 7 days
    const explainInput = {
      task: "explain",
      selectedText: "ephemeral",
      contextText: "An ephemeral stream ran through the canyon.",
      sourceLanguage: "en",
      targetLanguage: "en",
      promptVersion: "v1",
      policyVersion: "p1",
    };
    const storedExplain = await cache.set(
      explainInput,
      {
        responseText: "A stream that only flows briefly after rain.",
        modelId: "gemini-2.5-flash",
        providerSlug: "gemini",
      },
      undefined,
      t0,
    );
    expect(storedExplain.expiresAt).toBe(
      new Date(t0.getTime() + DEFAULT_CONTEXTUAL_CACHE_TTL_MS).toISOString(),
    );

    // Contextual define also defaults to 7 days
    const ctxDefine = await cache.set(
      {
        ...bareDefineInput,
        contextText: "some surrounding context",
      },
      {
        responseText: "Contextual definition.",
        modelId: "gemini-2.5-flash",
        providerSlug: "gemini",
      },
      undefined,
      t0,
    );
    expect(ctxDefine.expiresAt).toBe(
      new Date(t0.getTime() + DEFAULT_CONTEXTUAL_CACHE_TTL_MS).toISOString(),
    );

    // Expiration check (at exact boundary expiresAt <= now)
    const at7Days = new Date(t0.getTime() + DEFAULT_CONTEXTUAL_CACHE_TTL_MS);
    expect(await cache.get(explainInput, at7Days)).toBeNull();
    expect(await cache.get(bareDefineInput, at7Days)).not.toBeNull();

    // Prune deletes the 2 expired 7-day entries, keeps the 30-day bare define
    expect(await cache.pruneExpired(at7Days)).toBe(2);
    expect(await cache.get(bareDefineInput, at7Days)).not.toBeNull();

    // Clear removes everything
    await cache.clear();
    expect(await cache.get(bareDefineInput, t0)).toBeNull();

    store.close();
  });

  it("isolates cached AI results strictly per account", async () => {
    const factory = createTestFactory();
    const storeA = await openIdbStore({ accountId: "acct-A", indexedDB: factory });
    const storeB = await openIdbStore({ accountId: "acct-B", indexedDB: factory });
    const cacheA = createLocalAiCache(storeA);
    const cacheB = createLocalAiCache(storeB);

    const input = {
      task: "translate",
      selectedText: "bonjour",
      sourceLanguage: "fr",
      targetLanguage: "en",
      promptVersion: "v1",
      policyVersion: "p1",
    };

    const t0 = new Date("2026-06-01T00:00:00.000Z");
    await cacheA.set(
      input,
      { responseText: "hello", modelId: "m1", providerSlug: "p1" },
      60_000,
      t0,
    );

    expect((await cacheA.get(input, t0))?.responseText).toBe("hello");
    expect(await cacheB.get(input, t0)).toBeNull();

    storeA.close();
    storeB.close();
  });
});
