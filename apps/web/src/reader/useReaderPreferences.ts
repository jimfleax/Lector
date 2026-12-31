import {
  DEFAULT_PROGRESS_DISPLAY_METRIC,
  type PdfZoomMode,
  type ProgressDisplayMetric,
  type ReaderColumnCount,
  type ReaderPresentationSettings,
  isProgressDisplayMetric,
} from "@lector/reader-core";
import { useCallback, useEffect, useState } from "react";
import { readStoredAutoLookup, writeStoredAutoLookup } from "@/ai/auto-lookup.js";
import {
  READER_PRESENTATION_BOUNDS,
  clampNumber,
  getSafeLocalStorage,
  subscribeMediaQuery,
} from "./reader-ui-constants.js";
import { READER_THEMES, type ReaderThemeId } from "./reader-themes.js";
import {
  DEFAULT_EDGE_TAP_THRESHOLD,
  type EdgeTapThreshold,
  isEdgeTapThreshold,
} from "./useReaderTouchNav.js";

export { DEFAULT_PROGRESS_DISPLAY_METRIC } from "@lector/reader-core";
export { DEFAULT_EDGE_TAP_THRESHOLD, type EdgeTapThreshold } from "./useReaderTouchNav.js";

export const READER_MODE_PREFS_STORAGE_KEY = "lector:reader-mode-prefs:v1";
export const READER_THEME_STORAGE_KEY = "lector:reader-theme:v1";
export const READER_COLUMN_COUNT_STORAGE_KEY = "lector:reader-column-count:v1";
export const READER_PRESENTATION_STORAGE_KEY = "lector:reader-presentation:v1";
export const READER_ZOOM_STORAGE_KEY = "lector:reader-zoom:v1";
export const PROGRESS_METRIC_STORAGE_KEY = "lector:progress-metric:v1";
export const READER_EDGE_TAP_THRESHOLD_STORAGE_KEY = "lector:reader-edge-tap-threshold:v1";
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

export function readStoredPinPrefs(
  storage: Storage | null = getSafeLocalStorage(),
): ReaderPinPrefs {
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
  storage: Storage | null = getSafeLocalStorage(),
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
  storage: Storage | null = getSafeLocalStorage(),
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
  storage: Storage | null = getSafeLocalStorage(),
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
  storage: Storage | null = getSafeLocalStorage(),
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
  storage: Storage | null = getSafeLocalStorage(),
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

function clampFinite(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return clampNumber(value, min, max);
}

export function readStoredPresentation(
  storage: Storage | null = getSafeLocalStorage(),
): Partial<ReaderPresentationSettings> {
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(READER_PRESENTATION_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return {};
    }
    const candidate = parsed as Record<string, unknown>;
    const layout =
      candidate.layout === "paginated" || candidate.layout === "scroll"
        ? candidate.layout
        : undefined;
    const columnCount =
      candidate.columnCount === 1 || candidate.columnCount === 2
        ? candidate.columnCount
        : undefined;
    const fontSize = clampFinite(
      candidate.fontSize,
      READER_PRESENTATION_BOUNDS.fontSize.min,
      READER_PRESENTATION_BOUNDS.fontSize.max,
    );
    const lineHeight = clampFinite(
      candidate.lineHeight,
      READER_PRESENTATION_BOUNDS.lineHeight.min,
      READER_PRESENTATION_BOUNDS.lineHeight.max,
    );
    const margins = clampFinite(
      candidate.margins,
      READER_PRESENTATION_BOUNDS.margins.min,
      READER_PRESENTATION_BOUNDS.margins.max,
    );
    const measureCh = clampFinite(
      candidate.measureCh,
      READER_PRESENTATION_BOUNDS.measureCh.min,
      READER_PRESENTATION_BOUNDS.measureCh.max,
    );
    const letterSpacing = clampFinite(
      candidate.letterSpacing,
      READER_PRESENTATION_BOUNDS.letterSpacing.min,
      READER_PRESENTATION_BOUNDS.letterSpacing.max,
    );
    const textAlign =
      candidate.textAlign === "left" || candidate.textAlign === "justify"
        ? candidate.textAlign
        : undefined;
    const theme =
      typeof candidate.theme === "string" && candidate.theme in READER_THEMES
        ? (candidate.theme as ReaderThemeId)
        : undefined;

    return {
      ...(layout !== undefined ? { layout } : {}),
      ...(columnCount !== undefined ? { columnCount } : {}),
      ...(theme !== undefined ? { theme } : {}),
      ...(fontSize !== undefined ? { fontSize } : {}),
      ...(lineHeight !== undefined ? { lineHeight } : {}),
      ...(margins !== undefined ? { margins } : {}),
      ...(measureCh !== undefined ? { measureCh } : {}),
      ...(letterSpacing !== undefined ? { letterSpacing } : {}),
      ...(textAlign !== undefined ? { textAlign } : {}),
    };
  } catch {
    return {};
  }
}

