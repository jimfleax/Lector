import { DEFAULT_IDLE_CAP_SECONDS } from "@lector/domain";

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

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

export function clampIdleTimeoutMinutes(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_IDLE_TIMEOUT_MINUTES;
  }
  return Math.max(MIN_IDLE_TIMEOUT_MINUTES, Math.min(MAX_IDLE_TIMEOUT_MINUTES, Math.round(value)));
}

export function readStoredScreenAwakePrefs(
  storage: Storage | null = getSafeStorage(),
): ScreenAwakePrefs {
  if (!storage) {
    return DEFAULT_SCREEN_AWAKE_PREFS;
  }
  try {
    const raw = storage.getItem(SCREEN_AWAKE_PREFS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SCREEN_AWAKE_PREFS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_SCREEN_AWAKE_PREFS;
    }
    const candidate = parsed as Record<string, unknown>;
    return {
      hasAsked: candidate.hasAsked === true,
      enabled: candidate.enabled === true,
      autoReleaseOnIdle: candidate.autoReleaseOnIdle !== false,
      idleTimeoutMinutes:
        typeof candidate.idleTimeoutMinutes === "number"
          ? clampIdleTimeoutMinutes(candidate.idleTimeoutMinutes)
          : DEFAULT_IDLE_TIMEOUT_MINUTES,
    };
  } catch {
    return DEFAULT_SCREEN_AWAKE_PREFS;
  }
}

export function writeStoredScreenAwakePrefs(
  prefs: ScreenAwakePrefs,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    const sanitized: ScreenAwakePrefs = {
      hasAsked: prefs.hasAsked === true,
      enabled: prefs.enabled === true,
      autoReleaseOnIdle: prefs.autoReleaseOnIdle !== false,
      idleTimeoutMinutes: clampIdleTimeoutMinutes(prefs.idleTimeoutMinutes),
    };
    storage.setItem(SCREEN_AWAKE_PREFS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}
