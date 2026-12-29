import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseDriveState } from "../drive/useDrive.js";
import { useDriveOAuthCallback } from "./useDriveOAuthCallback.js";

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

function makeStubDrive(): UseDriveState {
  return {
    status: null,
    isLoading: false,
    isBusy: false,
    error: null,
    revocationPendingMessage: null,
    downloadProgress: null,
    pickerConfigured: false,
    refreshStatus: vi.fn(async () => null),
    beginConnect: vi.fn(async () => null),
    completeConnect: vi.fn(async () => null),
    ensureFolder: vi.fn(async () => null),
    importFile: vi.fn(async () => null),
    importFromPicker: vi.fn(async () => null),
    downloadBook: vi.fn(async () => null),
    cancelDownload: vi.fn(),
    uploadBook: vi.fn(async () => null),
    disconnect: vi.fn(async () => null),
    retryRevoke: vi.fn(async () => null),
    deleteManagedFile: vi.fn(async () => null),
    clearError: vi.fn(),
  };
}

describe("useDriveOAuthCallback persistent opt-out", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  let localStorage: Storage;
  let sessionStorage: Storage;

  beforeEach(() => {
    localStorage = createMemoryStorage();
    sessionStorage = createMemoryStorage();
    (globalThis as { window?: unknown }).window = {
      localStorage,
      sessionStorage,
      location: { search: "", pathname: "/", hash: "" },
      history: { state: null, replaceState: vi.fn() },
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

  it("initializes driveOnboardingSkipped from localStorage (not sessionStorage) so opt-out survives restart", () => {
    localStorage.setItem("lector:drive-onboarding-skipped:acct-1", "1");
    let captured: ReturnType<typeof useDriveOAuthCallback> | null = null;

    function Probe() {
      captured = useDriveOAuthCallback({
        accountId: "acct-1",
        authReady: true,
        drive: makeStubDrive(),
      });
      return createElement("div", null, String(captured.driveOnboardingSkipped));
    }

    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain("true");
    expect(sessionStorage.getItem("lector:drive-onboarding-skipped:acct-1")).toBeNull();
  });

  it("does not read sessionStorage when localStorage is unset", () => {
    sessionStorage.setItem("lector:drive-onboarding-skipped:acct-1", "1");
    let captured: ReturnType<typeof useDriveOAuthCallback> | null = null;

    function Probe() {
      captured = useDriveOAuthCallback({
        accountId: "acct-1",
        authReady: true,
        drive: makeStubDrive(),
      });
      return createElement("div", null, String(captured.driveOnboardingSkipped));
    }

    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain("false");
  });

  it("continueWithoutDrive persists opt-out in localStorage and resetOnSignOut does NOT wipe it", () => {
    let captured: ReturnType<typeof useDriveOAuthCallback> | null = null;

    function Probe() {
      captured = useDriveOAuthCallback({
        accountId: "acct-1",
        authReady: true,
        drive: makeStubDrive(),
      });
      return createElement("div", null, String(captured.driveOnboardingSkipped));
    }

    renderToStaticMarkup(createElement(Probe));
    const hook = captured as ReturnType<typeof useDriveOAuthCallback> | null;
    expect(hook).not.toBeNull();
    hook?.continueWithoutDrive();
    expect(localStorage.getItem("lector:drive-onboarding-skipped:acct-1")).toBe("1");
    expect(sessionStorage.getItem("lector:drive-onboarding-skipped:acct-1")).toBeNull();

    // Sign out must NOT wipe localStorage opt-out.
    hook?.resetOnSignOut();
    expect(localStorage.getItem("lector:drive-onboarding-skipped:acct-1")).toBe("1");
  });
});
