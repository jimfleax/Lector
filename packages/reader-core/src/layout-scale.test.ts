import { describe, expect, it } from "vitest";
import {
  ONE_COLUMN_LAYOUT_SCALE,
  TWO_COLUMN_LAYOUT_SCALE,
  adaptPresentationForColumnChange,
  getColumnLayoutScale,
  getEffectiveColumnCount,
} from "./layout-scale.js";

describe("layout-scale", () => {
  it("resolves effective column count treating scroll as 1-column", () => {
    expect(getEffectiveColumnCount("scroll", 2)).toBe(1);
    expect(getEffectiveColumnCount("scroll", 1)).toBe(1);
    expect(getEffectiveColumnCount("paginated", 1)).toBe(1);
    expect(getEffectiveColumnCount("paginated", 2)).toBe(2);
    expect(getEffectiveColumnCount(undefined, undefined)).toBe(2);
    expect(getColumnLayoutScale(1)).toBe(ONE_COLUMN_LAYOUT_SCALE);
    expect(getColumnLayoutScale(2)).toBe(TWO_COLUMN_LAYOUT_SCALE);
  });

  it("adapts margins, measureCh, and lineHeight reversibly between 2-column and 1-column", () => {
    const startTwoCol = {
      layout: "paginated" as const,
      columnCount: 2 as const,
      margins: 24,
      measureCh: 56,
      lineHeight: 1.5,
      fontSize: 18,
      letterSpacing: 0.02,
      textAlign: "justify" as const,
    };

    const toOneCol = adaptPresentationForColumnChange(startTwoCol, { columnCount: 1 });
    expect(toOneCol).toEqual({
      layout: "paginated",
      columnCount: 1,
      margins: 48,
      measureCh: 70,
      lineHeight: 1.6,
      fontSize: 18,
      letterSpacing: 0.02,
      textAlign: "justify",
    });

    const backToTwoCol = adaptPresentationForColumnChange(toOneCol, { columnCount: 2 });
    expect(backToTwoCol).toEqual(startTwoCol);
  });

  it("handles edge cases: zero margins, scroll toggle, clamping, and explicit overrides", () => {
    // Zero margin stays zero on both views while measure and lineHeight still adapt
    const zeroToOne = adaptPresentationForColumnChange(
      { layout: "paginated", columnCount: 2, margins: 0, measureCh: 40, lineHeight: 1.4 },
      { columnCount: 1 },
    );
    expect(zeroToOne).toMatchObject({ margins: 0, measureCh: 50, lineHeight: 1.5 });

    // Switching to scroll adapts 2-col -> 1-col scale automatically
    const toScroll = adaptPresentationForColumnChange(
      { layout: "paginated", columnCount: 2, margins: 48, measureCh: 72, lineHeight: 1.5 },
      { layout: "scroll" },
    );
    expect(toScroll).toMatchObject({
      layout: "scroll",
      columnCount: 2,
      margins: 96,
      measureCh: 90,
      lineHeight: 1.6,
    });

    // Explicit values in patch win over adapted values
    const explicit = adaptPresentationForColumnChange(
      { layout: "paginated", columnCount: 2, margins: 24, measureCh: 56, lineHeight: 1.5 },
      { columnCount: 1, margins: 12, measureCh: 64 },
    );
    expect(explicit).toMatchObject({ margins: 12, measureCh: 64, lineHeight: 1.6 });

    // Same effective column count does not scale
    const sameMode = adaptPresentationForColumnChange(
      { layout: "paginated", columnCount: 2, margins: 24, measureCh: 56, lineHeight: 1.5 },
      { margins: 16 },
    );
    expect(sameMode).toMatchObject({ margins: 16, measureCh: 56, lineHeight: 1.5 });

    // lineHeight preserves values up to 3.0 (canonical bounds) and clamps above 3.0
    const adaptedHighLineHeight = adaptPresentationForColumnChange(
      { layout: "paginated", columnCount: 2, margins: 24, measureCh: 56, lineHeight: 2.8 },
      { columnCount: 1 },
    );
    expect(adaptedHighLineHeight.lineHeight).toBe(2.9);

    const clampedLineHeight = adaptPresentationForColumnChange(
      { layout: "paginated", columnCount: 2, margins: 24, measureCh: 56, lineHeight: 3.0 },
      { columnCount: 1 },
    );
    expect(clampedLineHeight.lineHeight).toBe(3.0);
  });
});
