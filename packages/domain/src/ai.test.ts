import { describe, expect, it } from "vitest";
import {
  AI_CACHE_SCOPES,
  AI_CACHE_TTL_MS,
  AI_CONSENT_VERSION,
  AI_LIMITS,
  AI_TASKS,
  classifyAiCacheScope,
  isAiTask,
  normalizeAiText,
  type AiCacheScope,
  type AiTask,
} from "./index.js";

describe("AI domain constants and guards", () => {
  it("exposes exact Phase 6 tasks and cache scopes", () => {
    const tasks: readonly AiTask[] = AI_TASKS;
    expect(tasks).toEqual(["define", "explain", "translate", "summarize"]);
    expect(isAiTask("define")).toBe(true);
    expect(isAiTask("explain")).toBe(true);
    expect(isAiTask("translate")).toBe(true);
    expect(isAiTask("summarize")).toBe(true);
    expect(isAiTask("chat")).toBe(false);

    const scopes: readonly AiCacheScope[] = AI_CACHE_SCOPES;
    expect(scopes).toEqual(["shared_public", "user_private"]);
    expect(AI_CONSENT_VERSION).toBe("2026-12-v1");
  });

  it("exposes bounded input limits and cache TTLs", () => {
    expect(AI_LIMITS.defineMaxSelectedChars).toBe(120);
    expect(AI_LIMITS.explainMaxSelectedChars).toBe(1500);
    expect(AI_LIMITS.translateMaxSelectedChars).toBe(1500);
    expect(AI_LIMITS.summarizeMaxSelectedChars).toBe(6000);
    expect(AI_LIMITS.longPassageThresholdChars).toBe(1200);
    expect(AI_LIMITS.maxContextBeforeChars).toBe(400);
    expect(AI_LIMITS.maxContextAfterChars).toBe(400);
    expect(AI_LIMITS.maxCombinedInputChars).toBe(6800);
    expect(AI_CACHE_TTL_MS.sharedPublic).toBe(30 * 24 * 60 * 60 * 1000);
    expect(AI_CACHE_TTL_MS.userPrivate).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe("classifyAiCacheScope", () => {
  it("returns shared_public ONLY for bare define with no context", () => {
    expect(classifyAiCacheScope({ task: "define" })).toBe("shared_public");
    expect(classifyAiCacheScope({ task: "define", contextBefore: "", contextAfter: "" })).toBe(
      "shared_public",
    );
    expect(
      classifyAiCacheScope({ task: "define", contextBefore: "   ", contextAfter: "\t\n" }),
    ).toBe("shared_public");
  });

  it("returns user_private for define with any non-empty context", () => {
    expect(classifyAiCacheScope({ task: "define", contextBefore: "He felt" })).toBe("user_private");
    expect(classifyAiCacheScope({ task: "define", contextAfter: "in the dark." })).toBe(
      "user_private",
    );
    expect(
      classifyAiCacheScope({
        task: "define",
        contextBefore: "He felt",
        contextAfter: "in the dark.",
      }),
    ).toBe("user_private");
  });

  it("always returns user_private for explain, translate, and summarize", () => {
    expect(classifyAiCacheScope({ task: "explain" })).toBe("user_private");
    expect(classifyAiCacheScope({ task: "explain", contextBefore: "ctx" })).toBe("user_private");
    expect(classifyAiCacheScope({ task: "translate" })).toBe("user_private");
    expect(classifyAiCacheScope({ task: "translate", contextAfter: "ctx" })).toBe("user_private");
    expect(classifyAiCacheScope({ task: "summarize" })).toBe("user_private");
    expect(classifyAiCacheScope({ task: "summarize", contextBefore: "ctx" })).toBe("user_private");
  });
});

describe("normalizeAiText", () => {
  it("normalizes Unicode NFC, trims, and collapses internal whitespace", () => {
    expect(normalizeAiText("  cafe\u0301   au\t\nlait  ")).toBe("caf\u00e9 au lait");
  });
});
