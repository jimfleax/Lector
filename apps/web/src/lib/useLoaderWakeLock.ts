import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_LOADER_LOW_BATTERY_THRESHOLD,
  type ScreenAwakeLoaderPrefs,
  readStoredScreenAwakeLoaderPrefs,
  subscribeScreenAwakeLoaderPrefs,
  updateStoredScreenAwakeLoaderPrefs,
} from "./screen-awake-loader-prefs.js";
import { type WakeLockManagerSnapshot, getSharedWakeLockManager } from "./wake-lock-manager.js";

export interface UseScreenAwakeLoaderPrefsResult {
  readonly prefs: ScreenAwakeLoaderPrefs;
  readonly setKeepAwakeWhileLoading: (enabled: boolean) => void;
  readonly snapshot: WakeLockManagerSnapshot;
}

export function useScreenAwakeLoaderPrefs(): UseScreenAwakeLoaderPrefsResult {
  const [prefs, setPrefs] = useState<ScreenAwakeLoaderPrefs>(() =>
    readStoredScreenAwakeLoaderPrefs(),
  );
  const [snapshot, setSnapshot] = useState<WakeLockManagerSnapshot>(() =>
    getSharedWakeLockManager().getSnapshot(),
  );

  useEffect(() => {
    const manager = getSharedWakeLockManager();
    const unsubscribePrefs = subscribeScreenAwakeLoaderPrefs(setPrefs);
    const unsubscribeSnapshot = manager.subscribe(setSnapshot);
    manager.observeBattery();
    setSnapshot(manager.getSnapshot());
    setPrefs((prev) => {
      const next = readStoredScreenAwakeLoaderPrefs();
      return prev.keepAwakeWhileLoading === next.keepAwakeWhileLoading ? prev : next;
    });

    return () => {
      unsubscribePrefs();
      unsubscribeSnapshot();
    };
  }, []);

  const setKeepAwakeWhileLoading = useCallback((enabled: boolean) => {
    const next = updateStoredScreenAwakeLoaderPrefs({ keepAwakeWhileLoading: enabled });
    setPrefs(next);
  }, []);

  return {
    prefs,
    setKeepAwakeWhileLoading,
    snapshot,
  };
}

export function useLoaderWakeLock(active = true): void {
  const [prefs, setPrefs] = useState<ScreenAwakeLoaderPrefs>(() =>
    readStoredScreenAwakeLoaderPrefs(),
  );

  useEffect(() => {
    const unsubscribe = subscribeScreenAwakeLoaderPrefs(setPrefs);
    setPrefs((prev) => {
      const next = readStoredScreenAwakeLoaderPrefs();
      return prev.keepAwakeWhileLoading === next.keepAwakeWhileLoading ? prev : next;
    });
    return unsubscribe;
  }, []);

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
