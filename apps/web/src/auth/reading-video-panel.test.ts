import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  READING_POSTER_SRC,
  READING_VIDEO_PLAYBACK_RATE,
  ReadingVideoPanel,
  shouldEnableAmbientVideo,
  shouldTreatPlayErrorAsFatal,
} from "./ReadingVideoPanel.js";

describe("shouldEnableAmbientVideo", () => {
  it("slows ambient video pace by 50% (0.5x playback rate)", () => {
    expect(READING_VIDEO_PLAYBACK_RATE).toBe(0.5);
  });

  it("enables ambient video only on desktop without reduced-motion or slow/save-data constraints", () => {
    expect(
      shouldEnableAmbientVideo({
        isDesktop: true,
        prefersReducedMotion: false,
      }),
    ).toBe(true);

    expect(
      shouldEnableAmbientVideo({
        isDesktop: true,
        prefersReducedMotion: false,
        saveData: false,
        effectiveType: "4g",
      }),
    ).toBe(true);

    expect(
      shouldEnableAmbientVideo({
        isDesktop: false,
        prefersReducedMotion: false,
      }),
    ).toBe(false);

    expect(
      shouldEnableAmbientVideo({
        isDesktop: true,
        prefersReducedMotion: true,
      }),
    ).toBe(false);

    expect(
      shouldEnableAmbientVideo({
        isDesktop: true,
        prefersReducedMotion: false,
        saveData: true,
      }),
    ).toBe(false);

    expect(
      shouldEnableAmbientVideo({
        isDesktop: true,
        prefersReducedMotion: false,
        effectiveType: "slow-2g",
      }),
    ).toBe(false);

    expect(
      shouldEnableAmbientVideo({
        isDesktop: true,
        prefersReducedMotion: false,
        effectiveType: "2g",
      }),
    ).toBe(false);
  });

  it("treats only NotSupportedError play rejections as fatal (retries AbortError/NotAllowedError)", () => {
    expect(shouldTreatPlayErrorAsFatal(new DOMException("aborted", "AbortError"))).toBe(false);
    expect(shouldTreatPlayErrorAsFatal(new DOMException("blocked", "NotAllowedError"))).toBe(false);
    expect(shouldTreatPlayErrorAsFatal(new Error("transient"))).toBe(false);
    expect(shouldTreatPlayErrorAsFatal(undefined)).toBe(false);
    expect(shouldTreatPlayErrorAsFatal(new DOMException("unsupported", "NotSupportedError"))).toBe(
      true,
    );
  });
});

describe("ReadingVideoPanel SSR rendering", () => {
  it("renders instant cobalt LQIP and poster image without mounting <video> on SSR", () => {
    const html = renderToStaticMarkup(createElement(ReadingVideoPanel));
    expect(html).toContain(READING_POSTER_SRC);
    expect(html).toContain("object-[50%_78%]");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("data:image/webp;base64,");
    expect(html).not.toContain("<video");
    expect(html).not.toContain('role="status"');
  });
});
