/**
 * @lector/sync-core — Bounded exponential backoff with jitter.
 *
 * Formula: min(60_000, 1_000 * 2^min(retryCount, 6)) * [0.75..1.25]
 */

export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
export const BACKOFF_MAX_EXPONENT = 6;
export const BACKOFF_JITTER_MIN = 0.75;
export const BACKOFF_JITTER_RANGE = 0.5;

export function computeRetryBackoffMs(retryCount: number, random?: () => number): number {
  const safeRetryCount = Number.isFinite(retryCount) ? Math.max(0, Math.trunc(retryCount)) : 0;
  const exponent = Math.min(safeRetryCount, BACKOFF_MAX_EXPONENT);
  const baseDelayMs = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent);

  const rawSample = random ? random() : 0.5;
  const clampedSample = Number.isFinite(rawSample) ? Math.min(1, Math.max(0, rawSample)) : 0.5;
  const jitterFactor = BACKOFF_JITTER_MIN + clampedSample * BACKOFF_JITTER_RANGE;

  return Math.round(baseDelayMs * jitterFactor);
}
