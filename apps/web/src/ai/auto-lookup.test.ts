import { describe, expect, it } from "vitest";
import {
  AI_CONSENT_STORAGE_KEY,
  AUTO_LOOKUP_STORAGE_KEY,
  TRANSLATE_LANGUAGE_STORAGE_KEY,
  clampLookupContext,
  classifySelectionTask,
  clearAcceptedAiConsentVersion,
  formatAiOutputBlocks,
  readAcceptedAiConsentVersion,
  readStoredAutoLookup,
  readStoredTranslateLanguage,
  writeAcceptedAiConsentVersion,
  writeStoredAutoLookup,
  writeStoredTranslateLanguage,
} from "./auto-lookup.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("auto-lookup helpers", () => {
  it("routes 1-3 word phrases without sentence punctuation to define, sentences to explain, >1500 chars to summarize", () => {
    expect(classifySelectionTask("ephemeral")).toBe("define");
    expect(classifySelectionTask("deus ex machina")).toBe("define");
    expect(classifySelectionTask("Stop.")).toBe("explain");
    expect(classifySelectionTask("a short four word phrase")).toBe("explain");
    expect(classifySelectionTask("word ".repeat(350))).toBe("summarize");
  });

  it("clamps surrounding context slices safely", () => {
    const res = clampLookupContext("a".repeat(500), "b".repeat(500), 300);
    expect(res.contextBefore?.length).toBe(300);
    expect(res.contextAfter?.length).toBe(300);
    expect(clampLookupContext("   ", "")).toEqual({});
  });

  it("persists consent version, auto-lookup toggle, and translate language", () => {
    const storage = createMemoryStorage();
    expect(readAcceptedAiConsentVersion(storage)).toBeNull();
    writeAcceptedAiConsentVersion("2026-12-v1", storage);
    expect(storage.getItem(AI_CONSENT_STORAGE_KEY)).toBe("2026-12-v1");
    expect(readAcceptedAiConsentVersion(storage)).toBe("2026-12-v1");
    clearAcceptedAiConsentVersion(storage);
    expect(readAcceptedAiConsentVersion(storage)).toBeNull();

    expect(readStoredAutoLookup(storage)).toBe(true);
    writeStoredAutoLookup(false, storage);
    expect(storage.getItem(AUTO_LOOKUP_STORAGE_KEY)).toBe("false");
    expect(readStoredAutoLookup(storage)).toBe(false);

    writeStoredTranslateLanguage("fr", storage);
    expect(storage.getItem(TRANSLATE_LANGUAGE_STORAGE_KEY)).toBe("fr");
    expect(readStoredTranslateLanguage(storage)).toBe("fr");
  });

  it("parses AI prose into safe structured blocks without HTML", () => {
    const blocks = formatAiOutputBlocks(
      "### Meaning\n**Ephemeral** means lasting for a very short time.\n\n- Literary nuance\n- Often used with beauty",
    );
    expect(blocks).toEqual([
      { kind: "heading", text: "Meaning" },
      { kind: "paragraph", text: "Ephemeral means lasting for a very short time." },
      { kind: "bullet", items: ["Literary nuance", "Often used with beauty"] },
    ]);
  });
});
