export const SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY = "lector:screen-awake-loader-prefs:v1";
export const DEFAULT_LOADER_LOW_BATTERY_THRESHOLD = 0.2;

export interface ScreenAwakeLoaderPrefs {
  readonly keepAwakeWhileLoading: boolean;
}

export const DEFAULT_SCREEN_AWAKE_LOADER_PREFS: ScreenAwakeLoaderPrefs = {
  keepAwakeWhileLoading: true,
};

type ScreenAwakeLoaderPrefsListener = (prefs: ScreenAwakeLoaderPrefs) => void;

const listeners = new Set<ScreenAwakeLoaderPrefsListener>();
let storageListenerAttached = false;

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

function notifyListeners(prefs: ScreenAwakeLoaderPrefs): void {
  for (const listener of [...listeners]) {
    listener(prefs);
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY) {
    return;
  }
  notifyListeners(readStoredScreenAwakeLoaderPrefs());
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

export function readStoredScreenAwakeLoaderPrefs(
  storage: Storage | null = getSafeStorage(),
): ScreenAwakeLoaderPrefs {
  if (!storage) {
    return DEFAULT_SCREEN_AWAKE_LOADER_PREFS;
  }
  try {
    const raw = storage.getItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SCREEN_AWAKE_LOADER_PREFS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_SCREEN_AWAKE_LOADER_PREFS;
    }
    const candidate = parsed as Record<string, unknown>;
    return {
      keepAwakeWhileLoading: candidate.keepAwakeWhileLoading !== false,
    };
  } catch {
    return DEFAULT_SCREEN_AWAKE_LOADER_PREFS;
  }
}

export function writeStoredScreenAwakeLoaderPrefs(
  prefs: ScreenAwakeLoaderPrefs,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    const sanitized: ScreenAwakeLoaderPrefs = {
      keepAwakeWhileLoading: prefs.keepAwakeWhileLoading === true,
    };
    storage.setItem(SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function subscribeScreenAwakeLoaderPrefs(
  listener: ScreenAwakeLoaderPrefsListener,
): () => void {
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

export function updateStoredScreenAwakeLoaderPrefs(
  patch: Partial<ScreenAwakeLoaderPrefs>,
  storage: Storage | null = getSafeStorage(),
): ScreenAwakeLoaderPrefs {
  const current = readStoredScreenAwakeLoaderPrefs(storage);
  const next: ScreenAwakeLoaderPrefs = {
    keepAwakeWhileLoading:
      patch.keepAwakeWhileLoading !== undefined
        ? patch.keepAwakeWhileLoading === true
        : current.keepAwakeWhileLoading,
  };
  writeStoredScreenAwakeLoaderPrefs(next, storage);
  notifyListeners(next);
  return next;
}
