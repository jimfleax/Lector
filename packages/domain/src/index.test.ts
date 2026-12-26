import { describe, expect, it } from "vitest";
import { normalizeProgress } from "./index.js";

describe("normalizeProgress", () => {
  it("clamps values into [0, 1]", () => {
    expect(normalizeProgress(-0.2)).toBe(0);
    expect(normalizeProgress(0)).toBe(0);
    expect(normalizeProgress(0.45)).toBe(0.45);
    expect(normalizeProgress(1.5)).toBe(1);
    expect(normalizeProgress(Number.NaN)).toBe(0);
  });
});
