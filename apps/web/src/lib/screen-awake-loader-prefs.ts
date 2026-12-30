import { createStoredPrefsStore } from "./storage.js";

export const SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY = "lector:screen-awake-loader-prefs:v1";
export const DEFAULT_LOADER_LOW_BATTERY_THRESHOLD = 0.2;

export interface ScreenAwakeLoaderPrefs {
  readonly keepAwakeWhileLoading: boolean;
}

export const DEFAULT_SCREEN_AWAKE_LOADER_PREFS: ScreenAwakeLoaderPrefs = {
  keepAwakeWhileLoading: true,
};

type ScreenAwakeLoaderPrefsListener = (prefs: ScreenAwakeLoaderPrefs) => void;

const screenAwakeLoaderPrefsStore = createStoredPrefsStore<ScreenAwakeLoaderPrefs>({
  storageKey: SCREEN_AWAKE_LOADER_PREFS_STORAGE_KEY,
  defaultPrefs: DEFAULT_SCREEN_AWAKE_LOADER_PREFS,
  parse: (candidate) => ({
    keepAwakeWhileLoading: candidate.keepAwakeWhileLoading !== false,
  }),
  sanitize: (prefs) => ({
    keepAwakeWhileLoading: prefs.keepAwakeWhileLoading === true,
  }),
  merge: (current, patch) => ({
    keepAwakeWhileLoading:
      patch.keepAwakeWhileLoading !== undefined
        ? patch.keepAwakeWhileLoading === true
        : current.keepAwakeWhileLoading,
  }),
});

export function getScreenAwakeLoaderPrefsSnapshot(): ScreenAwakeLoaderPrefs {
  return screenAwakeLoaderPrefsStore.getSnapshot();
}

export function readStoredScreenAwakeLoaderPrefs(storage?: Storage | null): ScreenAwakeLoaderPrefs {
  return screenAwakeLoaderPrefsStore.read(storage);
}

export function writeStoredScreenAwakeLoaderPrefs(
  prefs: ScreenAwakeLoaderPrefs,
  storage?: Storage | null,
): void {
  screenAwakeLoaderPrefsStore.write(prefs, storage);
}

export function subscribeScreenAwakeLoaderPrefs(
  listener: ScreenAwakeLoaderPrefsListener,
): () => void {
  return screenAwakeLoaderPrefsStore.subscribe(listener);
}

export function updateStoredScreenAwakeLoaderPrefs(
  patch: Partial<ScreenAwakeLoaderPrefs>,
  storage?: Storage | null,
): ScreenAwakeLoaderPrefs {
  return screenAwakeLoaderPrefsStore.update(patch, storage);
}
