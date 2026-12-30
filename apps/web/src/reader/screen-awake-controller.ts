import {
  type DocumentVisibilityLike,
  type ScreenAwakeEnvironment,
  type WakeLockLease,
  type WakeLockManagerSnapshot,
  createWakeLockManager,
  getSharedWakeLockManager,
} from "@/lib/wake-lock-manager.js";
import { DEFAULT_LOW_BATTERY_THRESHOLD } from "./screen-awake-prefs.js";

export {
  type BatteryManagerLike,
  type DocumentVisibilityLike,
  type ScreenAwakeEnvironment,
  type WakeLockLike,
  type WakeLockSentinelLike,
  isWakeLockSupported,
} from "@/lib/wake-lock-manager.js";

export type ScreenAwakeStatus = "unsupported" | "disabled" | "active" | "paused";

export type ScreenAwakePauseReason =
  "idle" | "hidden" | "low-battery" | "system-override" | "error" | null;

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

function normalizeThreshold(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_LOW_BATTERY_THRESHOLD;
  }
  return Math.max(0, Math.min(1, value));
}

function readDocumentHidden(doc: DocumentVisibilityLike | null): boolean {
  if (!doc) {
    return false;
  }
  if (doc.hidden === true) {
    return true;
  }
  return doc.visibilityState !== "visible";
}

function getGlobalDocument(): DocumentVisibilityLike | null {
  try {
    return typeof document !== "undefined" ? document : null;
  } catch {
    return null;
  }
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
  const ownsManager = env !== undefined;
  const manager = ownsManager ? createWakeLockManager(env) : getSharedWakeLockManager();
  const doc = ownsManager ? (env.document ?? null) : getGlobalDocument();

  let enabled = initialOptions.enabled;
  let autoReleaseOnIdle = initialOptions.autoReleaseOnIdle;
  let isIdle = initialOptions.isIdle;
  let lowBatteryThreshold = normalizeThreshold(initialOptions.lowBatteryThreshold);

  let started = false;
  let disposed = false;

  let activeLease: WakeLockLease | null = null;
  let activeLeaseThreshold: number | null = null;
  let unsubscribeManager: (() => void) | null = null;
  let fallbackVisibilityAttached = false;

  const listeners = new Set<(snapshot: ScreenAwakeSnapshot) => void>();

  function isLowBattery(managerSnap: WakeLockManagerSnapshot): boolean {
    return (
      managerSnap.batteryLevel !== null &&
      managerSnap.batteryCharging === false &&
      managerSnap.batteryLevel <= lowBatteryThreshold
    );
  }

  function shouldPauseForIdle(): boolean {
    return autoReleaseOnIdle && isIdle;
  }

  function shouldHoldLease(): boolean {
    return started && !disposed && enabled && !shouldPauseForIdle();
  }

  function isDocumentHidden(managerSnap: WakeLockManagerSnapshot): boolean {
    return activeLease !== null ? managerSnap.hidden : readDocumentHidden(doc);
  }

  function computeSnapshot(): ScreenAwakeSnapshot {
    const managerSnap = manager.getSnapshot();
    let status: ScreenAwakeStatus;
    let pauseReason: ScreenAwakePauseReason = null;

    if (!managerSnap.supported) {
      status = "unsupported";
    } else if (!enabled) {
      status = "disabled";
    } else {
      if (isDocumentHidden(managerSnap)) {
        pauseReason = "hidden";
      } else if (isLowBattery(managerSnap)) {
        pauseReason = "low-battery";
      } else if (shouldPauseForIdle()) {
        pauseReason = "idle";
      } else if (managerSnap.systemBlocked) {
        pauseReason = "system-override";
      } else if (managerSnap.hasError) {
        pauseReason = "error";
      }
      status = pauseReason === null && managerSnap.active ? "active" : "paused";
    }

    return {
      supported: managerSnap.supported,
      status,
      pauseReason,
      batterySupported: managerSnap.batterySupported,
      batteryLevel: managerSnap.batteryLevel,
      batteryCharging: managerSnap.batteryCharging,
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

  const handleFallbackVisibilityChange = (): void => {
    emitSnapshot();
  };

  // Used only for private test managers while no lease is held (since WakeLockManager
  // attaches its own visibilitychange listener strictly while leases.size > 0).
  // In production we share the singleton manager with zero extra document listeners.
  function attachFallbackVisibilityListener(): void {
    if (!ownsManager || fallbackVisibilityAttached || !doc || disposed) {
      return;
    }
    doc.addEventListener("visibilitychange", handleFallbackVisibilityChange);
    fallbackVisibilityAttached = true;
  }

  function detachFallbackVisibilityListener(): void {
    if (!fallbackVisibilityAttached || !doc) {
      return;
    }
    doc.removeEventListener("visibilitychange", handleFallbackVisibilityChange);
    fallbackVisibilityAttached = false;
  }

  function releaseLease(): void {
    const lease = activeLease;
    activeLease = null;
    activeLeaseThreshold = null;
    lease?.release();
  }

  function syncLease(): void {
    if (disposed) {
      return;
    }
    if (!shouldHoldLease()) {
      releaseLease();
      if (started && ownsManager) {
        attachFallbackVisibilityListener();
      }
      return;
    }
    detachFallbackVisibilityListener();
    if (activeLease !== null && activeLeaseThreshold === lowBatteryThreshold) {
      return;
    }
    const previousLease = activeLease;
    activeLeaseThreshold = lowBatteryThreshold;
    activeLease = manager.acquire({
      source: "reader",
      lowBatteryThreshold,
      batteryComparison: "lte",
    });
    previousLease?.release();
  }

  function start(): void {
    if (disposed || started) {
      return;
    }
    started = true;
    unsubscribeManager = manager.subscribe(() => {
      emitSnapshot();
    });
    manager.observeBattery();
    syncLease();
    emitSnapshot();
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

    syncLease();

    if (!prevEnabled && enabled && started) {
      void manager.retry();
    }

    emitSnapshot();
  }

  async function retry(): Promise<void> {
    if (disposed) {
      return;
    }
    if (!started) {
      emitSnapshot();
      return;
    }
    syncLease();
    await manager.retry();
    emitSnapshot();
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
    detachFallbackVisibilityListener();
    unsubscribeManager?.();
    unsubscribeManager = null;
    releaseLease();
    if (ownsManager) {
      manager.dispose();
    }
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
