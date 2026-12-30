import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ScreenAwakeController,
  type ScreenAwakeSnapshot,
  createScreenAwakeController,
  isWakeLockSupported,
} from "./screen-awake-controller.js";
import {
  DEFAULT_LOW_BATTERY_THRESHOLD,
  type ScreenAwakePrefs,
  readStoredScreenAwakePrefs,
  subscribeScreenAwakePrefs,
  updateStoredScreenAwakePrefs,
} from "./screen-awake-prefs.js";

export interface UseScreenAwakeOptions {
  readonly isIdle: boolean;
  readonly lowBatteryThreshold?: number | undefined;
}

export interface UseScreenAwakeResult {
  readonly prefs: ScreenAwakePrefs;
  readonly snapshot: ScreenAwakeSnapshot;
  readonly idleTimeoutMs: number;
  readonly respondToPrompt: (enabled: boolean) => void;
  readonly setEnabled: (enabled: boolean) => void;
  readonly setAutoReleaseOnIdle: (enabled: boolean) => void;
  readonly setIdleTimeoutMinutes: (minutes: number) => void;
  readonly retry: () => Promise<void>;
}

function prefsEqual(a: ScreenAwakePrefs, b: ScreenAwakePrefs): boolean {
  return (
    a.hasAsked === b.hasAsked &&
    a.enabled === b.enabled &&
    a.autoReleaseOnIdle === b.autoReleaseOnIdle &&
    a.idleTimeoutMinutes === b.idleTimeoutMinutes
  );
}

function createInitialSnapshot(enabled: boolean): ScreenAwakeSnapshot {
  const supported = isWakeLockSupported();
  return {
    supported,
    status: supported ? (enabled ? "paused" : "disabled") : "unsupported",
    pauseReason: null,
    batterySupported: false,
    batteryLevel: null,
    batteryCharging: null,
  };
}

export function useScreenAwake({
  isIdle,
  lowBatteryThreshold,
}: UseScreenAwakeOptions): UseScreenAwakeResult {
  const [prefs, setPrefs] = useState<ScreenAwakePrefs>(() => readStoredScreenAwakePrefs());
  const [snapshot, setSnapshot] = useState<ScreenAwakeSnapshot>(() =>
    createInitialSnapshot(prefs.enabled),
  );

  const controllerRef = useRef<ScreenAwakeController | null>(null);
  const initialThreshold = lowBatteryThreshold ?? DEFAULT_LOW_BATTERY_THRESHOLD;
  const lastAppliedOptionsRef = useRef({
    enabled: prefs.enabled,
    autoReleaseOnIdle: prefs.autoReleaseOnIdle,
    isIdle,
    lowBatteryThreshold: initialThreshold,
  });
  const latestOptionsRef = useRef(lastAppliedOptionsRef.current);

  latestOptionsRef.current = {
    enabled: prefs.enabled,
    autoReleaseOnIdle: prefs.autoReleaseOnIdle,
    isIdle,
    lowBatteryThreshold: initialThreshold,
  };

  useEffect(() => {
    const syncPrefs = (next: ScreenAwakePrefs) => {
      setPrefs((prev) => (prefsEqual(prev, next) ? prev : next));
    };
    return subscribeScreenAwakePrefs(syncPrefs);
  }, []);

  useEffect(() => {
    const controller = createScreenAwakeController(latestOptionsRef.current);
    controllerRef.current = controller;
    lastAppliedOptionsRef.current = { ...latestOptionsRef.current };
    const unsubscribe = controller.subscribe(setSnapshot);
    controller.start();
    setSnapshot(controller.getSnapshot());
    return () => {
      unsubscribe();
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) {
      return;
    }
    const next = {
      enabled: prefs.enabled,
      autoReleaseOnIdle: prefs.autoReleaseOnIdle,
      isIdle,
      lowBatteryThreshold: initialThreshold,
    };
    const prev = lastAppliedOptionsRef.current;
    if (
      prev.enabled === next.enabled &&
      prev.autoReleaseOnIdle === next.autoReleaseOnIdle &&
      prev.isIdle === next.isIdle &&
      prev.lowBatteryThreshold === next.lowBatteryThreshold
    ) {
      return;
    }
    lastAppliedOptionsRef.current = next;
    controller.updateOptions(next);
  }, [prefs.enabled, prefs.autoReleaseOnIdle, isIdle, initialThreshold]);

  const respondToPrompt = useCallback((enabled: boolean) => {
    const next = updateStoredScreenAwakePrefs({ hasAsked: true, enabled });
    setPrefs(next);
    lastAppliedOptionsRef.current = { ...lastAppliedOptionsRef.current, enabled: next.enabled };
    // Trigger synchronously inside the click handler to preserve Safari iOS user gesture activation.
    controllerRef.current?.updateOptions({ enabled: next.enabled });
  }, []);

  const setEnabled = useCallback((enabled: boolean) => {
    const next = updateStoredScreenAwakePrefs({ enabled });
    setPrefs(next);
    lastAppliedOptionsRef.current = { ...lastAppliedOptionsRef.current, enabled: next.enabled };
    // Trigger synchronously inside the click handler to preserve Safari iOS user gesture activation.
    controllerRef.current?.updateOptions({ enabled: next.enabled });
  }, []);

  const setAutoReleaseOnIdle = useCallback((enabled: boolean) => {
    const next = updateStoredScreenAwakePrefs({ autoReleaseOnIdle: enabled });
    setPrefs(next);
    lastAppliedOptionsRef.current = {
      ...lastAppliedOptionsRef.current,
      autoReleaseOnIdle: next.autoReleaseOnIdle,
    };
    // Trigger synchronously inside the click handler to preserve Safari iOS user gesture activation.
    controllerRef.current?.updateOptions({ autoReleaseOnIdle: next.autoReleaseOnIdle });
  }, []);

  const setIdleTimeoutMinutes = useCallback((minutes: number) => {
    const next = updateStoredScreenAwakePrefs({ idleTimeoutMinutes: minutes });
    setPrefs(next);
  }, []);

  const retry = useCallback(async (): Promise<void> => {
    if (!controllerRef.current) {
      return;
    }
    await controllerRef.current.retry();
  }, []);

  return {
    prefs,
    snapshot,
    idleTimeoutMs: prefs.idleTimeoutMinutes * 60_000,
    respondToPrompt,
    setEnabled,
    setAutoReleaseOnIdle,
    setIdleTimeoutMinutes,
    retry,
  };
}
