/**
 * @lector/reader-core — Shared numeric clamping helpers and canonical
 * presentation bounds used across reader UI, prefs storage, and sync payloads.
 *
 * RULE: Zero electron, mongoose, hono, persistence, DOM, or node:* imports.
 */

export const READER_PRESENTATION_BOUNDS = {
  fontSize: [10, 40],
  lineHeight: [1.0, 3.0],
  margins: [0, 96],
} as const;

export type ReaderPresentationBounds = typeof READER_PRESENTATION_BOUNDS;

/**
 * Clamps `value` to the inclusive range `[min, max]`.
 * Non-finite inputs (`NaN`, `Infinity`, `-Infinity`) fall back to `min` for `NaN`,
 * or are clamped to the nearest bound for signed infinities.
 */
export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

/**
 * Clamps a reading progress value to `[0, 1]`.
 * Non-finite values (`NaN`, `Infinity`, `-Infinity`) return `0`.
 */
export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}
