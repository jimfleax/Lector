import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EdgeTapZoneControl, EdgeTapZoneIllustration } from "./EdgeTapZoneControl.js";
import {
  DEFAULT_EDGE_TAP_THRESHOLD,
  DEFAULT_VERTICAL_ZONE_RATIO,
  EDGE_TAP_THRESHOLDS,
  EDGE_TAP_THRESHOLD_RATIOS,
  classifyTouchNavGesture,
  isEdgeTapThreshold,
  isTouchNavInteractiveTarget,
  resolveEdgeTapRatio,
} from "./useReaderTouchNav.js";

describe("classifyTouchNavGesture", () => {
  it("turns page on left and right edge taps (~18%)", () => {
    expect(
      classifyTouchNavGesture({
        start: { x: 20, y: 200 },
        end: { x: 22, y: 202 },
        containerWidth: 400,
      }),
    ).toBe("prev-page");

    expect(
      classifyTouchNavGesture({
        start: { x: 72, y: 200 },
        end: { x: 72, y: 200 },
        containerWidth: 400,
      }),
    ).toBe("prev-page");

    expect(
      classifyTouchNavGesture({
        start: { x: 380, y: 200 },
        end: { x: 378, y: 199 },
        containerWidth: 400,
      }),
    ).toBe("next-page");

    expect(
      classifyTouchNavGesture({
        start: { x: 328, y: 200 },
        end: { x: 328, y: 200 },
        containerWidth: 400,
      }),
    ).toBe("next-page");
  });

  it("classifies center (~64%) small-delta tap as center-tap", () => {
    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 300 },
        end: { x: 205, y: 304 },
        containerWidth: 400,
      }),
    ).toBe("center-tap");
  });

  it("turns page on horizontal swipes with dx >= 60 and |dx| >= |dy| * 1.5", () => {
    expect(
      classifyTouchNavGesture({
        start: { x: 250, y: 200 },
        end: { x: 180, y: 210 },
        containerWidth: 400,
      }),
    ).toBe("next-page");

    expect(
      classifyTouchNavGesture({
        start: { x: 150, y: 200 },
        end: { x: 230, y: 180 },
        containerWidth: 400,
      }),
    ).toBe("prev-page");
  });

  it("ignores short drags and vertical/diagonal scrolls", () => {
    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 200 },
        end: { x: 150, y: 200 },
        containerWidth: 400,
      }),
    ).toBeNull();

    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 200 },
        end: { x: 120, y: 300 },
        containerWidth: 400,
      }),
    ).toBeNull();

    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 200 },
        end: { x: 200, y: 320 },
        containerWidth: 400,
      }),
    ).toBeNull();
  });

  it("returns null on invalid container width", () => {
    expect(
      classifyTouchNavGesture({
        start: { x: 10, y: 10 },
        end: { x: 10, y: 10 },
        containerWidth: 0,
      }),
    ).toBeNull();
  });

  it("classifies top 25% and bottom 25% taps when containerHeight is provided", () => {
    expect(DEFAULT_VERTICAL_ZONE_RATIO).toBe(0.25);

    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 100 },
        end: { x: 202, y: 102 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("top-tap");

    expect(
      classifyTouchNavGesture({
        start: { x: 10, y: 200 },
        end: { x: 10, y: 200 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("top-tap");

    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 600 },
        end: { x: 200, y: 600 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("bottom-tap");

    expect(
      classifyTouchNavGesture({
        start: { x: 390, y: 780 },
        end: { x: 390, y: 780 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("bottom-tap");

    // Middle 50% still supports edge page turns and center tap
    expect(
      classifyTouchNavGesture({
        start: { x: 20, y: 400 },
        end: { x: 20, y: 400 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("prev-page");

    expect(
      classifyTouchNavGesture({
        start: { x: 380, y: 400 },
        end: { x: 380, y: 400 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("next-page");

    expect(
      classifyTouchNavGesture({
        start: { x: 200, y: 400 },
        end: { x: 200, y: 400 },
        containerWidth: 400,
        containerHeight: 800,
      }),
    ).toBe("center-tap");
  });
});

describe("isTouchNavInteractiveTarget", () => {
  it("detects interactive ancestors via closest()", () => {
    expect(
      isTouchNavInteractiveTarget({
        closest: (selector) => (selector.includes("button") ? {} : null),
      }),
    ).toBe(true);

    expect(
      isTouchNavInteractiveTarget({
        closest: () => null,
      }),
    ).toBe(false);

    expect(isTouchNavInteractiveTarget(null)).toBe(false);
  });
});

describe("edge tap threshold presets", () => {
  it("exposes exactly three levels with medium as default", () => {
    expect(EDGE_TAP_THRESHOLDS).toEqual(["narrow", "medium", "wide"]);
    expect(DEFAULT_EDGE_TAP_THRESHOLD).toBe("medium");
    expect(EDGE_TAP_THRESHOLD_RATIOS).toEqual({
      narrow: 0.12,
      medium: 0.18,
      wide: 0.26,
    });
    expect(isEdgeTapThreshold("narrow")).toBe(true);
    expect(isEdgeTapThreshold("medium")).toBe(true);
    expect(isEdgeTapThreshold("wide")).toBe(true);
    expect(isEdgeTapThreshold("huge")).toBe(false);
    expect(resolveEdgeTapRatio("narrow")).toBe(0.12);
    expect(resolveEdgeTapRatio("medium")).toBe(0.18);
    expect(resolveEdgeTapRatio("wide")).toBe(0.26);
  });

  it("classifies boundary taps differently across narrow, medium, and wide", () => {
    // At x=150 on a 1000px-wide surface (15% from left edge):
    expect(
      classifyTouchNavGesture({
        start: { x: 150, y: 300 },
        end: { x: 150, y: 300 },
        containerWidth: 1000,
        edgeRatio: resolveEdgeTapRatio("narrow"),
      }),
    ).toBe("center-tap");
    expect(
      classifyTouchNavGesture({
        start: { x: 150, y: 300 },
        end: { x: 150, y: 300 },
        containerWidth: 1000,
        edgeRatio: resolveEdgeTapRatio("medium"),
      }),
    ).toBe("prev-page");

    // At x=780 on a 1000px-wide surface (22% from right edge):
    expect(
      classifyTouchNavGesture({
        start: { x: 780, y: 300 },
        end: { x: 780, y: 300 },
        containerWidth: 1000,
        edgeRatio: resolveEdgeTapRatio("medium"),
      }),
    ).toBe("center-tap");
    expect(
      classifyTouchNavGesture({
        start: { x: 780, y: 300 },
        end: { x: 780, y: 300 },
        containerWidth: 1000,
        edgeRatio: resolveEdgeTapRatio("wide"),
      }),
    ).toBe("next-page");
  });
});

describe("EdgeTapZoneControl SSR rendering", () => {
  it("renders proportional widths matching each threshold level", () => {
    const narrowHtml = renderToStaticMarkup(
      createElement(EdgeTapZoneIllustration, { threshold: "narrow" }),
    );
    expect(narrowHtml).toContain("width:12%");
    expect(narrowHtml).toContain("width:76%");
    expect(narrowHtml).toContain("12% left · 76% center · 12% right");

    const mediumHtml = renderToStaticMarkup(
      createElement(EdgeTapZoneIllustration, { threshold: "medium" }),
    );
    expect(mediumHtml).toContain("width:18%");
    expect(mediumHtml).toContain("width:64%");
    expect(mediumHtml).toContain("18% left · 64% center · 18% right");

    const wideHtml = renderToStaticMarkup(
      createElement(EdgeTapZoneIllustration, { threshold: "wide" }),
    );
    expect(wideHtml).toContain("width:26%");
    expect(wideHtml).toContain("width:48%");
    expect(wideHtml).toContain("26% left · 48% center · 26% right");
  });

  it("renders three-level toggle group and illustration", () => {
    const html = renderToStaticMarkup(
      createElement(EdgeTapZoneControl, { value: "medium", onChange: vi.fn() }),
    );
    expect(html).toContain("Touch edge zones");
    expect(html).toContain('aria-label="Touch edge tap threshold"');
    expect(html).toContain("Narrow");
    expect(html).toContain("Medium");
    expect(html).toContain("Wide");
    expect(html).toContain('data-slot="edge-tap-illustration"');
    expect(html).toContain("Prev");
    expect(html).toContain("Next");
  });
});
