import { describe, expect, it, vi } from "vitest";
import { createMemoryStorage, createThrowingStorage } from "../test/memory-storage.js";
import {
  DEFAULT_LOADER_LOW_BATTERY_THRESHOLD,
  DEFAULT_SCREEN_AWAKE_LOADER_PREFS,
  SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY,
  readStoredScreenAwakeLoaderPrefs,
  subscribeScreenAwakeLoaderPrefs,
  updateStoredScreenAwakeLoaderPrefs,
  writeStoredScreenAwakeLoaderPrefs,
} from "./screen-awake-loader-prefs.js";
import {
  type BatteryManagerLike,
  type DocumentVisibilityLike,
  type WakeLockLike,
  type WakeLockManagerSnapshot,
  type WakeLockSentinelLike,
  createWakeLockManager,
  getSharedWakeLockManager,
  isWakeLockSupported,
} from "./wake-lock-manager.js";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

class MockWakeLockSentinel implements WakeLockSentinelLike {
  released = false;
  readonly type = "screen";
  readonly releaseSpy = vi.fn<() => Promise<void>>();
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.releaseSpy.mockResolvedValue(undefined);
  }

  release(): Promise<void> {
    this.released = true;
    return this.releaseSpy();
  }

  addEventListener(type: "release", listener: () => void): void {
    if (type === "release") {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: "release", listener: () => void): void {
    if (type === "release") {
      this.listeners.delete(listener);
    }
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  dispatchRelease(): void {
    this.released = true;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

class MockWakeLock implements WakeLockLike {
  readonly requestSpy = vi.fn<(type: "screen") => Promise<WakeLockSentinelLike>>();
  readonly sentinels: MockWakeLockSentinel[] = [];

  constructor() {
    this.requestSpy.mockImplementation(async () => {
      const sentinel = new MockWakeLockSentinel();
      this.sentinels.push(sentinel);
      return sentinel;
    });
  }

  request(type: "screen"): Promise<WakeLockSentinelLike> {
    return this.requestSpy(type);
  }
}

class MockDocument implements DocumentVisibilityLike {
  hidden = false;
  visibilityState: DocumentVisibilityState = "visible";
  private readonly listeners = new Set<() => void>();

  addEventListener(type: "visibilitychange", listener: () => void): void {
    if (type === "visibilitychange") {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: "visibilitychange", listener: () => void): void {
    if (type === "visibilitychange") {
      this.listeners.delete(listener);
    }
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.visibilityState = hidden ? "hidden" : "visible";
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

class MockBatteryManager implements BatteryManagerLike {
  level: number;
  charging: boolean;
  private readonly levelListeners = new Set<() => void>();
  private readonly chargingListeners = new Set<() => void>();

  constructor(level = 0.8, charging = false) {
    this.level = level;
    this.charging = charging;
  }

  addEventListener(type: "levelchange" | "chargingchange", listener: () => void): void {
    if (type === "levelchange") {
      this.levelListeners.add(listener);
    } else {
      this.chargingListeners.add(listener);
    }
  }

  removeEventListener(type: "levelchange" | "chargingchange", listener: () => void): void {
    if (type === "levelchange") {
      this.levelListeners.delete(listener);
    } else {
      this.chargingListeners.delete(listener);
    }
  }

  get listenerCount(): number {
    return this.levelListeners.size + this.chargingListeners.size;
  }

  setLevel(level: number): void {
    this.level = level;
    for (const listener of [...this.levelListeners]) {
      listener();
    }
  }

  setCharging(charging: boolean): void {
    this.charging = charging;
    for (const listener of [...this.chargingListeners]) {
      listener();
    }
  }
}

function createNamedError(name: string, message = name): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe("screen-awake-loader-prefs", () => {
  it("exports expected constants and defaults", () => {
    expect(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY).toBe("lector:screen-awake-loader-prefs:v1");
    expect(DEFAULT_LOADER_LOW_BATTERY_THRESHOLD).toBe(0.2);
    expect(DEFAULT_SCREEN_AWAKE_LOADER_PREFS).toEqual({
      keepAwakeWhileLoading: true,
    });
  });

  it("reads default when storage is missing, empty, invalid JSON, non-object, array, or throwing", () => {
    expect(readStoredScreenAwakeLoaderPrefs(null)).toEqual(DEFAULT_SCREEN_AWAKE_LOADER_PREFS);

    const storage = createMemoryStorage();
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_LOADER_PREFS);

    storage.setItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY, "{not-valid-json");
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_LOADER_PREFS);

    storage.setItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY, JSON.stringify("string"));
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_LOADER_PREFS);

    storage.setItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY, JSON.stringify([false]));
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_LOADER_PREFS);

    storage.setItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY, JSON.stringify(null));
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual(DEFAULT_SCREEN_AWAKE_LOADER_PREFS);

    expect(readStoredScreenAwakeLoaderPrefs(createThrowingStorage())).toEqual(
      DEFAULT_SCREEN_AWAKE_LOADER_PREFS,
    );
  });

  it("defaults keepAwakeWhileLoading to true unless explicitly false", () => {
    const storage = createMemoryStorage();
    storage.setItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY, JSON.stringify({}));
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual({ keepAwakeWhileLoading: true });

    storage.setItem(
      SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY,
      JSON.stringify({ keepAwakeWhileLoading: "false" }),
    );
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual({ keepAwakeWhileLoading: true });

    storage.setItem(
      SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY,
      JSON.stringify({ keepAwakeWhileLoading: false }),
    );
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual({ keepAwakeWhileLoading: false });
  });

  it("writes sanitized JSON and ignores storage errors", () => {
    const storage = createMemoryStorage();
    writeStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: false }, storage);
    expect(storage.getItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY)).toBe(
      JSON.stringify({ keepAwakeWhileLoading: false }),
    );

    writeStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: true }, storage);
    expect(storage.getItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY)).toBe(
      JSON.stringify({ keepAwakeWhileLoading: true }),
    );

    expect(() =>
      writeStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: false }, null),
    ).not.toThrow();
    expect(() =>
      writeStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: false }, createThrowingStorage()),
    ).not.toThrow();
  });

  it("notifies subscribers on updateStoredScreenAwakeLoaderPrefs and stops after unsubscribe", () => {
    const storage = createMemoryStorage();
    const listener = vi.fn();
    const unsubscribe = subscribeScreenAwakeLoaderPrefs(listener);

    const updated = updateStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: false }, storage);
    expect(updated).toEqual({ keepAwakeWhileLoading: false });
    expect(readStoredScreenAwakeLoaderPrefs(storage)).toEqual({ keepAwakeWhileLoading: false });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ keepAwakeWhileLoading: false });

    const merged = updateStoredScreenAwakeLoaderPrefs({}, storage);
    expect(merged).toEqual({ keepAwakeWhileLoading: false });
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    unsubscribe();
    updateStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: true }, storage);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("wake-lock-manager", () => {
  it("detects wake lock support accurately", () => {
    expect(isWakeLockSupported({ wakeLock: null })).toBe(false);
    expect(isWakeLockSupported({ wakeLock: undefined })).toBe(false);
    expect(isWakeLockSupported({ wakeLock: new MockWakeLock() })).toBe(true);
  });

  it("shares a single sentinel, battery call, and visibilitychange listener across 5 concurrent leases", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const battery = new MockBatteryManager(0.9, false);
    const getBattery = vi.fn(async () => battery);
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery });

    const leases = [
      manager.acquire({ source: "loader" }),
      manager.acquire({ source: "loader" }),
      manager.acquire({ source: "loader" }),
      manager.acquire({ source: "loader" }),
      manager.acquire({ source: "loader" }),
    ];

    await flushMicrotasks();

    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);
    expect(wakeLock.requestSpy).toHaveBeenCalledWith("screen");
    expect(getBattery).toHaveBeenCalledTimes(1);
    expect(doc.listenerCount).toBe(1);
    expect(manager.getSnapshot()).toMatchObject({
      supported: true,
      active: true,
      leaseCount: 5,
      eligibleLeaseCount: 5,
      hidden: false,
      systemBlocked: false,
      hasError: false,
    });

    for (let i = 0; i < 4; i += 1) {
      leases[i]?.release();
      expect(leases[i]?.released).toBe(true);
    }

    await flushMicrotasks();
    expect(wakeLock.sentinels[0]?.releaseSpy).not.toHaveBeenCalled();
    expect(doc.listenerCount).toBe(1);
    expect(manager.getSnapshot().active).toBe(true);
    expect(manager.getSnapshot().leaseCount).toBe(1);

    leases[4]?.release();
    await flushMicrotasks();

    expect(leases[4]?.released).toBe(true);
    expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);
    expect(doc.listenerCount).toBe(0);
    expect(manager.getSnapshot()).toMatchObject({
      active: false,
      leaseCount: 0,
      eligibleLeaseCount: 0,
      systemBlocked: false,
    });

    manager.dispose();
  });

  it("treats double release() on the same lease as a safe no-op without releasing another lease", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const leaseA = manager.acquire({ source: "loader" });
    const leaseB = manager.acquire({ source: "loader" });
    await flushMicrotasks();

    leaseA.release();
    leaseA.release();
    leaseA.release();
    await flushMicrotasks();

    expect(leaseA.released).toBe(true);
    expect(leaseB.released).toBe(false);
    expect(manager.getSnapshot().leaseCount).toBe(1);
    expect(manager.getSnapshot().active).toBe(true);
    expect(wakeLock.sentinels[0]?.releaseSpy).not.toHaveBeenCalled();

    leaseB.release();
    await flushMicrotasks();
    expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);
    expect(doc.listenerCount).toBe(0);

    manager.dispose();
  });

  it("keeps pending request alive when one of two leases releases before resolve", async () => {
    const deferred = createDeferred<WakeLockSentinelLike>();
    const wakeLock = new MockWakeLock();
    wakeLock.requestSpy.mockReturnValueOnce(deferred.promise);
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const leaseA = manager.acquire({ source: "loader" });
    const leaseB = manager.acquire({ source: "loader" });
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

    leaseA.release();
    expect(manager.getSnapshot().leaseCount).toBe(1);

    const sentinel = new MockWakeLockSentinel();
    deferred.resolve(sentinel);
    await flushMicrotasks();

    expect(sentinel.releaseSpy).not.toHaveBeenCalled();
    expect(manager.getSnapshot().active).toBe(true);
    expect(manager.getSnapshot().systemBlocked).toBe(false);

    leaseB.release();
    await flushMicrotasks();
    expect(sentinel.releaseSpy).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().active).toBe(false);
    expect(manager.getSnapshot().systemBlocked).toBe(false);

    manager.dispose();
  });

  it("immediately releases late-resolving sentinel when all leases released while pending", async () => {
    const deferred = createDeferred<WakeLockSentinelLike>();
    const wakeLock = new MockWakeLock();
    wakeLock.requestSpy.mockReturnValueOnce(deferred.promise);
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const leaseA = manager.acquire({ source: "loader" });
    const leaseB = manager.acquire({ source: "loader" });
    leaseA.release();
    leaseB.release();

    const staleSentinel = new MockWakeLockSentinel();
    deferred.resolve(staleSentinel);
    await flushMicrotasks();

    expect(staleSentinel.releaseSpy).toHaveBeenCalledTimes(1);
    expect(staleSentinel.listenerCount).toBe(0);
    expect(manager.getSnapshot()).toMatchObject({
      active: false,
      leaseCount: 0,
      eligibleLeaseCount: 0,
      systemBlocked: false,
      hasError: false,
    });

    manager.dispose();
  });

  it("releases stale pending sentinel and keeps newer lease's sentinel active", async () => {
    const deferredA = createDeferred<WakeLockSentinelLike>();
    const deferredC = createDeferred<WakeLockSentinelLike>();
    const wakeLock = new MockWakeLock();
    wakeLock.requestSpy
      .mockReturnValueOnce(deferredA.promise)
      .mockReturnValueOnce(deferredC.promise);
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const leaseA = manager.acquire({ source: "loader" });
    leaseA.release();

    const leaseC = manager.acquire({ source: "loader" });
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);

    const sentinelC = new MockWakeLockSentinel();
    deferredC.resolve(sentinelC);
    await flushMicrotasks();
    expect(manager.getSnapshot().active).toBe(true);

    const staleSentinelA = new MockWakeLockSentinel();
    deferredA.resolve(staleSentinelA);
    await flushMicrotasks();

    expect(staleSentinelA.releaseSpy).toHaveBeenCalledTimes(1);
    expect(sentinelC.releaseSpy).not.toHaveBeenCalled();
    expect(manager.getSnapshot().active).toBe(true);
    expect(manager.getSnapshot().systemBlocked).toBe(false);

    leaseC.release();
    await flushMicrotasks();
    expect(sentinelC.releaseSpy).toHaveBeenCalledTimes(1);

    manager.dispose();
  });

  it("handles battery threshold comparisons ('lt' vs 'lte') and charging recovery", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const battery = new MockBatteryManager(0.19, false);
    const getBattery = vi.fn(async () => battery);
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery });

    const loaderLease = manager.acquire({
      source: "loader",
      lowBatteryThreshold: 0.2,
      batteryComparison: "lt",
    });
    await flushMicrotasks();

    expect(manager.getSnapshot()).toMatchObject({
      batterySupported: true,
      batteryLevel: 0.19,
      batteryCharging: false,
      eligibleLeaseCount: 0,
      active: false,
    });

    // At exactly 0.2 unplugged, loader ("lt") is eligible and turns lock ON.
    battery.setLevel(0.2);
    await flushMicrotasks();
    expect(manager.getSnapshot().eligibleLeaseCount).toBe(1);
    expect(manager.getSnapshot().active).toBe(true);

    // Plugging in at 0.1 allows lock AND clears systemBlocked.
    const activeSentinel = wakeLock.sentinels[wakeLock.sentinels.length - 1];
    activeSentinel?.dispatchRelease();
    await flushMicrotasks();
    expect(manager.getSnapshot().systemBlocked).toBe(true);
    expect(manager.getSnapshot().active).toBe(false);

    battery.setLevel(0.1);
    battery.setCharging(true);
    await flushMicrotasks();
    expect(manager.getSnapshot().systemBlocked).toBe(false);
    expect(manager.getSnapshot().eligibleLeaseCount).toBe(1);
    expect(manager.getSnapshot().active).toBe(true);

    loaderLease.release();
    await flushMicrotasks();
    manager.dispose();
  });

  it("evaluates mixed loader ('lt') and reader ('lte') leases per-lease at 0.2 battery", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const battery = new MockBatteryManager(0.2, false);
    const manager = createWakeLockManager({
      wakeLock,
      document: doc,
      getBattery: async () => battery,
    });

    const loaderLease = manager.acquire({
      source: "loader",
      lowBatteryThreshold: 0.2,
      batteryComparison: "lt",
    });
    const readerLease = manager.acquire({
      source: "reader",
      lowBatteryThreshold: 0.2,
      batteryComparison: "lte",
    });
    await flushMicrotasks();

    expect(manager.getSnapshot()).toMatchObject({
      leaseCount: 2,
      eligibleLeaseCount: 1,
      active: true,
    });

    loaderLease.release();
    await flushMicrotasks();

    expect(manager.getSnapshot()).toMatchObject({
      leaseCount: 1,
      eligibleLeaseCount: 0,
      active: false,
    });
    expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);

    readerLease.release();
    manager.dispose();
  });

  it("drops lock when hidden and re-acquires when visible if leases remain", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const lease = manager.acquire({ source: "loader" });
    await flushMicrotasks();
    expect(manager.getSnapshot().active).toBe(true);
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

    doc.setHidden(true);
    await flushMicrotasks();
    expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toMatchObject({
      active: false,
      hidden: true,
      systemBlocked: false,
    });

    doc.setHidden(false);
    await flushMicrotasks();
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot()).toMatchObject({
      active: true,
      hidden: false,
      systemBlocked: false,
    });

    lease.release();
    manager.dispose();
  });

  it("latches systemBlocked on unexpected visible release and NotAllowedError without looping, cleared by retry()", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const lease = manager.acquire({ source: "loader" });
    await flushMicrotasks();
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

    // Unexpected release while visible -> systemBlocked, no retry loop.
    wakeLock.sentinels[0]?.dispatchRelease();
    await flushMicrotasks();
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toMatchObject({
      active: false,
      systemBlocked: true,
      hasError: false,
    });

    // retry() rejects with NotAllowedError while visible -> stays systemBlocked, no loop.
    wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotAllowedError"));
    await manager.retry();
    await flushMicrotasks();
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot()).toMatchObject({
      active: false,
      systemBlocked: true,
      hasError: false,
    });

    // Subsequent retry() succeeds.
    await manager.retry();
    await flushMicrotasks();
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(3);
    expect(manager.getSnapshot()).toMatchObject({
      active: true,
      systemBlocked: false,
      hasError: false,
    });

    lease.release();
    manager.dispose();
  });

  it("handles NotAllowedError and AbortError while hidden without latching blocked/error, and NotSupportedError disables support", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    // Start visible, start request that rejects with NotAllowedError after hiding
    const deferredNotAllowed = createDeferred<WakeLockSentinelLike>();
    wakeLock.requestSpy.mockReturnValueOnce(deferredNotAllowed.promise);
    const lease = manager.acquire({ source: "loader" });
    doc.hidden = true;
    doc.visibilityState = "hidden";
    deferredNotAllowed.reject(createNamedError("NotAllowedError"));
    await flushMicrotasks();
    expect(manager.getSnapshot().systemBlocked).toBe(false);
    expect(manager.getSnapshot().hasError).toBe(false);

    // Request rejecting with AbortError while hidden does not set hasError
    const deferredAbort = createDeferred<WakeLockSentinelLike>();
    wakeLock.requestSpy.mockReturnValueOnce(deferredAbort.promise);
    doc.setHidden(false);
    doc.hidden = true;
    doc.visibilityState = "hidden";
    deferredAbort.reject(createNamedError("AbortError"));
    await flushMicrotasks();
    expect(manager.getSnapshot().systemBlocked).toBe(false);
    expect(manager.getSnapshot().hasError).toBe(false);

    // NotSupportedError marks supported = false
    wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotSupportedError"));
    doc.setHidden(false);
    await flushMicrotasks();
    expect(manager.getSnapshot().supported).toBe(false);
    expect(manager.getSnapshot().active).toBe(false);

    lease.release();
    manager.dispose();
  });

  it("treats already-released sentinel after resolve as systemBlocked when visible", async () => {
    const wakeLock = new MockWakeLock();
    const releasedSentinel = new MockWakeLockSentinel();
    releasedSentinel.released = true;
    wakeLock.requestSpy.mockResolvedValueOnce(releasedSentinel);
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const lease = manager.acquire({ source: "loader" });
    await flushMicrotasks();

    expect(manager.getSnapshot().active).toBe(false);
    expect(manager.getSnapshot().systemBlocked).toBe(true);
    expect(releasedSentinel.listenerCount).toBe(0);

    lease.release();
    manager.dispose();
  });

  it("sets hasError on unexpected errors without retrying in a loop", async () => {
    const wakeLock = new MockWakeLock();
    wakeLock.requestSpy.mockRejectedValueOnce(new Error("boom"));
    const doc = new MockDocument();
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery: null });

    const lease = manager.acquire({ source: "loader" });
    await flushMicrotasks();

    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toMatchObject({
      active: false,
      hasError: true,
      systemBlocked: false,
    });

    await manager.retry();
    await flushMicrotasks();
    expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot()).toMatchObject({
      active: true,
      hasError: false,
    });

    lease.release();
    manager.dispose();
  });

  it("keeps wake lock working when getBattery is missing, throws, or rejects", async () => {
    const wakeLock1 = new MockWakeLock();
    const manager1 = createWakeLockManager({
      wakeLock: wakeLock1,
      document: new MockDocument(),
      getBattery: () => Promise.reject(new Error("no battery")),
    });
    const lease1 = manager1.acquire({ source: "loader" });
    await flushMicrotasks();
    expect(manager1.getSnapshot()).toMatchObject({
      active: true,
      batterySupported: false,
      batteryLevel: null,
      batteryCharging: null,
    });
    lease1.release();
    manager1.dispose();

    const wakeLock2 = new MockWakeLock();
    const manager2 = createWakeLockManager({
      wakeLock: wakeLock2,
      document: new MockDocument(),
      getBattery: () => {
        throw new Error("sync throw");
      },
    });
    const lease2 = manager2.acquire({ source: "loader" });
    await flushMicrotasks();
    expect(manager2.getSnapshot()).toMatchObject({
      active: true,
      batterySupported: false,
    });
    lease2.release();
    manager2.dispose();
  });

  it("deduplicates identical snapshot emissions and only triggers observeBattery on subscribe when opted in", async () => {
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const battery = new MockBatteryManager(0.5, false);
    const getBattery = vi.fn(async () => battery);
    const manager = createWakeLockManager({ wakeLock, document: doc, getBattery });

    const snapshots: WakeLockManagerSnapshot[] = [];
    const passiveUnsub = manager.subscribe((snapshot) => snapshots.push(snapshot));
    await flushMicrotasks();
    expect(getBattery).toHaveBeenCalledTimes(0);

    const optInUnsub = manager.subscribe((snapshot) => snapshots.push(snapshot), {
      observeBattery: true,
    });
    await flushMicrotasks();

    expect(getBattery).toHaveBeenCalledTimes(1);
    const afterBatteryCount = snapshots.length;
    expect(afterBatteryCount).toBeGreaterThan(0);

    // Setting same level again should not emit a duplicate snapshot.
    battery.setLevel(0.5);
    await flushMicrotasks();
    expect(snapshots.length).toBe(afterBatteryCount);

    passiveUnsub();
    optInUnsub();
    manager.dispose();
  });

  it("allows retrying observeBattery after a transient rejection or synchronous throw", async () => {
    const wakeLock = new MockWakeLock();
    const battery = new MockBatteryManager(0.7, false);
    const getBattery = vi
      .fn<() => Promise<BatteryManagerLike>>()
      .mockRejectedValueOnce(new Error("transient reject"))
      .mockImplementationOnce(() => {
        throw new Error("transient sync throw");
      })
      .mockResolvedValueOnce(battery);

    const manager = createWakeLockManager({ wakeLock, document: new MockDocument(), getBattery });

    manager.observeBattery();
    await flushMicrotasks();
    expect(getBattery).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().batterySupported).toBe(false);

    manager.observeBattery();
    await flushMicrotasks();
    expect(getBattery).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot().batterySupported).toBe(false);

    manager.observeBattery();
    await flushMicrotasks();
    expect(getBattery).toHaveBeenCalledTimes(3);
    expect(manager.getSnapshot()).toMatchObject({
      batterySupported: true,
      batteryLevel: 0.7,
      batteryCharging: false,
    });

    manager.dispose();
  });

  it("resets the shared singleton reference when dispose() is called", () => {
    const first = getSharedWakeLockManager();
    expect(getSharedWakeLockManager()).toBe(first);
    first.dispose();
    const second = getSharedWakeLockManager();
    expect(second).not.toBe(first);
    second.dispose();
  });

  it("dispose() cleans up listeners, releases active sentinel, and guards pending getBattery", async () => {
    const batteryDeferred = createDeferred<BatteryManagerLike>();
    const wakeLock = new MockWakeLock();
    const doc = new MockDocument();
    const manager = createWakeLockManager({
      wakeLock,
      document: doc,
      getBattery: () => batteryDeferred.promise,
    });

    const lease = manager.acquire({ source: "loader" });
    await flushMicrotasks();
    expect(doc.listenerCount).toBe(1);
    expect(manager.getSnapshot().active).toBe(true);

    manager.dispose();
    expect(lease.released).toBe(true);
    expect(doc.listenerCount).toBe(0);
    expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);

    const lateBattery = new MockBatteryManager(0.5, false);
    batteryDeferred.resolve(lateBattery);
    await flushMicrotasks();
    expect(lateBattery.listenerCount).toBe(0);
  });
});
