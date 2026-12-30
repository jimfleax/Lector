import { DEFAULT_IDLE_CAP_SECONDS } from "@lector/domain";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_IDLE_TIMEOUT_MINUTES,
  DEFAULT_LOW_BATTERY_THRESHOLD,
  DEFAULT_SCREEN_AWAKE_PREFS,
  IDLE_TIMEOUT_PRESET_MINUTES,
  MAX_IDLE_TIMEOUT_MINUTES,
  MIN_IDLE_TIMEOUT_MINUTES,
  SCREEN_AWAKE_PREFS_STORAGE_KEY,
  clampIdleTimeoutMinutes,
  readStoredScreenAwakePrefs,
  writeStoredScreenAwakePrefs,
} from "./screen-awake-prefs.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function createThrowingStorage(): Storage {
  return {
    length: 0,
    clear: () => {
      throw new Error("storage unavailable");
    },
    getItem: () => {
      throw new Error("storage unavailable");
    },
    key: () => {
      throw new Error("storage unavailable");
    },
    removeItem: () => {
      throw new Error("storage unavailable");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
}

describe("screen-awake-prefs", () => {
  it("exports expected constants and defaults aligned with @lector/domain", () => {
    expect(SCREEN_AWAKE_PREFS_STORAGE_KEY).toBe("lector:screen-awake-prefs:v1");
    expect(DEFAULT_IDLE_CAP_SECONDS).toBe(120);
    expect(DEFAULT_IDLE_TIMEOUT_MINUTES).toBe(DEFAULT_IDLE_CAP_SECONDS / 60);
    expect(DEFAULT_IDLE_TIMEOUT_MINUTES).toBe(2);
    expect(MIN_IDLE_TIMEOUT_MINUTES).toBe(1);
    expect(MAX_IDLE_TIMEOUT_MINUTES).toBe(60);
    expect(IDLE_TIMEOUT_PRESET_MINUTES).toEqual([1, 2, 5, 10, 15]);
    expect(DEFAULT_LOW_BATTERY_THRESHOLD).toBe(0.2);
    expect(DEFAULT_SCREEN_AWAKE_PREFS).toEqual({
      hasAsked: false,
      enabled: false,
      autoReleaseOnIdle: true,
      idleTimeoutMinutes: 2,
    });
  });

  it("clamps and rounds idleTimeoutMinutes safely", () => {
    expect(clampIdleTimeoutMinutes(1)).toBe(1);
    expect(clampIdleTimeoutMinutes(15)).toBe(15);
    expect(clampIdleTimeoutMinutes(60)).toBe(60);
    expect(clampIdleTimeoutMinutes(2.4)).toBe(2);
    expect(clampIdleTimeoutMinutes(2.6)).toBe(3);
    expect(clampIdleTimeoutMinutes(0)).toBe(1);
    expect(clampIdleTimeoutMinutes(-5)).toBe(1);
    expect(clampIdleTimeoutMinutes(0.1)).toBe(1);
    expect(clampIdleTimeoutMinutes(61)).toBe(60);
    expect(clampIdleTimeoutMinutes(999.9)).toBe(60);
    expect(clampIdleTimeoutMinutes(Number.NaN)).toBe(DEFAULT_IDLE_TIMEOUT_MINUTES);
    expect(clampIdleTimeoutMinutes(Number.POSITIVE_INFINITY)).toBe(DEFAULT_IDLE_TIMEOUT_MINUTES);
    expect(clampIdleTimeoutMinutes(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_IDLE_TIMEOUT_MINUTES);
  });

  it("reads defaults on missing, malformed, non-object, or throwing storage", () => {
    expect(readStoredScreenAwakePrefs(null)).toEqual(DEFAULT_SCREEN_AWAKE_PREFS);
    expect(readStoredScreenAwakePrefs(createMemoryStorage())).toEqual(DEFAULT_SCREEN_AWAKE_PREFS);
    expect(readStoredScreenAwakePrefs(createThrowingStorage())).toEqual(DEFAULT_SCREEN_AWAKE_PREFS);

    const storage = createMemoryStorage();
    storage.setItem(SCREEN_AWAKE_PREFS_STORAGE_KEY, "{not-valid-json");
    expect(readStoredScreenAwakePrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_PREFS);

    for (const invalid of ["null", "[]", '"string"', "42", "true"]) {
      storage.setItem(SCREEN_AWAKE_PREFS_STORAGE_KEY, invalid);
      expect(readStoredScreenAwakePrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_PREFS);
    }
  });

  it("parses valid preferences, defaults autoReleaseOnIdle to true unless explicitly false, and clamps timeout", () => {
    const storage = createMemoryStorage();

    storage.setItem(
      SCREEN_AWAKE_PREFS_STORAGE_KEY,
      JSON.stringify({
        hasAsked: true,
        enabled: true,
        autoReleaseOnIdle: false,
        idleTimeoutMinutes: 10,
      }),
    );
    expect(readStoredScreenAwakePrefs(storage)).toEqual({
      hasAsked: true,
      enabled: true,
      autoReleaseOnIdle: false,
      idleTimeoutMinutes: 10,
    });

    storage.setItem(
      SCREEN_AWAKE_PREFS_STORAGE_KEY,
      JSON.stringify({
        hasAsked: "yes",
        enabled: 1,
        idleTimeoutMinutes: 120,
      }),
    );
    expect(readStoredScreenAwakePrefs(storage)).toEqual({
      hasAsked: false,
      enabled: false,
      autoReleaseOnIdle: true,
      idleTimeoutMinutes: 60,
    });

    storage.setItem(
      SCREEN_AWAKE_PREFS_STORAGE_KEY,
      JSON.stringify({
        hasAsked: true,
        enabled: false,
        autoReleaseOnIdle: "false",
        idleTimeoutMinutes: 4.7,
      }),
    );
    expect(readStoredScreenAwakePrefs(storage)).toEqual({
      hasAsked: true,
      enabled: false,
      autoReleaseOnIdle: true,
      idleTimeoutMinutes: 5,
    });

    storage.setItem(
      SCREEN_AWAKE_PREFS_STORAGE_KEY,
      JSON.stringify({
        hasAsked: true,
        enabled: true,
        autoReleaseOnIdle: false,
        idleTimeoutMinutes: "15",
      }),
    );
    expect(readStoredScreenAwakePrefs(storage)).toEqual({
      hasAsked: true,
      enabled: true,
      autoReleaseOnIdle: false,
      idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
    });
  });

  it("writes sanitized clamped JSON payloads and ignores missing or throwing storage", () => {
    const storage = createMemoryStorage();

    writeStoredScreenAwakePrefs(
      {
        hasAsked: true,
        enabled: true,
        autoReleaseOnIdle: false,
        idleTimeoutMinutes: 99.6,
      },
      storage,
    );

    expect(JSON.parse(storage.getItem(SCREEN_AWAKE_PREFS_STORAGE_KEY) ?? "")).toEqual({
      hasAsked: true,
      enabled: true,
      autoReleaseOnIdle: false,
      idleTimeoutMinutes: 60,
    });

    writeStoredScreenAwakePrefs(
      {
        hasAsked: false,
        enabled: false,
        autoReleaseOnIdle: true,
        idleTimeoutMinutes: Number.NaN,
      },
      storage,
    );
    expect(JSON.parse(storage.getItem(SCREEN_AWAKE_PREFS_STORAGE_KEY) ?? "")).toEqual({
      hasAsked: false,
      enabled: false,
      autoReleaseOnIdle: true,
      idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
    });

    expect(() => writeStoredScreenAwakePrefs(DEFAULT_SCREEN_AWAKE_PREFS, null)).not.toThrow();
    expect(() =>
      writeStoredScreenAwakePrefs(DEFAULT_SCREEN_AWAKE_PREFS, createThrowingStorage()),
    ).not.toThrow();
  });
});
