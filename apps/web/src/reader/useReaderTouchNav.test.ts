import { describe, expect, it } from "vitest";
import {
  DEFAULT_VERTICAL_ZONE_RATIO,
  classifyTouchNavGesture,
  isTouchNavInteractiveTarget,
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
