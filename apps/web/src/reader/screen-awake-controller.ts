import { DEFAULT_LOW_BATTERY_THRESHOLD } from "./screen-awake-prefs.js";

export type ScreenAwakeStatus = "unsupported" | "disabled" | "active" | "paused";

export type ScreenAwakePauseReason =
  "idle" | "hidden" | "low-battery" | "system-override" | "error" | null;

export interface WakeLockSentinelLike {
  readonly released: boolean;
  readonly type: string;
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
  removeEventListener(type: "release", listener: () => void): void;
}

export interface WakeLockLike {
  request(type: "screen"): Promise<WakeLockSentinelLike>;
}

export interface BatteryManagerLike {
  readonly level: number;
  readonly charging: boolean;
  addEventListener(type: "levelchange" | "chargingchange", listener: () => void): void;
  removeEventListener(type: "levelchange" | "chargingchange", listener: () => void): void;
}

export interface DocumentVisibilityLike {
  readonly hidden?: boolean;
  readonly visibilityState: DocumentVisibilityState | string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface ScreenAwakeEnvironment {
  readonly wakeLock?: WakeLockLike | null;
  readonly getBattery?: (() => Promise<BatteryManagerLike>) | null;
  readonly document?: DocumentVisibilityLike | null;
}

export interface ScreenAwakeControllerOptions {
  readonly enabled: boolean;
  readonly autoReleaseOnIdle: boolean;
  readonly isIdle: boolean;
  readonly lowBatteryThreshold?: number;
}

export interface ScreenAwakeSnapshot {
  readonly supported: boolean;
  readonly status: ScreenAwakeStatus;
  readonly pauseReason: ScreenAwakePauseReason;
  readonly batterySupported: boolean;
  readonly batteryLevel: number | null;
  readonly batteryCharging: boolean | null;
}

export interface ScreenAwakeController {
  start(): void;
  updateOptions(patch: Partial<ScreenAwakeControllerOptions>): void;
  retry(): Promise<void>;
  getSnapshot(): ScreenAwakeSnapshot;
  subscribe(listener: (snapshot: ScreenAwakeSnapshot) => void): () => void;
  dispose(): void;
}

interface ResolvedEnvironment {
  readonly wakeLock: WakeLockLike | null;
  readonly getBattery: (() => Promise<BatteryManagerLike>) | null;
  readonly document: DocumentVisibilityLike | null;
}

type NavigatorWithCapabilities = {
  readonly wakeLock?: unknown;
  readonly getBattery?: unknown;
};

function readGlobalEnvironment(): ResolvedEnvironment {
  let wakeLock: WakeLockLike | null = null;
  let getBattery: (() => Promise<BatteryManagerLike>) | null = null;
  let doc: DocumentVisibilityLike | null = null;

  try {
    if (typeof navigator !== "undefined") {
      const nav = navigator as unknown as NavigatorWithCapabilities;
      if (isWakeLockLike(nav.wakeLock)) {
        wakeLock = nav.wakeLock;
      }
      if (typeof nav.getBattery === "function") {
        const fn = nav.getBattery as () => Promise<BatteryManagerLike>;
        getBattery = () => fn.call(navigator);
      }
    }
  } catch {
    // Ignore restricted navigator property access.
  }

  try {
    if (typeof document !== "undefined") {
      doc = document;
    }
  } catch {
    // Ignore restricted document access.
  }

  return { wakeLock, getBattery, document: doc };
}

function isWakeLockLike(value: unknown): value is WakeLockLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "request" in value &&
    typeof (value as { request?: unknown }).request === "function"
  );
}

function resolveEnvironment(env?: ScreenAwakeEnvironment): ResolvedEnvironment {
  if (!env) {
    return readGlobalEnvironment();
  }
  return {
    wakeLock: isWakeLockLike(env.wakeLock) ? env.wakeLock : null,
    getBattery: typeof env.getBattery === "function" ? env.getBattery : null,
    document: env.document ?? null,
  };
}

export function isWakeLockSupported(env?: ScreenAwakeEnvironment): boolean {
  return resolveEnvironment(env).wakeLock !== null;
}

function normalizeUnitInterval(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(0, Math.min(1, value));
}

function normalizeThreshold(value: number | undefined): number {
  const normalized = normalizeUnitInterval(value);
  return normalized ?? DEFAULT_LOW_BATTERY_THRESHOLD;
}

function getErrorName(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "name" in error) {
    const name = (error as { name?: unknown }).name;
    return typeof name === "string" ? name : null;
  }
  return null;
}

function snapshotsEqual(a: ScreenAwakeSnapshot, b: ScreenAwakeSnapshot): boolean {
  return (
    a.supported === b.supported &&
    a.status === b.status &&
    a.pauseReason === b.pauseReason &&
    a.batterySupported === b.batterySupported &&
    a.batteryLevel === b.batteryLevel &&
    a.batteryCharging === b.batteryCharging
  );
}

