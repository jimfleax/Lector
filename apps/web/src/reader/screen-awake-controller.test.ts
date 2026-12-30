import { describe, expect, it, vi } from "vitest";
import {
  type BatteryManagerLike,
  type DocumentVisibilityLike,
  type ScreenAwakeSnapshot,
  type WakeLockLike,
  type WakeLockSentinelLike,
  createScreenAwakeController,
} from "./screen-awake-controller.js";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

class MockWakeLockSentinel implements WakeLockSentinelLike {
  released = false;
  readonly type = "screen";
  readonly releaseSpy = vi.fn<() => Promise<void>>();
  private readonly listeners = new Set<() => void>();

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
      sentinel.releaseSpy.mockResolvedValue(undefined);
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

  setVisibility(state: DocumentVisibilityState, hidden?: boolean): void {
    this.visibilityState = state;
    this.hidden = hidden ?? state !== "visible";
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

describe("screen-awake-controller", () => {
  describe("feature detection and lifecycle", () => {
    it("reports unsupported when wakeLock is absent or malformed", async () => {
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock: null, getBattery: null, document: new MockDocument() },
      );

      expect(controller.getSnapshot()).toEqual({
        supported: false,
        status: "unsupported",
        pauseReason: null,
        batterySupported: false,
        batteryLevel: null,
        batteryCharging: null,
      });

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("unsupported");
      controller.dispose();
    });

    it("starts disabled when enabled is false and acquires once enabled", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const controller = createScreenAwakeController(
        { enabled: false, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );
      const snapshots: ScreenAwakeSnapshot[] = [];
      controller.subscribe((s) => snapshots.push(s));

      controller.start();
      controller.start(); // idempotent
      await flushMicrotasks();

      expect(doc.listenerCount).toBe(1);
      expect(wakeLock.requestSpy).not.toHaveBeenCalled();
      expect(controller.getSnapshot().status).toBe("disabled");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      controller.updateOptions({ enabled: true });
      await flushMicrotasks();

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);
      expect(wakeLock.requestSpy).toHaveBeenCalledWith("screen");
      expect(controller.getSnapshot()).toEqual({
        supported: true,
        status: "active",
        pauseReason: null,
        batterySupported: false,
        batteryLevel: null,
        batteryCharging: null,
      });
      expect(snapshots[snapshots.length - 1]?.status).toBe("active");

      controller.dispose();
    });

    it("avoids duplicate notifications when snapshot is unchanged and cleans up on unsubscribe/dispose", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const controller = createScreenAwakeController(
        { enabled: false, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );
      const listener = vi.fn<(s: ScreenAwakeSnapshot) => void>();
      const unsubscribe = controller.subscribe(listener);

      controller.start();
      controller.updateOptions({ enabled: false });
      controller.updateOptions({ isIdle: true });
      await flushMicrotasks();
      expect(listener).not.toHaveBeenCalled();

      controller.updateOptions({ enabled: true });
      await flushMicrotasks();
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();
      controller.updateOptions({ enabled: false });
      await flushMicrotasks();
      expect(listener).toHaveBeenCalledTimes(1);

      const postListener = vi.fn<(s: ScreenAwakeSnapshot) => void>();
      controller.subscribe(postListener);
      controller.dispose();
      controller.dispose(); // idempotent
      expect(doc.listenerCount).toBe(0);

      controller.updateOptions({ enabled: true });
      await flushMicrotasks();
      expect(postListener).not.toHaveBeenCalled();
    });

    it("releases active sentinel on dispose and ignores post-dispose events", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const battery = new MockBatteryManager(0.9, false);
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: async () => battery, document: doc },
      );

      controller.start();
      await flushMicrotasks();

      const sentinel = wakeLock.sentinels[0];
      expect(sentinel?.listenerCount).toBe(1);
      expect(battery.listenerCount).toBe(2);
      expect(doc.listenerCount).toBe(1);

      controller.dispose();
      expect(sentinel?.releaseSpy).toHaveBeenCalledTimes(1);
      expect(sentinel?.listenerCount).toBe(0);
      expect(battery.listenerCount).toBe(0);
      expect(doc.listenerCount).toBe(0);
    });
  });

  describe("app-initiated release vs hidden tab vs OS intervention", () => {
    it("does not treat app-initiated release as system-override even if release event fires synchronously", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const sentinel = new MockWakeLockSentinel();
      sentinel.releaseSpy.mockImplementation(async () => {
        sentinel.dispatchRelease();
      });
      wakeLock.requestSpy.mockResolvedValueOnce(sentinel);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");

      controller.updateOptions({ enabled: false });
      await flushMicrotasks();

      expect(sentinel.releaseSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().status).toBe("disabled");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      controller.dispose();
    });

    it("marks system-override and does not retry in a loop on unexpected visible release", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

      const sentinel = wakeLock.sentinels[0];
      sentinel?.dispatchRelease();
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("system-override");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

      // Visibility cycles must NOT retry when systemBlocked is latched.
      doc.setVisibility("hidden");
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      doc.setVisibility("visible");
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("system-override");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

      controller.dispose();
    });

    it("pauses as hidden without setting system-override on release while hidden, and re-acquires on visible", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();
      const firstSentinel = wakeLock.sentinels[0];
      expect(firstSentinel).toBeDefined();

      // Simulate browser releasing sentinel right before visibilitychange fires.
      doc.visibilityState = "hidden";
      doc.hidden = true;
      firstSentinel?.dispatchRelease();
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      doc.setVisibility("visible");
      await flushMicrotasks();

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().status).toBe("active");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      controller.dispose();
    });

    it("releases lock when visibilitychange hides document and respects doc.hidden flag", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();
      const firstSentinel = wakeLock.sentinels[0];

      doc.setVisibility("visible", true);
      await flushMicrotasks();

      expect(firstSentinel?.releaseSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      doc.setVisibility("visible", false);
      await flushMicrotasks();

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().status).toBe("active");

      controller.dispose();
    });
  });

  describe("request rejection handling and recovery", () => {
    it("treats NotAllowedError while hidden as hidden, not system-override", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      doc.hidden = true;
      doc.visibilityState = "hidden";

      const requestDeferred = createDeferred<WakeLockSentinelLike>();
      wakeLock.requestSpy.mockImplementationOnce(() => requestDeferred.promise);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      // Start while visible so request fires, then hide before rejection lands.
      doc.hidden = false;
      doc.visibilityState = "visible";
      controller.start();
      doc.visibilityState = "hidden";
      doc.hidden = true;
      requestDeferred.reject(createNamedError("NotAllowedError"));
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      // Returning visible re-acquires since systemBlocked was not set.
      doc.setVisibility("visible", false);
      await flushMicrotasks();

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().status).toBe("active");

      controller.dispose();
    });

    it("latches system-override on NotAllowedError while visible and clears via retry() or re-enable", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotAllowedError"));

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("system-override");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

      await controller.retry();
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().status).toBe("active");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      // Now test clearing via enabled false -> true transition.
      wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotAllowedError"));
      controller.updateOptions({ enabled: false });
      controller.updateOptions({ enabled: true });
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("system-override");

      controller.updateOptions({ enabled: false });
      controller.updateOptions({ enabled: true });
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      controller.dispose();
    });

    it("marks unsupported on NotSupportedError", async () => {
      const wakeLock = new MockWakeLock();
      wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotSupportedError"));
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: new MockDocument() },
      );

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot()).toEqual({
        supported: false,
        status: "unsupported",
        pauseReason: null,
        batterySupported: false,
        batteryLevel: null,
        batteryCharging: null,
      });

      controller.dispose();
    });

    it("handles AbortError while hidden as hidden without latching error", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const requestDeferred = createDeferred<WakeLockSentinelLike>();
      wakeLock.requestSpy.mockImplementationOnce(() => requestDeferred.promise);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      doc.visibilityState = "hidden";
      doc.hidden = true;
      requestDeferred.reject(createNamedError("AbortError"));
      await flushMicrotasks();

      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      doc.setVisibility("visible", false);
      await flushMicrotasks();

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().status).toBe("active");

      controller.dispose();
    });

    it("latches error on unknown rejection without retrying until retry() or re-enable", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      wakeLock.requestSpy.mockRejectedValueOnce(new Error("boom"));

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("error");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

      doc.setVisibility("hidden");
      doc.setVisibility("visible");
      await flushMicrotasks();
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().pauseReason).toBe("error");

      await controller.retry();
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().status).toBe("active");

      controller.dispose();
    });
  });

  describe("in-flight request race protection", () => {
    it("does not fire duplicate concurrent request('screen') calls", async () => {
      const wakeLock = new MockWakeLock();
      const requestDeferred = createDeferred<WakeLockSentinelLike>();
      wakeLock.requestSpy.mockImplementationOnce(() => requestDeferred.promise);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: new MockDocument() },
      );

      controller.start();
      controller.updateOptions({ isIdle: false });
      controller.updateOptions({ autoReleaseOnIdle: false });
      await flushMicrotasks();

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(1);

      requestDeferred.resolve(new MockWakeLockSentinel());
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("active");
      controller.dispose();
    });

    it("immediately releases a resolved sentinel if disabled while request was in flight", async () => {
      const wakeLock = new MockWakeLock();
      const requestDeferred = createDeferred<WakeLockSentinelLike>();
      wakeLock.requestSpy.mockImplementationOnce(() => requestDeferred.promise);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: new MockDocument() },
      );

      controller.start();
      controller.updateOptions({ enabled: false });

      const staleSentinel = new MockWakeLockSentinel();
      staleSentinel.releaseSpy.mockImplementation(async () => {
        staleSentinel.dispatchRelease();
      });
      requestDeferred.resolve(staleSentinel);
      await flushMicrotasks();

      expect(staleSentinel.releaseSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().status).toBe("disabled");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      controller.dispose();
    });

    it("handles disable then re-enable while a request is still in flight cleanly", async () => {
      const wakeLock = new MockWakeLock();
      const firstDeferred = createDeferred<WakeLockSentinelLike>();
      const secondDeferred = createDeferred<WakeLockSentinelLike>();
      wakeLock.requestSpy
        .mockImplementationOnce(() => firstDeferred.promise)
        .mockImplementationOnce(() => secondDeferred.promise);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: new MockDocument() },
      );

      controller.start();
      controller.updateOptions({ enabled: false });
      controller.updateOptions({ enabled: true });

      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);

      const firstSentinel = new MockWakeLockSentinel();
      firstSentinel.releaseSpy.mockResolvedValue(undefined);
      firstDeferred.resolve(firstSentinel);
      await flushMicrotasks();

      expect(firstSentinel.releaseSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().status).toBe("paused");

      const secondSentinel = new MockWakeLockSentinel();
      secondSentinel.releaseSpy.mockResolvedValue(undefined);
      secondDeferred.resolve(secondSentinel);
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("active");
      expect(secondSentinel.releaseSpy).not.toHaveBeenCalled();

      controller.dispose();
    });

    it("treats an already-released sentinel on resolve as system-override when visible or hidden when hidden", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const alreadyReleased = new MockWakeLockSentinel();
      alreadyReleased.released = true;
      wakeLock.requestSpy.mockResolvedValueOnce(alreadyReleased);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: doc },
      );

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("system-override");

      controller.dispose();
    });

    it("releases a resolved sentinel cleanly if dispose() ran while request was in flight", async () => {
      const wakeLock = new MockWakeLock();
      const requestDeferred = createDeferred<WakeLockSentinelLike>();
      wakeLock.requestSpy.mockImplementationOnce(() => requestDeferred.promise);

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: new MockDocument() },
      );

      controller.start();
      controller.dispose();

      const sentinel = new MockWakeLockSentinel();
      sentinel.releaseSpy.mockResolvedValue(undefined);
      requestDeferred.resolve(sentinel);
      await flushMicrotasks();

      expect(sentinel.releaseSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("Battery Status API", () => {
    it("keeps wake lock working normally when getBattery rejects", async () => {
      const wakeLock = new MockWakeLock();
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        {
          wakeLock,
          getBattery: async () => {
            throw new Error("denied");
          },
          document: new MockDocument(),
        },
      );

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot()).toEqual({
        supported: true,
        status: "active",
        pauseReason: null,
        batterySupported: false,
        batteryLevel: null,
        batteryCharging: null,
      });

      controller.dispose();
    });

    it("does not attach battery listeners if disposed before getBattery resolves", async () => {
      const batteryDeferred = createDeferred<BatteryManagerLike>();
      const battery = new MockBatteryManager(0.5, false);
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        {
          wakeLock: new MockWakeLock(),
          getBattery: () => batteryDeferred.promise,
          document: new MockDocument(),
        },
      );

      controller.start();
      controller.dispose();

      batteryDeferred.resolve(battery);
      await flushMicrotasks();

      expect(battery.listenerCount).toBe(0);
    });

    it("pauses on low battery when discharging, normalizes level, and recovers on level rise or charging", async () => {
      const wakeLock = new MockWakeLock();
      const battery = new MockBatteryManager(0.5, false);
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false, lowBatteryThreshold: 0.2 },
        {
          wakeLock,
          getBattery: async () => battery,
          document: new MockDocument(),
        },
      );

      controller.start();
      await flushMicrotasks();

      expect(controller.getSnapshot()).toEqual({
        supported: true,
        status: "active",
        pauseReason: null,
        batterySupported: true,
        batteryLevel: 0.5,
        batteryCharging: false,
      });

      battery.setLevel(0.2); // boundary <= threshold
      await flushMicrotasks();
      expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("low-battery");

      battery.setLevel(-0.5);
      await flushMicrotasks();
      expect(controller.getSnapshot().batteryLevel).toBe(0);

      battery.setLevel(1.4);
      await flushMicrotasks();
      expect(controller.getSnapshot().batteryLevel).toBe(1);
      expect(controller.getSnapshot().status).toBe("active");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);

      battery.setLevel(0.1);
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("low-battery");

      battery.setCharging(true);
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");
      expect(controller.getSnapshot().pauseReason).toBeNull();
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(3);

      controller.dispose();
    });

    it("clears system-override and error latches when charging transitions false -> true", async () => {
      const wakeLock = new MockWakeLock();
      const battery = new MockBatteryManager(0.8, false);
      wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotAllowedError"));

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        {
          wakeLock,
          getBattery: async () => battery,
          document: new MockDocument(),
        },
      );

      controller.start();
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("system-override");

      battery.setCharging(true);
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");
      expect(controller.getSnapshot().pauseReason).toBeNull();

      controller.dispose();
    });
  });

  describe("idle pause integration and pause reason priority", () => {
    it("releases on idle only when autoReleaseOnIdle is true and re-acquires when active again", async () => {
      const wakeLock = new MockWakeLock();
      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        { wakeLock, getBattery: null, document: new MockDocument() },
      );

      controller.start();
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");

      controller.updateOptions({ isIdle: true });
      await flushMicrotasks();
      expect(wakeLock.sentinels[0]?.releaseSpy).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().status).toBe("paused");
      expect(controller.getSnapshot().pauseReason).toBe("idle");

      controller.updateOptions({ autoReleaseOnIdle: false });
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(2);

      controller.updateOptions({ autoReleaseOnIdle: true });
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("idle");

      controller.updateOptions({ isIdle: false });
      await flushMicrotasks();
      expect(controller.getSnapshot().status).toBe("active");
      expect(wakeLock.requestSpy).toHaveBeenCalledTimes(3);

      controller.dispose();
    });

    it("enforces priority: hidden > low-battery > idle > system-override > error", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const battery = new MockBatteryManager(0.1, false);
      const batteryDeferred = createDeferred<BatteryManagerLike>();
      wakeLock.requestSpy.mockRejectedValueOnce(createNamedError("NotAllowedError"));

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        {
          wakeLock,
          getBattery: () => batteryDeferred.promise,
          document: doc,
        },
      );

      // First trigger system-override before battery resolves.
      controller.start();
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("system-override");

      // Now idle pauses over system-override.
      controller.updateOptions({ isIdle: true });
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("idle");

      // Battery resolves at 0.1 discharging, which takes precedence over idle.
      batteryDeferred.resolve(battery);
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("low-battery");

      // Hidden takes precedence over low-battery.
      doc.setVisibility("hidden");
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      // Unwinding step by step reveals the next priority.
      doc.setVisibility("visible");
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("low-battery");

      battery.setLevel(0.8);
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("idle");

      controller.updateOptions({ isIdle: false });
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("system-override");

      controller.dispose();
    });

    it("enforces priority: idle > error and low-battery > error and hidden > error", async () => {
      const wakeLock = new MockWakeLock();
      const doc = new MockDocument();
      const battery = new MockBatteryManager(0.1, false);
      const batteryDeferred = createDeferred<BatteryManagerLike>();
      wakeLock.requestSpy.mockRejectedValueOnce(new Error("boom"));

      const controller = createScreenAwakeController(
        { enabled: true, autoReleaseOnIdle: true, isIdle: false },
        {
          wakeLock,
          getBattery: () => batteryDeferred.promise,
          document: doc,
        },
      );

      controller.start();
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("error");

      controller.updateOptions({ isIdle: true });
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("idle");

      batteryDeferred.resolve(battery);
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("low-battery");

      doc.setVisibility("hidden");
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("hidden");

      doc.setVisibility("visible");
      battery.setLevel(0.9);
      controller.updateOptions({ isIdle: false });
      await flushMicrotasks();
      expect(controller.getSnapshot().pauseReason).toBe("error");

      controller.dispose();
    });
  });
});
