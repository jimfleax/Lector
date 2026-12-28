import { describe, expect, it } from "vitest";
import {
  DEFAULT_SELECTION_CONTEXT_CHARS,
  extractSelectionContextFromDomText,
  extractSurroundingContext,
  normalizeViewportRect,
} from "./selection-context.js";

describe("selection-context", () => {
  it("clamps prefix and suffix within paragraph boundaries and maxChars", () => {
    const before = "Earlier paragraph that must not leak.\n\nThis is the current opening sentence ";
    const after = " and it concludes neatly here.\n\nNext paragraph stays excluded.";
    const res = extractSelectionContextFromDomText(before, after, 120);

    expect(res.prefix).toBe("This is the current opening sentence");
    expect(res.suffix).toBe("and it concludes neatly here.");
    expect(res.prefix).not.toContain("Earlier paragraph");
    expect(res.suffix).not.toContain("Next paragraph");
  });

  it("extracts up to default 300 chars around an offset range on word boundaries", () => {
    const longBefore = `${"word ".repeat(100)}start `;
    const longAfter = ` end ${"after ".repeat(100)}`;
    const full = `${longBefore}TARGET${longAfter}`;
    const start = longBefore.length;
    const end = start + "TARGET".length;

    const res = extractSurroundingContext(full, start, end);
    expect(res.prefix).toBeDefined();
    expect(res.suffix).toBeDefined();
    expect(res.prefix?.length).toBeLessThanOrEqual(DEFAULT_SELECTION_CONTEXT_CHARS);
    expect(res.suffix?.length).toBeLessThanOrEqual(DEFAULT_SELECTION_CONTEXT_CHARS);
    expect(res.prefix?.endsWith("start")).toBe(true);
    expect(res.suffix?.startsWith("end")).toBe(true);
  });

  it("normalizes viewport rects with iframe offsets and rejects zero/invalid rects", () => {
    expect(normalizeViewportRect({ top: 10, left: 20, width: 100, height: 18 }, 50, 40)).toEqual({
      top: 50,
      left: 70,
      width: 100,
      height: 18,
    });
    expect(normalizeViewportRect({ top: 0, left: 0, width: 0, height: 0 })).toBeUndefined();
    expect(
      normalizeViewportRect({ top: Number.NaN, left: 0, width: 10, height: 10 }),
    ).toBeUndefined();
    expect(normalizeViewportRect(null)).toBeUndefined();
  });
});
