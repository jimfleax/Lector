/**
 * Pure normalized (0..1) page-space coordinate helpers for PDF annotations and locations.
 *
 * Normalized coordinates are stored relative to the page's unrotated cropBox
 * bottom-left origin in `[0, 1] x [0, 1]`, making them invariant to zoom scale,
 * page rotation (`0 | 90 | 180 | 270`), and cropBox offsets.
 */

export type NormalizedRect = readonly [x1: number, y1: number, x2: number, y2: number];
export type PageRotation = 0 | 90 | 180 | 270;

export interface PdfCropBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ViewportRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PdfPageGeometry {
  readonly cropBox: PdfCropBox;
  readonly rotation: PageRotation;
  readonly scale: number;
}

export function normalizeRotation(rotation: number): PageRotation {
  if (!Number.isFinite(rotation)) {
    throw new RangeError(`Invalid PDF page rotation: ${rotation}`);
  }
  const snapped = ((Math.round(rotation) % 360) + 360) % 360;
  if (snapped === 0 || snapped === 90 || snapped === 180 || snapped === 270) {
    return snapped;
  }
  throw new RangeError(`Unsupported PDF page rotation (expected multiple of 90): ${rotation}`);
}

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function assertValidGeometry(geometry: PdfPageGeometry): void {
  const { cropBox, scale } = geometry;
  if (!(cropBox.width > 0) || !(cropBox.height > 0)) {
    throw new RangeError(`Invalid PDF cropBox dimensions: ${cropBox.width}x${cropBox.height}`);
  }
  if (!(scale > 0) || !Number.isFinite(scale)) {
    throw new RangeError(`Invalid PDF viewport scale: ${scale}`);
  }
}

export function getRotatedCropDimensions(geometry: PdfPageGeometry): {
  readonly width: number;
  readonly height: number;
} {
  assertValidGeometry(geometry);
  const rotation = normalizeRotation(geometry.rotation);
  const swapped = rotation === 90 || rotation === 270;
  return {
    width: (swapped ? geometry.cropBox.height : geometry.cropBox.width) * geometry.scale,
    height: (swapped ? geometry.cropBox.width : geometry.cropBox.height) * geometry.scale,
  };
}

function cropLocalToViewportPoint(
  rx: number,
  ry: number,
  geometry: PdfPageGeometry,
): readonly [vx: number, vy: number] {
  const { width: w, height: h } = geometry.cropBox;
  const s = geometry.scale;
  switch (normalizeRotation(geometry.rotation)) {
    case 0:
      return [rx * s, (h - ry) * s];
    case 90:
      return [ry * s, rx * s];
    case 180:
      return [(w - rx) * s, ry * s];
    case 270:
      return [(h - ry) * s, (w - rx) * s];
  }
}

function viewportToCropLocalPoint(
  vx: number,
  vy: number,
  geometry: PdfPageGeometry,
): readonly [rx: number, ry: number] {
  const { width: w, height: h } = geometry.cropBox;
  const s = geometry.scale;
  switch (normalizeRotation(geometry.rotation)) {
    case 0:
      return [vx / s, h - vy / s];
    case 90:
      return [vy / s, vx / s];
    case 180:
      return [w - vx / s, vy / s];
    case 270:
      return [w - vy / s, h - vx / s];
  }
}

/**
 * Converts a viewport-space rectangle (top-left origin, rotated & scaled) into
 * a clamped normalized `(0..1)` rectangle in unrotated cropBox space.
 */
export function viewportRectToNormalized(
  rect: ViewportRect,
  geometry: PdfPageGeometry,
): NormalizedRect {
  assertValidGeometry(geometry);
  const { width: w, height: h } = geometry.cropBox;
  const [rxA, ryA] = viewportToCropLocalPoint(rect.x, rect.y, geometry);
  const [rxB, ryB] = viewportToCropLocalPoint(rect.x + rect.width, rect.y + rect.height, geometry);
  const x1 = clampUnit(Math.min(rxA, rxB) / w);
  const y1 = clampUnit(Math.min(ryA, ryB) / h);
  const x2 = clampUnit(Math.max(rxA, rxB) / w);
  const y2 = clampUnit(Math.max(ryA, ryB) / h);
  return [x1, y1, x2, y2];
}

/**
 * Converts a normalized `(0..1)` rectangle in unrotated cropBox space into a
 * viewport-space rectangle (top-left origin, rotated & scaled).
 */
export function normalizedRectToViewport(
  rect: NormalizedRect,
  geometry: PdfPageGeometry,
): ViewportRect {
  assertValidGeometry(geometry);
  const { width: w, height: h } = geometry.cropBox;
  const nx1 = clampUnit(Math.min(rect[0], rect[2]));
  const ny1 = clampUnit(Math.min(rect[1], rect[3]));
  const nx2 = clampUnit(Math.max(rect[0], rect[2]));
  const ny2 = clampUnit(Math.max(rect[1], rect[3]));

  const [vxA, vyA] = cropLocalToViewportPoint(nx1 * w, ny1 * h, geometry);
  const [vxB, vyB] = cropLocalToViewportPoint(nx2 * w, ny2 * h, geometry);

  const minX = Math.min(vxA, vxB);
  const minY = Math.min(vyA, vyB);
  return {
    x: minX,
    y: minY,
    width: Math.max(vxA, vxB) - minX,
    height: Math.max(vyA, vyB) - minY,
  };
}

/**
 * Converts a raw PDF user-space rectangle `[x1, y1, x2, y2]` to normalized `(0..1)`
 * cropBox space, accounting for non-zero cropBox origins.
 */
export function pdfUserRectToNormalized(
  userRect: readonly [number, number, number, number],
  cropBox: PdfCropBox,
): NormalizedRect {
  if (!(cropBox.width > 0) || !(cropBox.height > 0)) {
    throw new RangeError(`Invalid PDF cropBox dimensions: ${cropBox.width}x${cropBox.height}`);
  }
  const nx1 = clampUnit((Math.min(userRect[0], userRect[2]) - cropBox.x) / cropBox.width);
  const ny1 = clampUnit((Math.min(userRect[1], userRect[3]) - cropBox.y) / cropBox.height);
  const nx2 = clampUnit((Math.max(userRect[0], userRect[2]) - cropBox.x) / cropBox.width);
  const ny2 = clampUnit((Math.max(userRect[1], userRect[3]) - cropBox.y) / cropBox.height);
  return [nx1, ny1, nx2, ny2];
}
