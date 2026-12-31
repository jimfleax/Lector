import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GIS_SCRIPT_SRC,
  loadGoogleIdentityScript,
  resetGoogleIdentityScriptLoaderForTest,
} from "./gis-client.js";

interface FakeScript {
  src: string;
  async: boolean;
  defer: boolean;
  dataset: Record<string, string>;
  removed: boolean;
  listeners: Map<string, Set<() => void>>;
  addEventListener(type: string, cb: () => void): void;
  removeEventListener(type: string, cb: () => void): void;
  dispatch(type: string): void;
  remove(): void;
}

function createFakeScript(src = GIS_SCRIPT_SRC, initialState?: string): FakeScript {
  const listeners = new Map<string, Set<() => void>>();
  const script: FakeScript = {
    src,
    async: false,
    defer: false,
    dataset: initialState ? { lectorLoadState: initialState } : {},
    removed: false,
    listeners,
    addEventListener(type, cb) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener(type, cb) {
      listeners.get(type)?.delete(cb);
    },
    dispatch(type) {
      for (const cb of [...(listeners.get(type) ?? [])]) {
        listeners.get(type)?.delete(cb);
        cb();
      }
    },
    remove() {
      script.removed = true;
    },
  };
  return script;
}

describe("loadGoogleIdentityScript", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    resetGoogleIdentityScriptLoaderForTest();
    vi.useRealTimers();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });

  it("replaces a previously failed or stale-loaded script tag and resolves once GIS loads", async () => {
    const staleScript = createFakeScript(GIS_SCRIPT_SRC, "error");
    const appended: FakeScript[] = [];
    const fakeWindow: { google?: { accounts?: { id?: object } } } = {};

    (globalThis as { window?: unknown }).window = fakeWindow;
    (globalThis as { document?: unknown }).document = {
      querySelector: () => staleScript,
      createElement: () => createFakeScript(),
      head: {
        appendChild(el: FakeScript) {
          appended.push(el);
        },
      },
    };

    const promise = loadGoogleIdentityScript(1000);
    expect(staleScript.removed).toBe(true);
    expect(appended).toHaveLength(1);

    fakeWindow.google = { accounts: { id: {} } };
    appended[0]?.dispatch("load");

    await expect(promise).resolves.toBeUndefined();
    expect(appended[0]?.dataset.lectorLoadState).toBe("loaded");
  });

  it("rejects and resets cached promise on timeout so subsequent retries can succeed", async () => {
    vi.useFakeTimers();
    const appended: FakeScript[] = [];
    const fakeWindow: { google?: { accounts?: { id?: object } } } = {};

    (globalThis as { window?: unknown }).window = fakeWindow;
    (globalThis as { document?: unknown }).document = {
      querySelector: () => appended.at(-1) ?? null,
      createElement: () => createFakeScript(),
      head: {
        appendChild(el: FakeScript) {
          appended.push(el);
        },
      },
    };

    const first = loadGoogleIdentityScript(500);
    vi.advanceTimersByTime(500);
    await expect(first).rejects.toThrow(/timed out/i);
    expect(appended[0]?.dataset.lectorLoadState).toBe("error");

    const second = loadGoogleIdentityScript(500);
    expect(appended).toHaveLength(2);
    expect(appended[0]?.removed).toBe(true);
    fakeWindow.google = { accounts: { id: {} } };
    appended[1]?.dispatch("load");
    await expect(second).resolves.toBeUndefined();
  });
});