export function createScreenAwakeController(
  initialOptions: ScreenAwakeControllerOptions,
  env?: ScreenAwakeEnvironment,
): ScreenAwakeController {
  const resolvedEnv = resolveEnvironment(env);
  const { wakeLock, getBattery: getBatteryFn, document: doc } = resolvedEnv;

  let enabled = initialOptions.enabled;
  let autoReleaseOnIdle = initialOptions.autoReleaseOnIdle;
  let isIdle = initialOptions.isIdle;
  let lowBatteryThreshold = normalizeThreshold(initialOptions.lowBatteryThreshold);

  let supported = wakeLock !== null;
  let started = false;
  let disposed = false;
  let systemBlocked = false;
  let lastError = false;

  let batteryObservationStarted = false;
  let batteryManager: BatteryManagerLike | null = null;
  let batterySupported = false;
  let batteryLevel: number | null = null;
  let batteryCharging: boolean | null = null;

  let activeSentinel: WakeLockSentinelLike | null = null;
  let activeReleaseListener: (() => void) | null = null;
  const appReleasedSentinels = new WeakSet<WakeLockSentinelLike>();

  let requestSeq = 0;
  let inFlightAcquire: Promise<void> | null = null;
  let inFlightSeq: number | null = null;

  const listeners = new Set<(snapshot: ScreenAwakeSnapshot) => void>();

  function isDocumentHidden(): boolean {
    if (!doc) {
      return false;
    }
    if (doc.hidden === true) {
      return true;
    }
    return doc.visibilityState !== "visible";
  }

  function isLowBattery(): boolean {
    return (
      batteryLevel !== null && batteryCharging === false && batteryLevel <= lowBatteryThreshold
    );
  }

  function shouldPauseForIdle(): boolean {
    return autoReleaseOnIdle && isIdle;
  }

  function computePauseReason(): ScreenAwakePauseReason {
    if (!supported || !enabled) {
      return null;
    }
    if (isDocumentHidden()) {
      return "hidden";
    }
    if (isLowBattery()) {
      return "low-battery";
    }
    if (shouldPauseForIdle()) {
      return "idle";
    }
    if (systemBlocked) {
      return "system-override";
    }
    if (lastError) {
      return "error";
    }
    return null;
  }

  function shouldHoldLock(): boolean {
    return (
      started &&
      !disposed &&
      supported &&
      enabled &&
      !isDocumentHidden() &&
      !isLowBattery() &&
      !shouldPauseForIdle() &&
      !systemBlocked &&
      !lastError
    );
  }

  function computeSnapshot(): ScreenAwakeSnapshot {
    let status: ScreenAwakeStatus;
    let pauseReason: ScreenAwakePauseReason = null;

    if (!supported) {
      status = "unsupported";
    } else if (!enabled) {
      status = "disabled";
    } else {
      pauseReason = computePauseReason();
      status = pauseReason === null && activeSentinel !== null ? "active" : "paused";
    }

    return {
      supported,
      status,
      pauseReason,
      batterySupported,
      batteryLevel,
      batteryCharging,
    };
  }

  let currentSnapshot = computeSnapshot();

  function emitSnapshot(): void {
    if (disposed) {
      return;
    }
    const next = computeSnapshot();
    if (snapshotsEqual(currentSnapshot, next)) {
      return;
    }
    currentSnapshot = next;
    for (const listener of [...listeners]) {
      listener(currentSnapshot);
    }
  }

  function releaseAppInitiated(sentinel: WakeLockSentinelLike): void {
    appReleasedSentinels.add(sentinel);
    try {
      void sentinel.release().catch(() => {});
    } catch {
      // Ignore synchronous release errors cleanly.
    }
  }

  function releaseActiveSentinel(): void {
    const sentinel = activeSentinel;
    const listener = activeReleaseListener;
    activeSentinel = null;
    activeReleaseListener = null;

    if (!sentinel) {
      return;
    }
    if (listener) {
      sentinel.removeEventListener("release", listener);
    }
    releaseAppInitiated(sentinel);
  }

  function cancelPendingAndRelease(): void {
    requestSeq += 1;
    inFlightAcquire = null;
    inFlightSeq = null;
    releaseActiveSentinel();
  }

  function handleAcquireError(error: unknown, seq: number): void {
    if (disposed || seq !== requestSeq) {
      return;
    }
    const name = getErrorName(error);
    if (name === "NotSupportedError") {
      supported = false;
      emitSnapshot();
      return;
    }
    if (name === "NotAllowedError") {
      if (!isDocumentHidden()) {
        systemBlocked = true;
      }
      emitSnapshot();
      return;
    }
    if (name === "AbortError" && isDocumentHidden()) {
      emitSnapshot();
      return;
    }
    lastError = true;
    emitSnapshot();
  }

  function acquire(): void {
    if (!wakeLock || !shouldHoldLock()) {
      return;
    }
    if (activeSentinel !== null) {
      emitSnapshot();
      return;
    }
    if (inFlightAcquire !== null && inFlightSeq === requestSeq) {
      return;
    }

    requestSeq += 1;
    const seq = requestSeq;
    inFlightSeq = seq;

    const promise = (async () => {
      try {
        const sentinel = await wakeLock.request("screen");
        if (disposed || seq !== requestSeq || !shouldHoldLock()) {
          releaseAppInitiated(sentinel);
          return;
        }
        if (sentinel.released) {
          if (!isDocumentHidden()) {
            systemBlocked = true;
          }
          emitSnapshot();
          return;
        }
        activeSentinel = sentinel;
        const onRelease = () => {
          if (disposed || appReleasedSentinels.has(sentinel) || sentinel !== activeSentinel) {
            return;
          }
          sentinel.removeEventListener("release", onRelease);
          if (activeReleaseListener === onRelease) {
            activeReleaseListener = null;
          }
          activeSentinel = null;
          requestSeq += 1;
          inFlightAcquire = null;
          inFlightSeq = null;
          if (isDocumentHidden()) {
            reconcile();
          } else {
            systemBlocked = true;
            emitSnapshot();
          }
        };
        activeReleaseListener = onRelease;
        sentinel.addEventListener("release", onRelease);
        emitSnapshot();
      } catch (error) {
        handleAcquireError(error, seq);
      } finally {
        if (inFlightSeq === seq) {
          inFlightAcquire = null;
          inFlightSeq = null;
        }
      }
    })();

    inFlightAcquire = promise;
    emitSnapshot();
  }

  function reconcile(): void {
    if (disposed) {
      return;
    }
    if (!shouldHoldLock()) {
      cancelPendingAndRelease();
      emitSnapshot();
      return;
    }
    acquire();
  }

  const handleVisibilityChange = (): void => {
    reconcile();
  };

  function syncBatteryState(manager: BatteryManagerLike, allowRecovery: boolean): void {
    const prevCharging = batteryCharging;
    batteryLevel = normalizeUnitInterval(manager.level);
    batteryCharging = typeof manager.charging === "boolean" ? manager.charging : null;

    if (allowRecovery && prevCharging === false && batteryCharging === true) {
      systemBlocked = false;
      lastError = false;
    }
    reconcile();
  }

  const handleBatteryLevelChange = (): void => {
    if (disposed || !batteryManager) {
      return;
    }
    syncBatteryState(batteryManager, false);
  };

  const handleBatteryChargingChange = (): void => {
    if (disposed || !batteryManager) {
      return;
    }
    syncBatteryState(batteryManager, true);
  };

  function startBatteryObservation(): void {
    if (batteryObservationStarted || !getBatteryFn) {
      return;
    }
    batteryObservationStarted = true;
    try {
      void getBatteryFn()
        .then((manager) => {
          if (disposed) {
            return;
          }
          batteryManager = manager;
          batterySupported = true;
          manager.addEventListener("levelchange", handleBatteryLevelChange);
          manager.addEventListener("chargingchange", handleBatteryChargingChange);
          syncBatteryState(manager, false);
        })
        .catch(() => {
          // Leave batterySupported false and keep wake lock working normally.
        });
    } catch {
      // Leave batterySupported false and keep wake lock working normally.
    }
  }

  function start(): void {
    if (disposed || started) {
      return;
    }
    started = true;
    doc?.addEventListener("visibilitychange", handleVisibilityChange);
    startBatteryObservation();
    reconcile();
  }

  function updateOptions(patch: Partial<ScreenAwakeControllerOptions>): void {
    if (disposed) {
      return;
    }
    const prevEnabled = enabled;
    if (patch.enabled !== undefined) {
      enabled = patch.enabled;
    }
    if (patch.autoReleaseOnIdle !== undefined) {
      autoReleaseOnIdle = patch.autoReleaseOnIdle;
    }
    if (patch.isIdle !== undefined) {
      isIdle = patch.isIdle;
    }
    if (patch.lowBatteryThreshold !== undefined) {
      lowBatteryThreshold = normalizeThreshold(patch.lowBatteryThreshold);
    }

    if (!prevEnabled && enabled) {
      systemBlocked = false;
      lastError = false;
    }

    reconcile();
  }

  async function retry(): Promise<void> {
    if (disposed) {
      return;
    }
    systemBlocked = false;
    lastError = false;
    if (!started) {
      emitSnapshot();
      return;
    }
    reconcile();
    if (inFlightAcquire) {
      await inFlightAcquire;
    }
  }

  function getSnapshot(): ScreenAwakeSnapshot {
    return currentSnapshot;
  }

  function subscribe(listener: (snapshot: ScreenAwakeSnapshot) => void): () => void {
    if (disposed) {
      return () => {};
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    requestSeq += 1;
    inFlightAcquire = null;
    inFlightSeq = null;

    doc?.removeEventListener("visibilitychange", handleVisibilityChange);

    if (batteryManager) {
      batteryManager.removeEventListener("levelchange", handleBatteryLevelChange);
      batteryManager.removeEventListener("chargingchange", handleBatteryChargingChange);
      batteryManager = null;
    }

    releaseActiveSentinel();
    listeners.clear();
  }

  return {
    start,
    updateOptions,
    retry,
    getSnapshot,
    subscribe,
    dispose,
  };
}
