import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_LOADER_LOW_BATTERY_THRESHOLD,
  DEFAULT_SCREEN_AWAKE_LOADER_PREFS,
  type ScreenAwakeLoaderPrefs,
  getScreenAwakeLoaderPrefsSnapshot,
  subscribeScreenAwakeLoaderPrefs,
  updateStoredScreenAwakeLoaderPrefs,
} from "./screen-awake-loader-prefs.js";
import { type WakeLockManagerSnapshot, getSharedWakeLockManager } from "./wake-lock-manager.js";

export interface UseScreenAwakeLoaderPrefsResult {
  readonly prefs: ScreenAwakeLoaderPrefs;
  readonly setKeepAwakeWhileLoading: (enabled: boolean) => void;
  readonly snapshot: WakeLockManagerSnapshot;
}

const getServerPrefsSnapshot = (): ScreenAwakeLoaderPrefs => DEFAULT_SCREEN_AWAKE_LOADER_PREFS;

function subscribeWakeLockSnapshot(listener: () => void): () => void {
  return getSharedWakeLockManager().subscribe(listener);
}

function getWakeLockSnapshot(): WakeLockManagerSnapshot {
  return getSharedWakeLockManager().getSnapshot();
}

export function useScreenAwakeLoaderPrefs(): UseScreenAwakeLoaderPrefsResult {
  const prefs = useSyncExternalStore(
    subscribeScreenAwakeLoaderPrefs,
    getScreenAwakeLoaderPrefsSnapshot,
    getServerPrefsSnapshot,
  );
  const snapshot = useSyncExternalStore(
    subscribeWakeLockSnapshot,
    getWakeLockSnapshot,
    getWakeLockSnapshot,
  );

  useEffect(() => {
    getSharedWakeLockManager().observeBattery();
  }, []);

  const setKeepAwakeWhileLoading = useCallback((enabled: boolean) => {
    updateStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: enabled });
  }, []);

  return {
    prefs,
    setKeepAwakeWhileLoading,
    snapshot,
  };
}

export function useLoaderWakeLock(active = true): void {
  const prefs = useSyncExternalStore(
    subscribeScreenAwakeLoaderPrefs,
    getScreenAwakeLoaderPrefsSnapshot,
    getServerPrefsSnapshot,
  );

  useEffect(() => {
    if (!active || !prefs.keepAwakeWhileLoading) {
      return;
    }
    const lease = getSharedWakeLockManager().acquire({
      source: "loader",
      lowBatteryThreshold: DEFAULT_LOADER_LOW_BATTERY_THRESHOLD,
      batteryComparison: "lt",
    });
    return () => {
      lease.release();
    };
  }, [active, prefs.keepAwakeWhileLoading]);
}
