import { DEFAULT_IDLE_CAP_SECONDS } from "@lector/domain";
import { getSafeLocalStorage } from "./reader-ui-constants.js";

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

type ScreenAwakePrefsListener = (prefs: ScreenAwakePrefs) => void;

const listeners = new Set<ScreenAwakePrefsListener>();
let storageListenerAttached = false;

function notifyListeners(prefs: ScreenAwakePrefs): void {
  for (const listener of [...listeners]) {
    listener(prefs);
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.storageArea !== undefined && event.storageArea !== null) {
    const storage = getSafeLocalStorage();
    if (storage && event.storageArea !== storage) {
      return;
    }
  }
  if (event.key !== null && event.key !== SCREEN_AWAKE_PREFS_STORAGE_KEY) {
    return;
  }
  notifyListeners(readStoredScreenAwakePrefs());
}

function attachStorageListener(): void {
  if (
    storageListenerAttached ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  ) {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

function detachStorageListener(): void {
  if (
    !storageListenerAttached ||
    typeof window === "undefined" ||
    typeof window.removeEventListener !== "function"
  ) {
    return;
  }
  window.removeEventListener("storage", handleStorageEvent);
  storageListenerAttached = false;
}

export function clampIdleTimeoutMinutes(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_IDLE_TIMEOUT_MINUTES;
  }
  return Math.max(MIN_IDLE_TIMEOUT_MINUTES, Math.min(MAX_IDLE_TIMEOUT_MINUTES, Math.round(value)));
}

export function readStoredScreenAwakePrefs(
  storage: Storage | null = getSafeLocalStorage(),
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
  storage: Storage | null = getSafeLocalStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const sanitized: ScreenAwakePrefs = {
      hasAsked: prefs.hasAsked === true,
      enabled: prefs.enabled === true,
      autoReleaseOnIdle: prefs.autoReleaseOnIdle !== false,
      idleTimeoutMinutes: clampIdleTimeoutMinutes(prefs.idleTimeoutMinutes),
    };
    storage.setItem(SCREEN_AWAKE_PREFS_STORAGE_KEY, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

export function subscribeScreenAwakePrefs(listener: ScreenAwakePrefsListener): () => void {
  if (listeners.size === 0) {
    attachStorageListener();
  }
  listeners.add(listener);

  let active = true;
  return () => {
    if (!active) {
      return;
    }
    active = false;
    listeners.delete(listener);
    if (listeners.size === 0) {
      detachStorageListener();
    }
  };
}

export function updateStoredScreenAwakePrefs(
  patch: Partial<ScreenAwakePrefs>,
  storage: Storage | null = getSafeLocalStorage(),
): ScreenAwakePrefs {
  const current = readStoredScreenAwakePrefs(storage);
  const next: ScreenAwakePrefs = {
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
  if (writeStoredScreenAwakePrefs(next, storage)) {
    notifyListeners(next);
  }
  return next;
}
