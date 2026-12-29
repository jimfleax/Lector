import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDriveAccessHint,
  readDriveAccessHint,
  readDriveOnboardingSkipped,
  writeDriveAccessHint,
  writeDriveOnboardingSkipped,
} from "./drive-access-hint.js";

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
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("drive-access-hint", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    (globalThis as { window?: unknown }).window = {
      localStorage: createMemoryStorage(),
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it("returns null when unset or accountId is missing", () => {
    expect(readDriveAccessHint(null)).toBeNull();
    expect(readDriveAccessHint(undefined)).toBeNull();
    expect(readDriveAccessHint("acct-1")).toBeNull();
  });

  it("stores and reads true/false scoped per account", () => {
    writeDriveAccessHint("acct-1", true);
    writeDriveAccessHint("acct-2", false);

    expect(readDriveAccessHint("acct-1")).toBe(true);
    expect(readDriveAccessHint("acct-2")).toBe(false);
    expect(readDriveAccessHint("acct-3")).toBeNull();

    clearDriveAccessHint("acct-1");
    expect(readDriveAccessHint("acct-1")).toBeNull();
    expect(readDriveAccessHint("acct-2")).toBe(false);
  });

  it("handles storage errors gracefully", () => {
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => {
          throw new Error("blocked");
        },
      },
    };

    expect(readDriveAccessHint("acct-1")).toBeNull();
    expect(() => writeDriveAccessHint("acct-1", true)).not.toThrow();
    expect(() => clearDriveAccessHint("acct-1")).not.toThrow();
  });

  it("persists drive onboarding skipped flag per account in localStorage", () => {
    expect(readDriveOnboardingSkipped(null)).toBe(false);
    expect(readDriveOnboardingSkipped(undefined)).toBe(false);
    expect(readDriveOnboardingSkipped("acct-1")).toBe(false);

    writeDriveOnboardingSkipped("acct-1", true);
    expect(readDriveOnboardingSkipped("acct-1")).toBe(true);
    expect(readDriveOnboardingSkipped("acct-2")).toBe(false);

    expect(
      (globalThis as { window: { localStorage: Storage } }).window.localStorage.getItem(
        "lector:drive-onboarding-skipped:acct-1",
      ),
    ).toBe("1");

    writeDriveOnboardingSkipped("acct-1", false);
    expect(readDriveOnboardingSkipped("acct-1")).toBe(false);
  });

  it("handles storage errors gracefully for onboarding skipped flag", () => {
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => {
          throw new Error("blocked");
        },
      },
    };

    expect(readDriveOnboardingSkipped("acct-1")).toBe(false);
    expect(() => writeDriveOnboardingSkipped("acct-1", true)).not.toThrow();
  });
});
