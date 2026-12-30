import type { TtsHighlightMode, TtsPlaybackPrefs } from "./types.js";

export const TTS_PREFS_STORAGE_KEY = "lector:tts-prefs:v1";

export const TTS_SPEED_PRESETS: readonly number[] = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
export const TTS_SLEEP_TIMER_PRESETS: ReadonlyArray<5 | 15 | 30 | 45 | 60> = [5, 15, 30, 45, 60];

export const DEFAULT_TTS_PREFS: TtsPlaybackPrefs = {
  providerId: "web-speech",
  rate: 1.0,
  pitch: 1.0,
  highlightMode: "word",
  autoAdvancePages: true,
  keepScreenAwake: true,
};

export function clampTtsRate(rate: number): number {
  if (!Number.isFinite(rate)) {
    return DEFAULT_TTS_PREFS.rate;
  }
  return Math.round(Math.max(0.5, Math.min(2.5, rate)) * 100) / 100;
}

export function clampTtsPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) {
    return DEFAULT_TTS_PREFS.pitch;
  }
  return Math.round(Math.max(0.5, Math.min(1.5, pitch)) * 100) / 100;
}

function isHighlightMode(value: unknown): value is TtsHighlightMode {
  return value === "word" || value === "sentence" || value === "off";
}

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

export function readStoredTtsPrefs(storage: Storage | null = getSafeStorage()): TtsPlaybackPrefs {
  if (!storage) {
    return DEFAULT_TTS_PREFS;
  }
  try {
    const raw = storage.getItem(TTS_PREFS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_TTS_PREFS;
    }
    const parsed = JSON.parse(raw) as Partial<TtsPlaybackPrefs>;
    return {
      providerId:
        typeof parsed.providerId === "string" && parsed.providerId.trim() !== ""
          ? parsed.providerId.trim()
          : DEFAULT_TTS_PREFS.providerId,
      ...(typeof parsed.voiceId === "string" && parsed.voiceId.trim() !== ""
        ? { voiceId: parsed.voiceId }
        : {}),
      rate: typeof parsed.rate === "number" ? clampTtsRate(parsed.rate) : DEFAULT_TTS_PREFS.rate,
      pitch:
        typeof parsed.pitch === "number" ? clampTtsPitch(parsed.pitch) : DEFAULT_TTS_PREFS.pitch,
      highlightMode: isHighlightMode(parsed.highlightMode)
        ? parsed.highlightMode
        : DEFAULT_TTS_PREFS.highlightMode,
      autoAdvancePages:
        typeof parsed.autoAdvancePages === "boolean"
          ? parsed.autoAdvancePages
          : DEFAULT_TTS_PREFS.autoAdvancePages,
      keepScreenAwake:
        typeof parsed.keepScreenAwake === "boolean"
          ? parsed.keepScreenAwake
          : DEFAULT_TTS_PREFS.keepScreenAwake,
    };
  } catch {
    return DEFAULT_TTS_PREFS;
  }
}

export function writeStoredTtsPrefs(
  prefs: TtsPlaybackPrefs,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(TTS_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota or private-mode errors.
  }
}
