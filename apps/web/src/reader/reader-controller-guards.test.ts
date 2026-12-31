import type { BookRecord } from "@lector/contracts";
import { textCapabilities } from "@lector/reader-text";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionFileStore } from "../library/session-file-store.js";
import { registerFontFaceInDocument } from "./font-catalog-service.js";
import { writeLocalProgress } from "./progress-store.js";

const BOOK_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ISO_NOW = "2026-12-27T09:00:00.000Z";

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_A_ID,
    title: "Test Book",
    authors: ["Author"],
    format: "txt",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface HookHarness {
  render: <T>(fn: () => T) => T;
  runEffects: () => void;
}

function createHookHarness(): HookHarness {
  const states: unknown[] = [];
  const setters: Array<(val: unknown) => void> = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }> = [];
  const effects: Array<{
    fn: () => undefined | (() => void);
    deps: readonly unknown[] | undefined;
    cleanup?: (() => void) | undefined;
    pending: boolean;
  }> = [];

  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;

  const depsChanged = (
    prev: readonly unknown[] | undefined,
    next: readonly unknown[] | undefined,
  ) => {
    if (!prev || !next || prev.length !== next.length) return true;
    return prev.some((v, i) => !Object.is(v, next[i]));
  };

  vi.doMock("react", async () => {
    const actual = await vi.importActual<typeof import("react")>("react");
    return {
      ...actual,
      useState: (initial: unknown) => {
        const idx = stateIdx++;
        if (idx >= states.length) {
          states[idx] = typeof initial === "function" ? (initial as () => unknown)() : initial;
          setters[idx] = (val: unknown) => {
            states[idx] =
              typeof val === "function" ? (val as (p: unknown) => unknown)(states[idx]) : val;
          };
        }
        return [states[idx], setters[idx]];
      },
      useRef: (initial: unknown) => {
        const idx = refIdx++;
        if (idx >= refs.length) {
          refs[idx] = { current: initial };
        }
        return refs[idx];
      },
      useCallback: (fn: unknown, deps?: readonly unknown[]) => {
        const idx = cbIdx++;
        if (idx >= callbacks.length || depsChanged(callbacks[idx]?.deps, deps)) {
          callbacks[idx] = { fn, deps };
        }
        return callbacks[idx]?.fn;
      },
      useMemo: (fn: () => unknown, deps?: readonly unknown[]) => {
        const idx = cbIdx++;
        if (idx >= callbacks.length || depsChanged(callbacks[idx]?.deps, deps)) {
          callbacks[idx] = { fn: fn(), deps };
        }
        return callbacks[idx]?.fn;
      },
      useEffect: (fn: () => undefined | (() => void), deps?: readonly unknown[]) => {
        const idx = effectIdx++;
        if (idx >= effects.length || depsChanged(effects[idx]?.deps, deps)) {
          effects[idx] = { fn, deps, cleanup: effects[idx]?.cleanup, pending: true };
        }
      },
    };
  });

  return {
    render: <T>(fn: () => T) => {
      stateIdx = 0;
      refIdx = 0;
      cbIdx = 0;
      effectIdx = 0;
      return fn();
    },
    runEffects: () => {
      for (const eff of effects) {
        if (eff.pending) {
          eff.pending = false;
          eff.cleanup?.();
          eff.cleanup = eff.fn() ?? undefined;
        }
      }
    },
  };
}

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useReaderController stale seq guards", () => {
  it("ignores stale Drive download error after a newer open() supersedes it", async () => {
    const harness = createHookHarness();
    const { useReaderController } = await import("./useReaderController.js");

    const fileStore = createSessionFileStore();
    const book = makeBook({
      sources: [
        {
          kind: "google_drive",
          driveFileId: "drive-file-1",
          importedAt: ISO_NOW,
        },
      ],
    });

    const dl1Started = createDeferred<void>();
    const dl2Started = createDeferred<void>();
    const dl1 = createDeferred<File>();
    const dl2 = createDeferred<File>();
    let dlCall = 0;
    const onDownloadFromDrive = vi.fn(() => {
      dlCall += 1;
      if (dlCall === 1) {
        dl1Started.resolve();
        return dl1.promise;
      }
      dl2Started.resolve();
      return dl2.promise;
    });

    const api = {
      getProgress: vi.fn().mockResolvedValue(null),
      upsertProgress: vi.fn().mockResolvedValue({}),
    };

    const engine = {
      format: "txt" as const,
      capabilities: textCapabilities,
      open: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      goTo: vi.fn().mockResolvedValue(undefined),
      getCurrentLocation: vi.fn().mockResolvedValue(null),
      getProgress: vi.fn().mockResolvedValue(null),
      applyPresentation: vi.fn().mockResolvedValue(undefined),
      subscribe: () => () => {},
    };

    const opts = {
      book,
      api,
      fileStore,
      engineFactory: () => engine,
      driveConnected: true,
      driveLoading: false,
      onDownloadFromDrive,
    };

    const ctrl1 = harness.render(() => useReaderController(opts));
    const open1 = ctrl1.open();
    await dl1Started.promise;

    const open2 = ctrl1.open();
    await dl2Started.promise;

    // First download fails stale — must NOT overwrite active status to download_error or missing_file
    dl1.reject(new Error("network drop"));
    await open1;

    const afterStaleErr = harness.render(() => useReaderController(opts));
    expect(afterStaleErr.status).toBe("downloading");
    expect(afterStaleErr.errorMessage).toBeNull();

    // Second download succeeds cleanly
    dl2.resolve(new File(["hello"], "book.txt", { type: "text/plain" }));
    await open2;

    const afterReady = harness.render(() => useReaderController(opts));
    expect(afterReady.status).toBe("ready");
  });

  it("ignores stale open() catch error after a newer open() supersedes it", async () => {
    const harness = createHookHarness();
    const { useReaderController } = await import("./useReaderController.js");

    const fileStore = createSessionFileStore();
    fileStore.set(BOOK_A_ID, new File(["hello"], "book.txt", { type: "text/plain" }));
    const book = makeBook();

    const engine1Started = createDeferred<void>();
    const engine1Open = createDeferred<void>();
    let createCount = 0;
    const engineFactory = () => {
      createCount += 1;
      const isFirst = createCount === 1;
      return {
        format: "txt" as const,
        capabilities: textCapabilities,
        open: isFirst
          ? () => {
              engine1Started.resolve();
              return engine1Open.promise;
            }
          : vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
        goTo: vi.fn().mockResolvedValue(undefined),
        getCurrentLocation: vi.fn().mockResolvedValue(null),
        getProgress: vi.fn().mockResolvedValue(null),
        applyPresentation: vi.fn().mockResolvedValue(undefined),
        subscribe: () => () => {},
      };
    };

    const api = {
      getProgress: vi.fn().mockResolvedValue(null),
      upsertProgress: vi.fn().mockResolvedValue({}),
    };
    const opts = { book, api, fileStore, engineFactory };

    const ctrl = harness.render(() => useReaderController(opts));
    const open1 = ctrl.open();
    await engine1Started.promise;
    const open2 = ctrl.open();
    await open2;

    engine1Open.reject(new Error("stale corrupt parse"));
    await open1;

    const after = harness.render(() => useReaderController(opts));
    expect(after.status).toBe("ready");
    expect(after.errorMessage).toBeNull();
  });

  it("closes engine defensively on stale seq inside getToc()", async () => {
    const harness = createHookHarness();
    const { useReaderController } = await import("./useReaderController.js");

    const fileStore = createSessionFileStore();
    fileStore.set(BOOK_A_ID, new File(["hello"], "book.txt", { type: "text/plain" }));
    const book = makeBook();

    const toc1Deferred = createDeferred<[]>();
    const engine1Close = vi.fn().mockResolvedValue(undefined);
    let createCount = 0;
    const engineFactory = () => {
      createCount += 1;
      const isFirst = createCount === 1;
      return {
        format: "txt" as const,
        capabilities: { ...textCapabilities, toc: true },
        open: vi.fn().mockResolvedValue(undefined),
        close: isFirst ? engine1Close : vi.fn().mockResolvedValue(undefined),
        goTo: vi.fn().mockResolvedValue(undefined),
        getCurrentLocation: vi.fn().mockResolvedValue(null),
        getProgress: vi.fn().mockResolvedValue(null),
        getToc: isFirst ? () => toc1Deferred.promise : vi.fn().mockResolvedValue([]),
        applyPresentation: vi.fn().mockResolvedValue(undefined),
        subscribe: () => () => {},
      };
    };

    const api = {
      getProgress: vi.fn().mockResolvedValue(null),
      upsertProgress: vi.fn().mockResolvedValue({}),
    };
    const opts = { book, api, fileStore, engineFactory };

    const ctrl = harness.render(() => useReaderController(opts));
    const open1 = ctrl.open();
    // Flush microtasks so engine1.open resolves and engine1.getToc is awaiting
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }

    const open2 = ctrl.open();
    await open2;

    const callsBeforeStaleReturn = engine1Close.mock.calls.length;
    toc1Deferred.resolve([]);
    await open1;

    expect(engine1Close.mock.calls.length).toBeGreaterThan(callsBeforeStaleReturn);
  });

  it("ignores stale late liveFetchPromise resolution after timeout when seq changed", async () => {
    vi.useFakeTimers();
    const harness = createHookHarness();
    const { useReaderController } = await import("./useReaderController.js");

    const storage = new Map<string, string>();
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const mockStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { localStorage: mockStorage, navigator: { onLine: true } },
    });

    try {
      writeLocalProgress(BOOK_A_ID, {
        progress: 0.4,
        anchor: { kind: "txt", offset: 100, startOffset: 100, endOffset: 110 },
        clientTimestamp: "2026-12-28T00:00:00.000Z",
      });

      const fileStore = createSessionFileStore();
      fileStore.set(BOOK_A_ID, new File(["hello"], "book.txt", { type: "text/plain" }));
      const book = makeBook();

      const liveFetch1 = createDeferred<{
        bookId: string;
        format: "txt";
        revision: number;
        progress: number;
        lastReadAt: string;
        updatedAt: string;
      } | null>();
      const liveFetch2 = createDeferred<null>();
      let fetchCall = 0;

      const upsertProgress = vi.fn().mockResolvedValue({});
      const api = {
        getProgress: vi.fn(() => {
          fetchCall += 1;
          return fetchCall === 1 ? liveFetch1.promise : liveFetch2.promise;
        }),
        upsertProgress,
      };

      const engine = {
        format: "txt" as const,
        capabilities: textCapabilities,
        open: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
        goTo: vi.fn().mockResolvedValue(undefined),
        getCurrentLocation: vi.fn().mockResolvedValue(null),
        getProgress: vi.fn().mockResolvedValue(null),
        applyPresentation: vi.fn().mockResolvedValue(undefined),
        subscribe: () => () => {},
      };

      const opts = { book, api, fileStore, engineFactory: () => engine, debounceMs: 50 };
      const ctrl = harness.render(() => useReaderController(opts));

      const open1 = ctrl.open();
      await vi.advanceTimersByTimeAsync(3500);
      await open1;

      // Supersede with open2 (increments seq)
      const open2 = ctrl.open();
      liveFetch2.resolve(null);
      await vi.advanceTimersByTimeAsync(3500);
      await open2;
      upsertProgress.mockClear();

      // Now stale liveFetch1 resolves with an older server record
      liveFetch1.resolve({
        bookId: BOOK_A_ID,
        format: "txt",
        revision: 1,
        progress: 0.1,
        lastReadAt: "2026-12-27T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
      });
      await vi.advanceTimersByTimeAsync(200);

      expect(upsertProgress).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: prevWindow,
      });
    }
  });
});

