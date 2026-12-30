export type BatteryThresholdComparison = "lt" | "lte";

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
  readonly wakeLock?: WakeLockLike | null | undefined;
  readonly getBattery?: (() => Promise<BatteryManagerLike>) | null | undefined;
  readonly document?: DocumentVisibilityLike | null | undefined;
}

export interface WakeLockLeaseOptions {
  /** Threshold in [0, 1]. Default 0.2. */
  readonly lowBatteryThreshold?: number | undefined;
  /**
   * "lt": battery is considered low when unplugged and level < threshold (loader: off below 20%).
   * "lte": battery is considered low when unplugged and level <= threshold (reader).
   */
  readonly batteryComparison?: BatteryThresholdComparison | undefined;
  /** Optional tag for diagnostics. */
  readonly source?: "loader" | "reader" | undefined;
}

export interface WakeLockLease {
  readonly released: boolean;
  release(): void;
}

export interface WakeLockManagerSnapshot {
  readonly supported: boolean;
  readonly active: boolean;
  readonly leaseCount: number;
  readonly eligibleLeaseCount: number;
  readonly hidden: boolean;
  readonly systemBlocked: boolean;
  readonly hasError: boolean;
  readonly batterySupported: boolean;
  readonly batteryLevel: number | null;
  readonly batteryCharging: boolean | null;
}

export interface WakeLockSubscribeOptions {
  /** Trigger `observeBattery()` on subscribe. Defaults to `false`. */
  readonly observeBattery?: boolean;
}

export interface WakeLockManager {
  acquire(options?: WakeLockLeaseOptions): WakeLockLease;
  observeBattery(): void;
  retry(): Promise<void>;
  getSnapshot(): WakeLockManagerSnapshot;
  subscribe(
    listener: (snapshot: WakeLockManagerSnapshot) => void,
    options?: WakeLockSubscribeOptions,
  ): () => void;
  dispose(): void;
}

interface ResolvedEnvironment {
  readonly wakeLock: WakeLockLike | null;
  readonly getBattery: (() => Promise<BatteryManagerLike>) | null;
  readonly document: DocumentVisibilityLike | null;
}

interface ResolvedLease {
  readonly lowBatteryThreshold: number;
  readonly batteryComparison: BatteryThresholdComparison;
  readonly source: "loader" | "reader" | undefined;
}

type NavigatorWithCapabilities = {
  readonly wakeLock?: unknown;
  readonly getBattery?: unknown;
};

const DEFAULT_LOW_BATTERY_THRESHOLD = 0.2;

function isWakeLockLike(value: unknown): value is WakeLockLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "request" in value &&
    typeof (value as { request?: unknown }).request === "function"
  );
}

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

function snapshotsEqual(a: WakeLockManagerSnapshot, b: WakeLockManagerSnapshot): boolean {
  return (
    a.supported === b.supported &&
    a.active === b.active &&
    a.leaseCount === b.leaseCount &&
    a.eligibleLeaseCount === b.eligibleLeaseCount &&
    a.hidden === b.hidden &&
    a.systemBlocked === b.systemBlocked &&
    a.hasError === b.hasError &&
    a.batterySupported === b.batterySupported &&
    a.batteryLevel === b.batteryLevel &&
    a.batteryCharging === b.batteryCharging
  );
}

export function isWakeLockSupported(env?: ScreenAwakeEnvironment): boolean {
  return resolveEnvironment(env).wakeLock !== null;
}

