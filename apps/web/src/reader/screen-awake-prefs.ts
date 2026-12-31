import { DEFAULT_IDLE_CAP_SECONDS } from "@lector/domain";
import { createStoredPrefsStore, getSafeLocalStorage } from "../lib/storage.js";

export const SCREEN_AWAKE_PREFS_STORAGE_KEY = "lector:screen-awake-prefs:v1";
export const DEFAULT_IDLE_TIMEOUT_MINUTES = DEFAULT_IDLE_CAP_SECONDS / 60;
export const MIN_IDLE_TIMEOUT_MINUTES = 1;
export const MAX_IDLE_TIMEOUT_MINUTES = 60;
export const IDLE_TIMEOUT_PRESET_MINUTES = [1, 2, 5, 10, 15] as const;
export const DEFAULT_LOW_BATTERY_THRESHOLD = 0.2;

export interface ScreenAwakePrefs {
  readonly hasAsked: boolean;
  readonly enabled: boolean;
  readonly autoReleaseOnIdle: boolean;
  readonly idleTimeoutMinutes: number;
}

export const DEFAULT_SCREEN_AWAKE_PREFS: ScreenAwakePrefs = {
  hasAsked: false,
  enabled: false,
  autoReleaseOnIdle: true,
  idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
};

export function clampIdleTimeoutMinutes(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_IDLE_TIMEOUT_MINUTES;
  }
  return Math.max(MIN_IDLE_TIMEOUT_MINUTES, Math.min(MAX_IDLE_TIMEOUT_MINUTES, Math.round(value)));
}

function parseScreenAwakePrefs(candidate: Record<string, unknown>): ScreenAwakePrefs {
  return {
    hasAsked: candidate.hasAsked === true,
    enabled: candidate.enabled === true,
    autoReleaseOnIdle: candidate.autoReleaseOnIdle !== false,
    idleTimeoutMinutes:
      typeof candidate.idleTimeoutMinutes === "number"
        ? clampIdleTimeoutMinutes(candidate.idleTimeoutMinutes)
        : DEFAULT_IDLE_TIMEOUT_MINUTES,
  };
}

function sanitizeScreenAwakePrefs(prefs: ScreenAwakePrefs): ScreenAwakePrefs {
  return {
    hasAsked: prefs.hasAsked === true,
    enabled: prefs.enabled === true,
    autoReleaseOnIdle: prefs.autoReleaseOnIdle !== false,
    idleTimeoutMinutes: clampIdleTimeoutMinutes(prefs.idleTimeoutMinutes),
  };
}

function mergeScreenAwakePrefs(
  current: ScreenAwakePrefs,
  patch: Partial<ScreenAwakePrefs>,
): ScreenAwakePrefs {
  return {
    hasAsked: patch.hasAsked !== undefined ? patch.hasAsked === true : current.hasAsked,
    enabled: patch.enabled !== undefined ? patch.enabled === true : current.enabled,
    autoReleaseOnIdle:
      patch.autoReleaseOnIdle !== undefined
        ? patch.autoReleaseOnIdle !== false
        : current.autoReleaseOnIdle,
    idleTimeoutMinutes:
      patch.idleTimeoutMinutes !== undefined
        ? clampIdleTimeoutMinutes(patch.idleTimeoutMinutes)
        : current.idleTimeoutMinutes,
  };
}

const screenAwakePrefsStore = createStoredPrefsStore<ScreenAwakePrefs>({
  storageKey: SCREEN_AWAKE_PREFS_STORAGE_KEY,
  defaultPrefs: DEFAULT_SCREEN_AWAKE_PREFS,
  parse: parseScreenAwakePrefs,
  sanitize: sanitizeScreenAwakePrefs,
  merge: mergeScreenAwakePrefs,
});

export function readStoredScreenAwakePrefs(storage?: Storage | null): ScreenAwakePrefs {
  return screenAwakePrefsStore.read(storage);
}

export function writeStoredScreenAwakePrefs(
  prefs: ScreenAwakePrefs,
  storage: Storage | null = getSafeLocalStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(
      SCREEN_AWAKE_PREFS_STORAGE_KEY,
      JSON.stringify(sanitizeScreenAwakePrefs(prefs)),
    );
    return true;
  } catch {
    return false;
  }
}

export function subscribeScreenAwakePrefs(listener: (prefs: ScreenAwakePrefs) => void): () => void {
  return screenAwakePrefsStore.subscribe(listener);
}

export function updateStoredScreenAwakePrefs(
  patch: Partial<ScreenAwakePrefs>,
  storage?: Storage | null,
): ScreenAwakePrefs {
  return screenAwakePrefsStore.update(patch, storage);
}
