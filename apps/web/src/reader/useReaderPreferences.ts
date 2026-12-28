import type { ReaderColumnCount } from "@lector/reader-core";
import { useCallback, useEffect, useState } from "react";
import { readStoredAutoLookup, writeStoredAutoLookup } from "@/ai/auto-lookup.js";
import { READER_THEMES, type ReaderThemeId } from "./reader-themes.js";

export const READER_MODE_PREFS_STORAGE_KEY = "lector:reader-mode-prefs:v1";
export const READER_THEME_STORAGE_KEY = "lector:reader-theme:v1";
export const READER_COLUMN_COUNT_STORAGE_KEY = "lector:reader-column-count:v1";
export const DEFAULT_READER_COLUMN_COUNT: ReaderColumnCount = 2;

export interface ReaderPinPrefs {
  readonly pinTopBar: boolean;
  readonly pinBottomBar: boolean;
  readonly pinQuickActions: boolean;
}

export const DEFAULT_READER_PIN_PREFS: ReaderPinPrefs = {
  pinTopBar: false,
  pinBottomBar: false,
  pinQuickActions: false,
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

export function readPrefersDark(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function readStoredPinPrefs(storage: Storage | null = getSafeStorage()): ReaderPinPrefs {
  if (!storage) {
    return DEFAULT_READER_PIN_PREFS;
  }
  try {
    const raw = storage.getItem(READER_MODE_PREFS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_READER_PIN_PREFS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return DEFAULT_READER_PIN_PREFS;
    }
    const candidate = parsed as Record<string, unknown>;
    return {
      pinTopBar: candidate.pinTopBar === true,
      pinBottomBar: candidate.pinBottomBar === true,
      pinQuickActions: candidate.pinQuickActions === true,
    };
  } catch {
    return DEFAULT_READER_PIN_PREFS;
  }
}

export function writeStoredPinPrefs(
  prefs: ReaderPinPrefs,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(READER_MODE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function readStoredTheme(
  prefersDark: boolean,
  storage: Storage | null = getSafeStorage(),
): ReaderThemeId {
  const fallback: ReaderThemeId = prefersDark ? "matte-charcoal" : "warm-paper";
  if (!storage) {
    return fallback;
  }
  try {
    const raw = storage.getItem(READER_THEME_STORAGE_KEY);
    if (raw && raw in READER_THEMES) {
      return raw as ReaderThemeId;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function writeStoredTheme(
  theme: ReaderThemeId,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(READER_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function readStoredColumnCount(
  storage: Storage | null = getSafeStorage(),
): ReaderColumnCount {
  if (!storage) {
    return DEFAULT_READER_COLUMN_COUNT;
  }
  try {
    const raw = storage.getItem(READER_COLUMN_COUNT_STORAGE_KEY);
    if (raw === "1") {
      return 1;
    }
    if (raw === "2") {
      return 2;
    }
    return DEFAULT_READER_COLUMN_COUNT;
  } catch {
    return DEFAULT_READER_COLUMN_COUNT;
  }
}

export function writeStoredColumnCount(
  columnCount: ReaderColumnCount,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(READER_COLUMN_COUNT_STORAGE_KEY, String(columnCount));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export interface UseReaderPreferencesResult {
  readonly readerMode: boolean;
  readonly toggleReaderMode: () => void;
  readonly setReaderMode: (enabled: boolean) => void;
  readonly pinPrefs: ReaderPinPrefs;
  readonly setPinPref: <K extends keyof ReaderPinPrefs>(key: K, value: ReaderPinPrefs[K]) => void;
  readonly theme: ReaderThemeId;
  readonly setTheme: (theme: ReaderThemeId) => void;
  readonly columnCount: ReaderColumnCount;
  readonly setColumnCount: (columnCount: ReaderColumnCount) => void;
  readonly autoLookup: boolean;
  readonly setAutoLookup: (enabled: boolean) => void;
  readonly prefersDark: boolean;
}

export function useReaderPreferences(): UseReaderPreferencesResult {
  const [prefersDark, setPrefersDark] = useState<boolean>(() => readPrefersDark());
  const [readerMode, setReaderModeState] = useState<boolean>(false);
  const [pinPrefs, setPinPrefsState] = useState<ReaderPinPrefs>(() => readStoredPinPrefs());
  const [theme, setThemeState] = useState<ReaderThemeId>(() => readStoredTheme(readPrefersDark()));
  const [columnCount, setColumnCountState] = useState<ReaderColumnCount>(() =>
    readStoredColumnCount(),
  );
  const [autoLookup, setAutoLookupState] = useState<boolean>(() => readStoredAutoLookup());

  useEffect(() => {
    try {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return;
      }
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      setPrefersDark(media.matches);
      const handleChange = (event: MediaQueryListEvent) => {
        setPrefersDark(event.matches);
      };
      media.addEventListener("change", handleChange);
      return () => media.removeEventListener("change", handleChange);
    } catch {
      return undefined;
    }
  }, []);

  const setReaderMode = useCallback((enabled: boolean) => {
    setReaderModeState(enabled);
  }, []);

  const toggleReaderMode = useCallback(() => {
    setReaderModeState((prev) => !prev);
  }, []);

  const setPinPref = useCallback(
    <K extends keyof ReaderPinPrefs>(key: K, value: ReaderPinPrefs[K]) => {
      setPinPrefsState((prev) => {
        const next: ReaderPinPrefs = { ...prev, [key]: value };
        writeStoredPinPrefs(next);
        return next;
      });
    },
    [],
  );

  const setTheme = useCallback((nextTheme: ReaderThemeId) => {
    if (!(nextTheme in READER_THEMES)) {
      return;
    }
    setThemeState(nextTheme);
    writeStoredTheme(nextTheme);
  }, []);

  const setColumnCount = useCallback((nextColumnCount: ReaderColumnCount) => {
    setColumnCountState(nextColumnCount);
    writeStoredColumnCount(nextColumnCount);
  }, []);

  const setAutoLookup = useCallback((enabled: boolean) => {
    setAutoLookupState(enabled);
    writeStoredAutoLookup(enabled);
  }, []);

  return {
    readerMode,
    toggleReaderMode,
    setReaderMode,
    pinPrefs,
    setPinPref,
    theme,
    setTheme,
    columnCount,
    setColumnCount,
    autoLookup,
    setAutoLookup,
    prefersDark,
  };
}
