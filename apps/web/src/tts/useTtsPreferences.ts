import { type MutableRefObject, useCallback, useRef, useState } from "react";
import { readStoredTtsPrefs, writeStoredTtsPrefs } from "./tts-prefs.js";
import type { TtsPlaybackPrefs } from "./types.js";

export interface UseTtsPreferencesResult {
  readonly prefs: TtsPlaybackPrefs;
  readonly prefsRef: MutableRefObject<TtsPlaybackPrefs>;
  updatePrefs(patch: Partial<TtsPlaybackPrefs>): void;
}

export function useTtsPreferences(): UseTtsPreferencesResult {
  const [prefs, setPrefs] = useState<TtsPlaybackPrefs>(() => readStoredTtsPrefs());
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const updatePrefs = useCallback((patch: Partial<TtsPlaybackPrefs>) => {
    setPrefs((prev) => {
      const next: TtsPlaybackPrefs = { ...prev, ...patch };
      prefsRef.current = next;
      writeStoredTtsPrefs(next);
      return next;
    });
  }, []);

  return { prefs, prefsRef, updatePrefs };
}