export function createWakeLockManager(env?: ScreenAwakeEnvironment): WakeLockManager {
  const resolvedEnv = resolveEnvironment(env);
  const { wakeLock, getBattery: getBatteryFn, document: doc } = resolvedEnv;

  let supported = wakeLock !== null;
  let disposed = false;
  let systemBlocked = false;
  let hasError = false;

  let visibilityListenerAttached = false;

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

  const leases = new Map<symbol, ResolvedLease>();
  const listeners = new Set<(snapshot: WakeLockManagerSnapshot) => void>();

  function isDocumentHidden(): boolean {
    if (!doc) {
      return false;
    }
    if (doc.hidden === true) {
      return true;
    }
    return doc.visibilityState !== "visible";
  }

  function isBatteryLowForLease(lease: ResolvedLease): boolean {
    if (batteryLevel === null || batteryCharging !== false) {
      return false;
    }
    if (lease.batteryComparison === "lte") {
      return batteryLevel <= lease.lowBatteryThreshold;
    }
    return batteryLevel < lease.lowBatteryThreshold;
  }

  function countEligibleLeases(): number {
    let count = 0;
    for (const lease of leases.values()) {
      if (!isBatteryLowForLease(lease)) {
        count += 1;
      }
    }
    return count;
  }

  function shouldHoldLock(): boolean {
    return (
      !disposed &&
      supported &&
      countEligibleLeases() > 0 &&
      !isDocumentHidden() &&
      !systemBlocked &&
      !hasError
    );
  }

  function computeSnapshot(): WakeLockManagerSnapshot {
    return {
      supported,
      active: activeSentinel !== null,
      leaseCount: leases.size,
      eligibleLeaseCount: countEligibleLeases(),
      hidden: isDocumentHidden(),
      systemBlocked,
      hasError,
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
    hasError = true;
    emitSnapshot();
  }

  function requestWakeLock(): void {
    if (!wakeLock || !shouldHoldLock()) {
      return;
    }
    if (activeSentinel !== null) {
      emitSnapshot();
      return;
    }
    if (inFlightAcquire !== null && inFlightSeq === requestSeq) {
      emitSnapshot();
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
    requestWakeLock();
  }

  const handleVisibilityChange = (): void => {
    reconcile();
  };

  function attachVisibilityListener(): void {
    if (visibilityListenerAttached || !doc) {
      return;
    }
    doc.addEventListener("visibilitychange", handleVisibilityChange);
    visibilityListenerAttached = true;
  }

  function detachVisibilityListener(): void {
    if (!visibilityListenerAttached || !doc) {
      return;
    }
    doc.removeEventListener("visibilitychange", handleVisibilityChange);
    visibilityListenerAttached = false;
  }

  function syncBatteryState(manager: BatteryManagerLike, allowRecovery: boolean): void {
    const prevCharging = batteryCharging;
    batteryLevel = normalizeUnitInterval(manager.level);
    batteryCharging = typeof manager.charging === "boolean" ? manager.charging : null;

    if (allowRecovery && prevCharging === false && batteryCharging === true) {
      systemBlocked = false;
      hasError = false;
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

  function observeBattery(): void {
    if (disposed || batteryObservationStarted || !getBatteryFn) {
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
          // Allow a subsequent explicit observeBattery()/acquire() call to retry.
          if (!disposed) {
            batteryObservationStarted = false;
          }
          // Leave batterySupported false and keep wake lock working normally.
        });
    } catch {
      if (!disposed) {
        batteryObservationStarted = false;
      }
      // Leave batterySupported false and keep wake lock working normally.
    }
  }

  function acquire(options?: WakeLockLeaseOptions): WakeLockLease {
    if (disposed) {
      return {
        get released() {
          return true;
        },
        release() {},
      };
    }

    const token = Symbol("wake-lock-lease");
    const resolvedLease: ResolvedLease = {
      lowBatteryThreshold: normalizeThreshold(options?.lowBatteryThreshold),
      batteryComparison: options?.batteryComparison === "lte" ? "lte" : "lt",
      source: options?.source,
    };

    if (leases.size === 0) {
      attachVisibilityListener();
    }
    leases.set(token, resolvedLease);
    observeBattery();
    reconcile();

    return {
      get released() {
        return disposed || !leases.has(token);
      },
      release() {
        if (disposed || !leases.delete(token)) {
          return;
        }
        if (leases.size === 0) {
          detachVisibilityListener();
        }
        reconcile();
      },
    };
  }

  async function retry(): Promise<void> {
    if (disposed) {
      return;
    }
    systemBlocked = false;
    hasError = false;
    reconcile();
    if (inFlightAcquire) {
      await inFlightAcquire;
    }
  }

  function getSnapshot(): WakeLockManagerSnapshot {
    return currentSnapshot;
  }

  function subscribe(
    listener: (snapshot: WakeLockManagerSnapshot) => void,
    options?: WakeLockSubscribeOptions,
  ): () => void {
    if (disposed) {
      return () => {};
    }
    listeners.add(listener);
    if (options?.observeBattery) {
      observeBattery();
    }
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

    detachVisibilityListener();

    if (batteryManager) {
      batteryManager.removeEventListener("levelchange", handleBatteryLevelChange);
      batteryManager.removeEventListener("chargingchange", handleBatteryChargingChange);
      batteryManager = null;
    }

    releaseActiveSentinel();
    leases.clear();
    listeners.clear();
    if (sharedWakeLockManager === manager) {
      sharedWakeLockManager = null;
    }
  }

  const manager: WakeLockManager = {
    acquire,
    observeBattery,
    retry,
    getSnapshot,
    subscribe,
    dispose,
  };
  return manager;
}

let sharedWakeLockManager: WakeLockManager | null = null;

export function getSharedWakeLockManager(): WakeLockManager {
  if (!sharedWakeLockManager) {
    sharedWakeLockManager = createWakeLockManager();
  }
  return sharedWakeLockManager;
}
