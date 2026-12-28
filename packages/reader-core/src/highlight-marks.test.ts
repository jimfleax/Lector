import { describe, expect, it } from "vitest";
import {
  DARK_HIGHLIGHT_BG,
  LIGHT_HIGHLIGHT_BG,
  findQuoteRangeInText,
  resolveHighlightBackground,
} from "./highlight-marks.js";

describe("highlight-marks", () => {
  it("resolves theme-aware background colors for light and dark themes", () => {
    expect(resolveHighlightBackground("yellow", false)).toBe(LIGHT_HIGHLIGHT_BG.yellow);
    expect(resolveHighlightBackground("blue", true)).toBe(DARK_HIGHLIGHT_BG.blue);
    expect(resolveHighlightBackground("pink", false)).toBe(LIGHT_HIGHLIGHT_BG.pink);
    expect(resolveHighlightBackground("unknown", false)).toBe(LIGHT_HIGHLIGHT_BG.yellow);
  });

  it("matches exact quotes and collapses whitespace across line breaks", () => {
    const text = "The fog rolled\n   over the harbor, leaving quiet lanterns.";
    const match = findQuoteRangeInText(text, "rolled over the harbor");
    expect(match).not.toBeNull();
    expect(text.slice(match?.start ?? 0, match?.end ?? 0)).toBe("rolled\n   over the harbor");
  });

  it("disambiguates repeated quotes using prefix and suffix context", () => {
    const text = "First calm light touched the river. Later a bright light touched the old window.";
    const second = findQuoteRangeInText(text, "light", "bright", "touched the old");
    expect(second).not.toBeNull();
    expect(text.slice(0, second?.start ?? 0).endsWith("bright ")).toBe(true);
  });

  it("returns null for blank or missing quotes", () => {
    expect(findQuoteRangeInText("Hello world", "   ")).toBeNull();
    expect(findQuoteRangeInText("Hello world", "absent")).toBeNull();
  });
});
