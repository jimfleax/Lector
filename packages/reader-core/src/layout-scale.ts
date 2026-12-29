import type {
  ReaderColumnCount,
  ReaderLayoutMode,
  ReaderPresentationSettings,
} from "./contracts.js";

export interface NumericRangeSpec {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly defaultValue: number;
}

export interface ColumnLayoutScale {
  readonly columnCount: ReaderColumnCount;
  readonly margins: NumericRangeSpec;
  readonly measureCh: NumericRangeSpec;
  readonly defaultLineHeight: number;
}

export const ONE_COLUMN_LAYOUT_SCALE: ColumnLayoutScale = {
  columnCount: 1,
  margins: { min: 0, max: 96, step: 4, defaultValue: 48 },
  measureCh: { min: 50, max: 90, step: 1, defaultValue: 70 },
  defaultLineHeight: 1.6,
};

export const TWO_COLUMN_LAYOUT_SCALE: ColumnLayoutScale = {
  columnCount: 2,
  margins: { min: 0, max: 48, step: 4, defaultValue: 24 },
  measureCh: { min: 40, max: 72, step: 1, defaultValue: 56 },
  defaultLineHeight: 1.5,
};

const LINE_HEIGHT_MIN = 1;
const LINE_HEIGHT_MAX = 2.4;
const LINE_HEIGHT_DELTA = 0.1;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundToStep(value: number, step: number): number {
  return Math.round(value / step) * step;
}

export function getEffectiveColumnCount(
  layout: ReaderLayoutMode | undefined,
  columnCount: ReaderColumnCount | undefined,
): ReaderColumnCount {
  if (layout === "scroll") {
    return 1;
  }
  return columnCount === 1 ? 1 : 2;
}

export function getColumnLayoutScale(columnCount: ReaderColumnCount): ColumnLayoutScale {
  return columnCount === 1 ? ONE_COLUMN_LAYOUT_SCALE : TWO_COLUMN_LAYOUT_SCALE;
}

/**
 * Adapts view-dependent reader preferences (`margins`, `measureCh`, `lineHeight`)
 * when switching between 1-column (or scroll) and 2-column views.
 *
 * Scales are exact inverses over their normal ranges:
 * - `margins`: 2-col [0, 48]px <-> 1-col [0, 96]px (x2 / /2, snapped to 4px)
 * - `measureCh`: 2-col [40, 72]ch <-> 1-col [50, 90]ch (exact 5:4 ratio: x1.25 / x0.8)
 * - `lineHeight`: +/- 0.1 (clamped [1.0, 2.4], snapped to 0.1)
 *
 * `fontSize`, `letterSpacing`, and `textAlign` stay untouched to respect
 * visual acuity and personal style. Any property explicitly provided in `patch`
 * wins over the adapted value.
 */
export function adaptPresentationForColumnChange(
  prev: ReaderPresentationSettings,
  patch: ReaderPresentationSettings,
): ReaderPresentationSettings {
  const prevEffective = getEffectiveColumnCount(prev.layout, prev.columnCount);
  const nextLayout = patch.layout ?? prev.layout;
  const nextColumnCount = patch.columnCount ?? prev.columnCount;
  const nextEffective = getEffectiveColumnCount(nextLayout, nextColumnCount);

  if (prevEffective === nextEffective) {
    return { ...prev, ...patch };
  }

  const targetScale = getColumnLayoutScale(nextEffective);
  const merged: {
    -readonly [K in keyof ReaderPresentationSettings]: ReaderPresentationSettings[K];
  } = {
    ...prev,
    ...patch,
  };

  if (patch.margins === undefined) {
    const baseMargins = prev.margins ?? getColumnLayoutScale(prevEffective).margins.defaultValue;
    const scaledMargins = nextEffective === 1 ? baseMargins * 2 : baseMargins / 2;
    merged.margins = clamp(
      roundToStep(scaledMargins, targetScale.margins.step),
      targetScale.margins.min,
      targetScale.margins.max,
    );
  }

  if (patch.measureCh === undefined) {
    const baseMeasure =
      prev.measureCh ?? getColumnLayoutScale(prevEffective).measureCh.defaultValue;
    const scaledMeasure = nextEffective === 1 ? baseMeasure * 1.25 : baseMeasure * 0.8;
    merged.measureCh = clamp(
      Math.round(scaledMeasure),
      targetScale.measureCh.min,
      targetScale.measureCh.max,
    );
  }

  if (patch.lineHeight === undefined) {
    const baseLineHeight = prev.lineHeight ?? getColumnLayoutScale(prevEffective).defaultLineHeight;
    const nudged =
      nextEffective === 1 ? baseLineHeight + LINE_HEIGHT_DELTA : baseLineHeight - LINE_HEIGHT_DELTA;
    merged.lineHeight = clamp(Math.round(nudged * 10) / 10, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX);
  }

  return merged;
}
