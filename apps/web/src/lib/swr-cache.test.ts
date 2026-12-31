import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStorage as createBaseMemoryStorage } from "../test/memory-storage.js";
import {
  PUBLIC_SWR_SCOPE,
  clearAccountSwrCache,
  computeSwrSignature,
  invalidateSwrCache,
  normalizeSwrScope,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "./swr-cache.js";

function createMemoryStorage() {
  const base = createBaseMemoryStorage();
  return {
    get length() {
      return base.length;
    },
    clear: vi.fn(() => base.clear()),
    getItem: vi.fn((key: string) => base.getItem(key)),
    key: vi.fn((index: number) => base.key(index)),
    removeItem: vi.fn((key: string) => base.removeItem(key)),
    setItem: vi.fn((key: string, value: string) => base.setItem(key, value)),
  };
}

class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  readonly name: string;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  closed = false;

  constructor(name: string) {
    this.name = name;
    FakeBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown): void {
    for (const instance of FakeBroadcastChannel.instances) {
      if (instance !== this && !instance.closed && instance.name === this.name) {
        instance.onmessage?.({ data } as MessageEvent<unknown>);
      }
    }
  }

  close(): void {
    this.closed = true;
  }
}

describe("swr-cache", () => {
  let mockStorage: ReturnType<typeof createMemoryStorage>;
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalBroadcastChannel = globalThis.BroadcastChannel;

  beforeEach(() => {
    mockStorage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
    FakeBroadcastChannel.instances = [];
    Object.defineProperty(globalThis, "BroadcastChannel", {
      value: FakeBroadcastChannel,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    clearAccountSwrCache("acct-a");
    clearAccountSwrCache("acct-b");
    invalidateSwrCache(PUBLIC_SWR_SCOPE, "", { broadcast: false });

    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
    Object.defineProperty(globalThis, "BroadcastChannel", {
      value: originalBroadcastChannel,
      configurable: true,
      writable: true,
    });
  });

  it("computes deterministic signatures regardless of object key order", () => {
    const a = { z: 1, a: { d: 2, c: 3 }, list: [1, { y: true, x: false }] };
    const b = { a: { c: 3, d: 2 }, list: [1, { x: false, y: true }], z: 1 };
    expect(computeSwrSignature(a)).toBe(computeSwrSignature(b));
    expect(computeSwrSignature({ a: 1 })).not.toBe(computeSwrSignature({ a: 2 }));
  });

  it("handles circular references safely in computeSwrSignature", () => {
    const node: Record<string, unknown> = { name: "root" };
    node.self = node;
    expect(() => computeSwrSignature(node)).not.toThrow();
    expect(computeSwrSignature(node)).toContain("[Circular]");
  });

  it("writes and reads entries using versioned storage key format", () => {
    const sig = writeSwrCache("acct-a", "library:list", { count: 3 }, { now: 1_000 });
    expect(sig).toBe(computeSwrSignature({ count: 3 }));
    expect(mockStorage.setItem).toHaveBeenCalledWith(
      "lector:swr:v1:acct-a:library:list",
      JSON.stringify({ data: { count: 3 }, sig, updatedAt: 1_000 }),
    );

    const entry = readSwrCache<{ count: number }>("acct-a", "library:list", { now: 2_000 });
    expect(entry).toEqual({ data: { count: 3 }, sig, updatedAt: 1_000 });
  });

  it("expires entries past maxAgeMs and removes them from storage", () => {
    const dayMs = 24 * 60 * 60 * 1000;
    writeSwrCache("acct-a", "books:1", { title: "Dune" }, { now: 1_000 });

    expect(readSwrCache("acct-a", "books:1", { now: 1_000 + dayMs })).not.toBeNull();
    expect(readSwrCache("acct-a", "books:1", { now: 1_000 + dayMs + 1 })).toBeNull();
    expect(mockStorage.removeItem).toHaveBeenCalledWith("lector:swr:v1:acct-a:books:1");
  });

  it("respects custom maxAgeMs", () => {
    writeSwrCache("acct-a", "short", { ok: true }, { now: 5_000 });
    expect(readSwrCache("acct-a", "short", { maxAgeMs: 100, now: 5_100 })).not.toBeNull();
    expect(readSwrCache("acct-a", "short", { maxAgeMs: 100, now: 5_101 })).toBeNull();
  });

  it("skips localStorage write when signature is unchanged", () => {
    const sig1 = writeSwrCache("acct-a", "sig-key", { v: 1 }, { now: 100 });
    expect(mockStorage.setItem).toHaveBeenCalledTimes(1);

    const sig2 = writeSwrCache("acct-a", "sig-key", { v: 1 }, { now: 200 });
    expect(sig2).toBe(sig1);
    expect(mockStorage.setItem).toHaveBeenCalledTimes(1);

    const sig3 = writeSwrCache("acct-a", "sig-key", { v: 2 }, { now: 300 });
    expect(sig3).not.toBe(sig1);
    expect(mockStorage.setItem).toHaveBeenCalledTimes(2);
  });

  it("invalidates by prefix and notifies matching local and cross-tab subscribers", () => {
    writeSwrCache("acct-a", "books:list", [1]);
    writeSwrCache("acct-a", "books:detail:1", { id: 1 });
    writeSwrCache("acct-a", "notes:list", [2]);

    const booksListener = vi.fn();
    const detailListener = vi.fn();
    const notesListener = vi.fn();
    const otherAccountListener = vi.fn();

    const unsubBooks = subscribeSwrInvalidation("acct-a", "books:", booksListener);
    const unsubDetail = subscribeSwrInvalidation("acct-a", "books:detail:1", detailListener);
    const unsubNotes = subscribeSwrInvalidation("acct-a", "notes:", notesListener);
    const unsubOther = subscribeSwrInvalidation("acct-b", "books:", otherAccountListener);

    invalidateSwrCache("acct-a", "books:");

    expect(readSwrCache("acct-a", "books:list")).toBeNull();
    expect(readSwrCache("acct-a", "books:detail:1")).toBeNull();
    expect(readSwrCache("acct-a", "notes:list")).not.toBeNull();

    expect(booksListener).toHaveBeenCalledTimes(1);
    expect(detailListener).toHaveBeenCalledTimes(1);
    expect(notesListener).not.toHaveBeenCalled();
    expect(otherAccountListener).not.toHaveBeenCalled();

    // Simulate cross-tab invalidation message on the same channel.
    const peer = new FakeBroadcastChannel("lector-swr-v1");
    peer.postMessage({ type: "invalidate", scope: "acct-a", keyPrefix: "notes:" });
    expect(notesListener).toHaveBeenCalledTimes(1);

    unsubBooks();
    unsubDetail();
    unsubNotes();
    unsubOther();

    invalidateSwrCache("acct-a", "books:");
    expect(booksListener).toHaveBeenCalledTimes(1);
  });

  it("isolates scopes and clears only the target account in clearAccountSwrCache", () => {
    writeSwrCache(PUBLIC_SWR_SCOPE, "catalog", { items: ["p"] });
    writeSwrCache("acct-a", "library", { items: ["a"] });
    writeSwrCache("acct-b", "library", { items: ["b"] });

    clearAccountSwrCache("acct-a");

    expect(readSwrCache("acct-a", "library")).toBeNull();
    expect(readSwrCache("acct-b", "library")).toEqual(
      expect.objectContaining({ data: { items: ["b"] } }),
    );
    expect(readSwrCache(PUBLIC_SWR_SCOPE, "catalog")).toEqual(
      expect.objectContaining({ data: { items: ["p"] } }),
    );

    // Must never clear public scope even if passed directly.
    clearAccountSwrCache(PUBLIC_SWR_SCOPE);
    expect(readSwrCache(PUBLIC_SWR_SCOPE, "catalog")).not.toBeNull();
  });

  it("handles localStorage quota and access errors gracefully", () => {
    mockStorage.setItem.mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });

    expect(() => writeSwrCache("acct-a", "quota-key", { big: true })).not.toThrow();
    expect(readSwrCache("acct-a", "quota-key")).toEqual(
      expect.objectContaining({ data: { big: true } }),
    );

    Object.defineProperty(globalThis, "localStorage", {
      get() {
        throw new Error("SecurityError");
      },
      configurable: true,
    });

    expect(() => writeSwrCache("acct-a", "private-mode", { ok: true })).not.toThrow();
    expect(readSwrCache("acct-a", "private-mode")).toEqual(
      expect.objectContaining({ data: { ok: true } }),
    );
    expect(() => invalidateSwrCache("acct-a", "private-mode")).not.toThrow();
    expect(() => clearAccountSwrCache("acct-a")).not.toThrow();
  });

  it("normalizes SWR scopes cleanly", () => {
    expect(normalizeSwrScope("  acct-1  ")).toBe("acct-1");
    expect(normalizeSwrScope("")).toBeNull();
    expect(normalizeSwrScope("   ")).toBeNull();
    expect(normalizeSwrScope(null)).toBeNull();
    expect(normalizeSwrScope(undefined)).toBeNull();
  });

  it("skips self-triggered invalidation when publisher and subscriber share sourceId", () => {
    const selfListener = vi.fn();
    const peerListener = vi.fn();
    const unsubSelf = subscribeSwrInvalidation("acct-a", "notes:", selfListener, {
      sourceId: "hook-1",
    });
    const unsubPeer = subscribeSwrInvalidation("acct-a", "notes:", peerListener, {
      sourceId: "hook-2",
    });

    invalidateSwrCache("acct-a", "notes:", { sourceId: "hook-1", broadcast: false });

    expect(selfListener).not.toHaveBeenCalled();
    expect(peerListener).toHaveBeenCalledTimes(1);

    unsubSelf();
    unsubPeer();
  });

  it("keeps memory and localStorage updatedAt aligned and refreshes after threshold", () => {
    writeSwrCache("acct-a", "align", { v: 1 }, { now: 1_000 });
    expect(mockStorage.setItem).toHaveBeenCalledTimes(1);

    // Within 60s refresh threshold: memory keeps the persisted updatedAt (1_000).
    writeSwrCache("acct-a", "align", { v: 1 }, { now: 10_000 });
    expect(mockStorage.setItem).toHaveBeenCalledTimes(1);
    expect(readSwrCache("acct-a", "align", { now: 10_000 })?.updatedAt).toBe(1_000);

    // Past 60s refresh threshold: both memory and localStorage advance updatedAt.
    writeSwrCache("acct-a", "align", { v: 1 }, { now: 61_000 });
    expect(mockStorage.setItem).toHaveBeenCalledTimes(2);
    expect(readSwrCache("acct-a", "align", { now: 61_000 })?.updatedAt).toBe(61_000);
  });

  it("snapshots listeners before notifying so unsubscribe during notify is safe", () => {
    let unsubSecond: (() => void) | null = null;
    const second = vi.fn();
    const first = vi.fn(() => {
      unsubSecond?.();
    });
    const unsubFirst = subscribeSwrInvalidation("acct-a", "snap:", first);
    unsubSecond = subscribeSwrInvalidation("acct-a", "snap:", second);

    invalidateSwrCache("acct-a", "snap:", { broadcast: false });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubFirst();
    unsubSecond();
  });

  it("caps in-memory cache with LRU eviction while preserving localStorage fallback", () => {
    for (let i = 0; i < 205; i += 1) {
      writeSwrCache("acct-a", `lru:${i}`, { i }, { now: 1_000 });
    }
    mockStorage.getItem.mockClear();

    // Most recent entry is still served from memory.
    expect(readSwrCache("acct-a", "lru:204", { now: 1_000 })?.data).toEqual({ i: 204 });
    expect(mockStorage.getItem).not.toHaveBeenCalled();

    // Oldest entry was evicted from memory and falls back to localStorage.
    expect(readSwrCache("acct-a", "lru:0", { now: 1_000 })?.data).toEqual({ i: 0 });
    expect(mockStorage.getItem).toHaveBeenCalledWith("lector:swr:v1:acct-a:lru:0");
  });
});
