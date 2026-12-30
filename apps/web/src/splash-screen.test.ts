import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  SPLASH_CHAR_INTERVAL_MS,
  SPLASH_COLOR,
  SPLASH_FONT_FAMILY,
  SPLASH_INITIAL_DELAY_MS,
  SPLASH_POST_TYPE_DELAY_MS,
  SPLASH_TEXT,
  SplashScreen,
  getMinimumSplashDurationMs,
  getTypewriterCompletionMs,
  shouldDismissSplash,
  waitForSplashFont,
} from "./SplashScreen.js";

describe("SplashScreen timing and gating", () => {
  it("uses Lector brand text, theme color/font tokens, and 1.3s post-typing delay", () => {
    expect(SPLASH_TEXT).toBe("Lector");
    expect(SPLASH_COLOR).toBe("var(--ns-accent)");
    expect(SPLASH_FONT_FAMILY).toBe("var(--font-display)");
    expect(SPLASH_POST_TYPE_DELAY_MS).toBe(1300);
  });

  it("computes exact typewriter completion time and minimum splash duration", () => {
    expect(getTypewriterCompletionMs("")).toBe(0);
    expect(getTypewriterCompletionMs("L", 100, 50)).toBe(100);
    expect(getTypewriterCompletionMs("Lector", 180, 135)).toBe(180 + 5 * 135);

    const expectedCompletion = getTypewriterCompletionMs(
      SPLASH_TEXT,
      SPLASH_INITIAL_DELAY_MS,
      SPLASH_CHAR_INTERVAL_MS,
    );
    expect(getMinimumSplashDurationMs()).toBe(expectedCompletion + 1300);
  });

  it("dismisses only when both minimum duration and app readiness are satisfied", () => {
    expect(shouldDismissSplash({ minDurationMet: false, isAppReady: false })).toBe(false);
    expect(shouldDismissSplash({ minDurationMet: true, isAppReady: false })).toBe(false);
    expect(shouldDismissSplash({ minDurationMet: false, isAppReady: true })).toBe(false);
    expect(shouldDismissSplash({ minDurationMet: true, isAppReady: true })).toBe(true);
  });

  it("resolves waitForSplashFont safely without document", async () => {
    await expect(waitForSplashFont(50)).resolves.toBeUndefined();
  });

  it("resolves waitForSplashFont when document.fonts.load hangs past timeout", async () => {
    vi.useFakeTimers();
    const originalDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      fonts: {
        load: vi.fn(() => new Promise(() => {})),
      },
    };
    try {
      const promise = waitForSplashFont(50);
      await vi.advanceTimersByTimeAsync(60);
      await expect(promise).resolves.toBeUndefined();
    } finally {
      if (originalDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = originalDocument;
      }
      vi.useRealTimers();
    }
  });

  it("renders accessible token-themed splash markup without duplicating h1 or role=status", () => {
    const html = renderToStaticMarkup(
      createElement(SplashScreen, {
        isAppReady: false,
        loadingMessage: "Verifying session…",
        onComplete: () => {},
      }),
    );

    expect(html).toContain('aria-label="Loading Lector"');
    expect(html).not.toContain('role="status"');
    expect(html).toContain('class="sr-only"');
    expect(html).toContain("Lector");
    expect(html).toContain("var(--background)");
    expect(html).toContain("var(--ns-accent)");
    expect(html).toContain("var(--font-display)");
    expect(html).not.toContain("#ffffff");
    expect(html).not.toContain("#395fa2");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("Verifying session…");
  });
});
