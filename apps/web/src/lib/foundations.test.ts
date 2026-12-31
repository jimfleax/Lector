import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryStorage, createThrowingStorage } from "../test/memory-storage.js";
import { findGoogleDriveSource, hasGoogleDriveSource } from "./book-sources.js";
import { deferredRevokeObjectUrl } from "./browser.js";
import { formatBytes, formatDateEnUs } from "./format.js";
import { generateOperationId } from "./id.js";
import { createStoredPrefsStore, getSafeLocalStorage } from "./storage.js";
import { StreamLimitError, concatUint8Arrays, readStreamWithLimit } from "./stream.js";
import { isSafeHttpsUrl } from "./url.js";

describe("storage", () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("returns explicit storage (including null) without probing globalThis.localStorage", () => {
    const explicit = createMemoryStorage();
    expect(getSafeLocalStorage(explicit)).toBe(explicit);
    expect(getSafeLocalStorage(null)).toBeNull();
  });

  it("returns null when globalThis.localStorage getter throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      get() {
        throw new Error("SecurityError");
      },
      configurable: true,
    });
    expect(getSafeLocalStorage()).toBeNull();
  });

  it("reads, writes, updates, snapshots, and notifies via createStoredPrefsStore", () => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });

    const store = createStoredPrefsStore<{ enabled: boolean; count: number }>({
      storageKey: "lector:test-store:v1",
      defaultPrefs: { enabled: true, count: 0 },
      parse: (raw) => ({
        enabled: raw.enabled !== false,
        count: typeof raw.count === "number" ? raw.count : 0,
      }),
    });

    expect(store.read()).toEqual({ enabled: true, count: 0 });
    const snap1 = store.getSnapshot();
    const snap2 = store.getSnapshot();
    expect(snap1).toBe(snap2);

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    const updated = store.update({ count: 3 });
    expect(updated).toEqual({ enabled: true, count: 3 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ enabled: true, count: 3 });
    expect(store.getSnapshot()).toEqual({ enabled: true, count: 3 });

    unsubscribe();
    store.update({ enabled: false });
    expect(listener).toHaveBeenCalledTimes(1);

    // Throwing storage falls back safely to defaults.
    expect(store.read(createThrowingStorage())).toEqual({ enabled: true, count: 0 });
    expect(() => store.write({ enabled: false, count: 1 }, createThrowingStorage())).not.toThrow();
  });
});

describe("format", () => {
  it("formats bytes across B/KB/MB/GB/TB and falls back on invalid values", () => {
    expect(formatBytes(null)).toBe("Unknown");
    expect(formatBytes(undefined, "—")).toBe("—");
    expect(formatBytes(-5, "—")).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("Unknown");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
    expect(formatBytes(4 * 1024 ** 4)).toBe("4.0 TB");
  });

  it("formats dates in en-US and handles invalid/empty inputs", () => {
    expect(formatDateEnUs(null, undefined, "—")).toBe("—");
    expect(formatDateEnUs("", undefined, "—")).toBe("—");
    expect(formatDateEnUs("not-a-date")).toBe("not-a-date");
    expect(formatDateEnUs("2026-04-15T12:00:00Z")).toBe("Apr 15, 2026");
  });
});

describe("url", () => {
  it("allows only https URLs by default and optionally permits http loopback hosts", () => {
    expect(isSafeHttpsUrl("https://example.com/book")).toBe(true);
    expect(isSafeHttpsUrl("http://example.com/book")).toBe(false);
    expect(isSafeHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpsUrl("data:text/html,hi")).toBe(false);
    expect(isSafeHttpsUrl("")).toBe(false);
    expect(isSafeHttpsUrl(null)).toBe(false);
    expect(isSafeHttpsUrl("http://localhost:3000/callback")).toBe(false);
    expect(isSafeHttpsUrl("http://localhost:3000/callback", { allowLocalhost: true })).toBe(true);
    expect(isSafeHttpsUrl("http://127.0.0.1:4000/cb", { allowLocalhost: true })).toBe(true);
    expect(isSafeHttpsUrl("http://[::1]:4000/cb", { allowLocalhost: true })).toBe(true);
    expect(isSafeHttpsUrl("http://evil.com/cb", { allowLocalhost: true })).toBe(false);
  });
});

describe("id", () => {
  const uuidV4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("generates unique RFC 4122 v4 UUIDs with randomUUID and getRandomValues fallback", () => {
    const first = generateOperationId();
    const second = generateOperationId();
    expect(first).toMatch(uuidV4Regex);
    expect(second).toMatch(uuidV4Regex);
    expect(first).not.toBe(second);

    vi.stubGlobal("crypto", {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i += 1) {
          arr[i] = (i * 17 + 5) & 0xff;
        }
        return arr;
      },
    });
    const fallback = generateOperationId();
    expect(fallback).toMatch(uuidV4Regex);
    expect(fallback).not.toBe("00000000-0000-0000-0000-000000000000");
  });
});

describe("stream", () => {
  function makeStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    return new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });
  }

  it("concatenates Uint8Array chunks accurately", () => {
    const result = concatUint8Arrays([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5]);
    expect(concatUint8Arrays([]).byteLength).toBe(0);
  });

  it("reads streams within maxBytes and reports progress", async () => {
    const progress: number[] = [];
    const bytes = await readStreamWithLimit(
      makeStream([new Uint8Array([10, 20]), new Uint8Array([30, 40, 50])]),
      5,
      undefined,
      (loaded) => progress.push(loaded),
    );
    expect(Array.from(bytes)).toEqual([10, 20, 30, 40, 50]);
    expect(progress).toEqual([2, 5]);
  });

  it("throws StreamLimitError when stream exceeds maxBytes", async () => {
    await expect(
      readStreamWithLimit(makeStream([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]), 4),
    ).rejects.toBeInstanceOf(StreamLimitError);
  });

  it("aborts immediately when signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      readStreamWithLimit(makeStream([new Uint8Array([1])]), 10, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("book-sources", () => {
  it("finds Google Drive sources accurately", () => {
    const importedAt = "2026-04-15T00:00:00.000Z";
    const localBook = { sources: [{ kind: "web_upload" as const, importedAt }] };
    const driveBook = {
      sources: [
        { kind: "web_upload" as const, importedAt },
        { kind: "google_drive" as const, driveFileId: "drv-123", importedAt },
      ],
    };

    expect(findGoogleDriveSource(localBook)).toBeUndefined();
    expect(hasGoogleDriveSource(localBook)).toBe(false);
    expect(findGoogleDriveSource(driveBook)).toEqual({
      kind: "google_drive",
      driveFileId: "drv-123",
      importedAt,
    });
    expect(hasGoogleDriveSource(driveBook)).toBe(true);
  });
});

describe("browser", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("defers URL.revokeObjectURL and supports cancellation", () => {
    vi.useFakeTimers();
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const cancel = deferredRevokeObjectUrl("blob:temp-1", 1000);
    vi.advanceTimersByTime(999);
    expect(revokeSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeSpy).toHaveBeenCalledWith("blob:temp-1");

    const cancel2 = deferredRevokeObjectUrl("blob:temp-2", 500);
    cancel2();
    vi.advanceTimersByTime(1000);
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    cancel();
  });
});