export function writeStoredPresentation(
  settings: ReaderPresentationSettings,
  storage: Storage | null = getSafeLocalStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    const payload: Record<string, unknown> = {};
    if (settings.layout === "paginated" || settings.layout === "scroll") {
      payload.layout = settings.layout;
    }
    if (settings.columnCount === 1 || settings.columnCount === 2) {
      payload.columnCount = settings.columnCount;
    }
    if (typeof settings.theme === "string" && settings.theme in READER_THEMES) {
      payload.theme = settings.theme;
    }
    const fontSize = clampFinite(
      settings.fontSize,
      READER_PRESENTATION_BOUNDS.fontSize.min,
      READER_PRESENTATION_BOUNDS.fontSize.max,
    );
    if (fontSize !== undefined) payload.fontSize = fontSize;
    const lineHeight = clampFinite(
      settings.lineHeight,
      READER_PRESENTATION_BOUNDS.lineHeight.min,
      READER_PRESENTATION_BOUNDS.lineHeight.max,
    );
    if (lineHeight !== undefined) payload.lineHeight = lineHeight;
    const margins = clampFinite(
      settings.margins,
      READER_PRESENTATION_BOUNDS.margins.min,
      READER_PRESENTATION_BOUNDS.margins.max,
    );
    if (margins !== undefined) payload.margins = margins;
    const measureCh = clampFinite(
      settings.measureCh,
      READER_PRESENTATION_BOUNDS.measureCh.min,
      READER_PRESENTATION_BOUNDS.measureCh.max,
    );
    if (measureCh !== undefined) payload.measureCh = measureCh;
    const letterSpacing = clampFinite(
      settings.letterSpacing,
      READER_PRESENTATION_BOUNDS.letterSpacing.min,
      READER_PRESENTATION_BOUNDS.letterSpacing.max,
    );
    if (letterSpacing !== undefined) payload.letterSpacing = letterSpacing;
    if (settings.textAlign === "left" || settings.textAlign === "justify") {
      payload.textAlign = settings.textAlign;
    }
    storage.setItem(READER_PRESENTATION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function readStoredZoom(storage: Storage | null = getSafeLocalStorage()): PdfZoomMode {
  if (!storage) {
    return { mode: "fit-width" };
  }
  try {
    const raw = storage.getItem(READER_ZOOM_STORAGE_KEY);
    if (!raw) {
      return { mode: "fit-width" };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { mode: "fit-width" };
    }
    const candidate = parsed as Record<string, unknown>;
    if (candidate.mode === "fit-width" || candidate.mode === "fit-page") {
      return { mode: candidate.mode };
    }
    if (
      candidate.mode === "custom" &&
      typeof candidate.scale === "number" &&
      Number.isFinite(candidate.scale) &&
      candidate.scale >= 0.25 &&
      candidate.scale <= 5
    ) {
      return { mode: "custom", scale: candidate.scale };
    }
    return { mode: "fit-width" };
  } catch {
    return { mode: "fit-width" };
  }
}

export function writeStoredZoom(
  zoom: PdfZoomMode,
  storage: Storage | null = getSafeLocalStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(READER_ZOOM_STORAGE_KEY, JSON.stringify(zoom));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function readStoredProgressMetric(
  storage: Storage | null = getSafeLocalStorage(),
): ProgressDisplayMetric {
  if (!storage) {
    return DEFAULT_PROGRESS_DISPLAY_METRIC;
  }
  try {
    const raw = storage.getItem(PROGRESS_METRIC_STORAGE_KEY);
    return isProgressDisplayMetric(raw) ? raw : DEFAULT_PROGRESS_DISPLAY_METRIC;
  } catch {
    return DEFAULT_PROGRESS_DISPLAY_METRIC;
  }
}

export function writeStoredProgressMetric(
  metric: ProgressDisplayMetric,
  storage: Storage | null = getSafeLocalStorage(),
): void {
  if (!storage || !isProgressDisplayMetric(metric)) {
    return;
  }
  try {
    storage.setItem(PROGRESS_METRIC_STORAGE_KEY, metric);
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function readStoredEdgeTapThreshold(
  storage: Storage | null = getSafeLocalStorage(),
): EdgeTapThreshold {
  if (!storage) {
    return DEFAULT_EDGE_TAP_THRESHOLD;
  }
  try {
    const raw = storage.getItem(READER_EDGE_TAP_THRESHOLD_STORAGE_KEY);
    return isEdgeTapThreshold(raw) ? raw : DEFAULT_EDGE_TAP_THRESHOLD;
  } catch {
    return DEFAULT_EDGE_TAP_THRESHOLD;
  }
}

export function writeStoredEdgeTapThreshold(
  threshold: EdgeTapThreshold,
  storage: Storage | null = getSafeLocalStorage(),
): void {
  if (!storage || !isEdgeTapThreshold(threshold)) {
    return;
  }
  try {
    storage.setItem(READER_EDGE_TAP_THRESHOLD_STORAGE_KEY, threshold);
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
  readonly progressMetric: ProgressDisplayMetric;
  readonly setProgressMetric: (metric: ProgressDisplayMetric) => void;
  readonly edgeTapThreshold: EdgeTapThreshold;
  readonly setEdgeTapThreshold: (threshold: EdgeTapThreshold) => void;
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
  const [progressMetric, setProgressMetricState] = useState<ProgressDisplayMetric>(() =>
    readStoredProgressMetric(),
  );
  const [edgeTapThreshold, setEdgeTapThresholdState] = useState<EdgeTapThreshold>(() =>
    readStoredEdgeTapThreshold(),
  );
  const [autoLookup, setAutoLookupState] = useState<boolean>(() => readStoredAutoLookup());

  useEffect(() => {
    try {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return;
      }
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      setPrefersDark(media.matches);
      return subscribeMediaQuery(media, (event) => {
        setPrefersDark(event.matches);
      });
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
      return undefined;
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== undefined && event.storageArea !== null) {
        const storage = getSafeLocalStorage();
        if (storage && event.storageArea !== storage) {
          return;
        }
      }
      if (event.key === null || event.key === READER_MODE_PREFS_STORAGE_KEY) {
        setPinPrefsState(readStoredPinPrefs());
      }
      if (event.key === null || event.key === READER_THEME_STORAGE_KEY) {
        setThemeState(readStoredTheme(readPrefersDark()));
      }
      if (event.key === null || event.key === READER_COLUMN_COUNT_STORAGE_KEY) {
        setColumnCountState(readStoredColumnCount());
      }
      if (event.key === null || event.key === PROGRESS_METRIC_STORAGE_KEY) {
        setProgressMetricState(readStoredProgressMetric());
      }
      if (event.key === null || event.key === READER_EDGE_TAP_THRESHOLD_STORAGE_KEY) {
        setEdgeTapThresholdState(readStoredEdgeTapThreshold());
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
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

  const setProgressMetric = useCallback((nextMetric: ProgressDisplayMetric) => {
    if (!isProgressDisplayMetric(nextMetric)) {
      return;
    }
    setProgressMetricState(nextMetric);
    writeStoredProgressMetric(nextMetric);
  }, []);

  const setEdgeTapThreshold = useCallback((nextThreshold: EdgeTapThreshold) => {
    if (!isEdgeTapThreshold(nextThreshold)) {
      return;
    }
    setEdgeTapThresholdState(nextThreshold);
    writeStoredEdgeTapThreshold(nextThreshold);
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
    progressMetric,
    setProgressMetric,
    edgeTapThreshold,
    setEdgeTapThreshold,
    autoLookup,
    setAutoLookup,
    prefersDark,
  };
}