describe("registerFontFaceInDocument", () => {
  it("warns on failure and still revokes objectUrl", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const createObjectURL = vi.fn().mockReturnValue("blob:mock-font");
    const revokeObjectURL = vi.fn();
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    const prevFontFace = (globalThis as Record<string, unknown>).FontFace;

    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    (globalThis as Record<string, unknown>).FontFace = class {
      async load() {
        throw new Error("bad font binary");
      }
    };

    try {
      const fakeDoc = {
        fonts: { add: vi.fn() },
      } as unknown as Document;

      const result = await registerFontFaceInDocument(
        "Lora",
        new Blob(["corrupt"], { type: "font/woff2" }),
        fakeDoc,
      );

      expect(result).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-font");
    } finally {
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
      (globalThis as Record<string, unknown>).FontFace = prevFontFace;
    }
  });
});

describe("useReaderFileResolver & lifecycle stability", () => {
  it("keeps fileResolver, open, and close stable across re-renders so engine is never torn down mid-read", async () => {
    const harness = createHookHarness();
    const { useReaderController } = await import("./useReaderController.js");

    const fileStore = createSessionFileStore();
    fileStore.set(BOOK_A_ID, new File(["hello"], "book.txt", { type: "text/plain" }));
    const book = makeBook();
    const closeSpy = vi.fn().mockResolvedValue(undefined);
    const engineFactory = vi.fn(() => ({
      format: "txt" as const,
      capabilities: textCapabilities,
      open: vi.fn().mockResolvedValue(undefined),
      close: closeSpy,
      goTo: vi.fn().mockResolvedValue(undefined),
      getCurrentLocation: vi.fn().mockResolvedValue(null),
      getProgress: vi.fn().mockResolvedValue(null),
      applyPresentation: vi.fn().mockResolvedValue(undefined),
      subscribe: () => () => {},
    }));
    const api = {
      getProgress: vi.fn().mockResolvedValue(null),
      upsertProgress: vi.fn().mockResolvedValue({}),
    };
    const opts = { book, api, fileStore, engineFactory };

    const ctrl1 = harness.render(() => useReaderController(opts));
    harness.runEffects();
    const ctrl2 = harness.render(() => useReaderController(opts));
    harness.runEffects();

    expect(ctrl2.open).toBe(ctrl1.open);
    expect(ctrl2.close).toBe(ctrl1.close);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(engineFactory).toHaveBeenCalledTimes(1);
    expect(closeSpy).not.toHaveBeenCalled();
  });
});
