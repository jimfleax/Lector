import { createElement } from "react";
import { renderToStaticMarkup as rawRenderToStaticMarkup } from "react-dom/server";
const renderToStaticMarkup = (node: Parameters<typeof rawRenderToStaticMarkup>[0]) =>
  rawRenderToStaticMarkup(createElement(TooltipProvider, null, node));
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { SpeakButton } from "./SpeakButton.js";
import { TtsMiniPlayer, formatRateLabel, formatSleepCountdown } from "./TtsMiniPlayer.js";
import {
  DEFAULT_TTS_PREFS,
  clampTtsPitch,
  clampTtsRate,
  readStoredTtsPrefs,
  writeStoredTtsPrefs,
} from "./tts-prefs.js";
import { decrementSleepTimerSeconds } from "./useTtsSleepTimer.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => {
      map.delete(k);
    },
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe("tts-prefs & formatters", () => {
  it("clamps rate and pitch and recovers safely from invalid storage", () => {
    expect(clampTtsRate(0.1)).toBe(0.5);
    expect(clampTtsRate(4)).toBe(2.5);
    expect(clampTtsPitch(0.1)).toBe(0.5);
    expect(clampTtsPitch(3)).toBe(1.5);
    expect(formatRateLabel(1)).toBe("1.0×");
    expect(formatRateLabel(1.25)).toBe("1.25×");
    expect(formatSleepCountdown(872)).toBe("14:32");
    expect(decrementSleepTimerSeconds(null)).toBeNull();
    expect(decrementSleepTimerSeconds(5)).toBe(4);
    expect(decrementSleepTimerSeconds(1)).toBe(0);
    expect(decrementSleepTimerSeconds(0)).toBe(0);

    const storage = createMemoryStorage();
    expect(readStoredTtsPrefs(storage)).toEqual(DEFAULT_TTS_PREFS);
    writeStoredTtsPrefs({ ...DEFAULT_TTS_PREFS, rate: 1.5, highlightMode: "sentence" }, storage);
    expect(readStoredTtsPrefs(storage)).toMatchObject({ rate: 1.5, highlightMode: "sentence" });
  });
});

describe("SpeakButton & TtsMiniPlayer SSR", () => {
  it("renders idle and active speaking equalizer states", () => {
    const idleHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(SpeakButton, { speaking: false, onClick: () => {} }),
      ),
    );
    expect(idleHtml).toContain('aria-label="Listen"');
    expect(idleHtml).toContain('aria-pressed="false"');

    const activeHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(SpeakButton, { speaking: true, onClick: () => {} }),
      ),
    );
    expect(activeHtml).toContain('aria-label="Stop listening"');
    expect(activeHtml).toContain('aria-pressed="true"');
    expect(activeHtml).toContain("lector-eq-bar");
  });

  it("renders TtsMiniPlayer controls, speed, sleep countdown, and error banner", () => {
    const html = renderToStaticMarkup(
      createElement(TtsMiniPlayer, {
        status: "speaking",
        error: { code: "SYNTHESIS_FAILED", message: "Voice unavailable", recoverable: true },
        providers: [],
        activeProvider: null,
        voices: [],
        activeVoice: null,
        prefs: { ...DEFAULT_TTS_PREFS, rate: 1.25 },
        sleepTimerMode: 15,
        sleepRemainingSeconds: 872,
        currentSentenceIndex: 2,
        totalSentences: 10,
        onPlayPause: () => {},
        onPrevSentence: () => {},
        onNextSentence: () => {},
        onStop: () => {},
        onRetry: () => {},
        onChangeRate: () => {},
        onChangeVoiceId: () => {},
        onChangeProviderId: () => {},
        onChangeHighlightMode: () => {},
        onChangeAutoAdvance: () => {},
        onChangeKeepScreenAwake: () => {},
        onChangeSleepTimer: () => {},
      }),
    );

    expect(html).toContain('aria-label="Read aloud controls"');
    expect(html).toContain('aria-label="Pause read aloud"');
    expect(html).toContain("1.25×");
    expect(html).toContain("14:32");
    expect(html).toContain("Voice unavailable");
    expect(html).toContain("Retry");
    expect(html).toContain('aria-label="Voice and read aloud settings"');
    // Error alert is stacked outside (before) the rounded-full transport pill.
    expect(html.indexOf('role="alert"')).toBeLessThan(html.indexOf("lector-lookup-popover"));
  });
});
