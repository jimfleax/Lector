import { describe, expect, it } from "vitest";
import { READER_PRESENTATION_BOUNDS, clamp, clampProgress } from "./bounds.js";
import { MAX_VALID_WPM, MIN_VALID_WPM, isValidWpm } from "./reading-metrics.js";

describe("bounds", () => {
  it("exports canonical READER_PRESENTATION_BOUNDS", () => {
    expect(READER_PRESENTATION_BOUNDS).toEqual({
      fontSize: [10, 40],
      lineHeight: [1.0, 3.0],
      margins: [0, 96],
    });
  });

  it("clamps numbers to [min, max] and handles non-finite inputs", () => {
    expect(clamp(5, 10, 40)).toBe(10);
    expect(clamp(45, 10, 40)).toBe(40);
    expect(clamp(22, 10, 40)).toBe(22);
    expect(clamp(10, 10, 40)).toBe(10);
    expect(clamp(40, 10, 40)).toBe(40);
    expect(clamp(Number.NaN, 10, 40)).toBe(10);
    expect(clamp(Number.POSITIVE_INFINITY, 10, 40)).toBe(40);
    expect(clamp(Number.NEGATIVE_INFINITY, 10, 40)).toBe(10);
  });

  it("clamps progress to [0, 1] and defaults non-finite values to 0", () => {
    expect(clampProgress(-0.5)).toBe(0);
    expect(clampProgress(0)).toBe(0);
    expect(clampProgress(0.42)).toBe(0.42);
    expect(clampProgress(1)).toBe(1);
    expect(clampProgress(1.5)).toBe(1);
    expect(clampProgress(Number.NaN)).toBe(0);
    expect(clampProgress(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampProgress(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("isValidWpm", () => {
  it("accepts finite numbers within [MIN_VALID_WPM, MAX_VALID_WPM]", () => {
    expect(isValidWpm(MIN_VALID_WPM)).toBe(true);
    expect(isValidWpm(MAX_VALID_WPM)).toBe(true);
    expect(isValidWpm(250)).toBe(true);
  });

  it("rejects out-of-range, non-finite, and non-numeric values", () => {
    expect(isValidWpm(MIN_VALID_WPM - 1)).toBe(false);
    expect(isValidWpm(MAX_VALID_WPM + 1)).toBe(false);
    expect(isValidWpm(Number.NaN)).toBe(false);
    expect(isValidWpm(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidWpm("250")).toBe(false);
    expect(isValidWpm(null)).toBe(false);
    expect(isValidWpm(undefined)).toBe(false);
  });
});
