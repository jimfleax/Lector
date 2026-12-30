import { describe, expect, it } from "vitest";
import { createTtsProviderRegistry } from "./provider-registry.js";
import type { TtsProvider } from "./types.js";

function makeProvider(id: string, supported: boolean): TtsProvider {
  return {
    id,
    label: `Provider ${id}`,
    capabilities: {
      offline: true,
      wordBoundaries: true,
      pauseResume: true,
      adjustableRate: true,
      adjustablePitch: true,
      selectableVoice: true,
    },
    isSupported: () => supported,
    listVoices: async () => [],
    speak: async () => {},
    pause: () => {},
    resume: () => {},
    stop: () => {},
  };
}

describe("createTtsProviderRegistry", () => {
  it("registers, filters supported providers, resolves preferred with fallback, and unregisters", () => {
    const registry = createTtsProviderRegistry([
      makeProvider("unsupported", false),
      makeProvider("web-speech", true),
      makeProvider("electron-native", true),
    ]);

    expect(registry.listAll().map((p) => p.id)).toEqual([
      "unsupported",
      "web-speech",
      "electron-native",
    ]);
    expect(registry.listSupported().map((p) => p.id)).toEqual(["web-speech", "electron-native"]);
    expect(registry.resolveActive("electron-native")?.id).toBe("electron-native");
    expect(registry.resolveActive("unsupported")?.id).toBe("web-speech");
    expect(registry.resolveActive("missing")?.id).toBe("web-speech");

    registry.unregister("electron-native");
    expect(registry.get("electron-native")).toBeUndefined();
  });
});
