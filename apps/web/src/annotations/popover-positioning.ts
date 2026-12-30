import type { SelectionViewportRect } from "@lector/reader-core";

export interface FloatingStripPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: "above" | "below";
}

/**
 * Computes a viewport-clamped floating position anchored above a selection rect
 * (flipping below when close to the top edge).
 */
export function computeFloatingStripPosition(
  rect: SelectionViewportRect,
  viewportWidth: number,
  viewportHeight: number,
  stripWidth = 440,
  stripHeight = 46,
  margin = 12,
  gap = 10,
): FloatingStripPosition {
  const effectiveWidth = Math.min(stripWidth, Math.max(200, viewportWidth - margin * 2));
  const centerX = rect.left + rect.width / 2;
  const rawLeft = centerX - effectiveWidth / 2;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));

  const aboveTop = rect.top - stripHeight - gap;
  const belowTop = rect.top + rect.height + gap;
  const fitsAbove = aboveTop >= margin;
  const maxTop = Math.max(margin, viewportHeight - stripHeight - margin);
  if (fitsAbove) {
    return { top: Math.min(aboveTop, maxTop), left, placement: "above" };
  }
  return { top: Math.max(margin, Math.min(belowTop, maxTop)), left, placement: "below" };
}

export interface FloatingLookupPositionInput {
  readonly rect: SelectionViewportRect;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly expanded: boolean;
  readonly measuredHeight?: number | undefined;
  readonly lockedPlacement?: "above" | "below" | undefined;
  readonly margin?: number | undefined;
  readonly gap?: number | undefined;
}

export interface FloatingLookupPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: "above" | "below";
  readonly arrowLeft: number;
  readonly maxBodyHeight: number;
  readonly effectiveWidth: number;
}

const COMPACT_CAPSULE_WIDTH = 200;
const EXPANDED_CARD_WIDTH = 360;
const COMPACT_FALLBACK_HEIGHT = 38;
const EXPANDED_FALLBACK_HEIGHT = 260;
const EXPANDED_CHROME_HEIGHT = 124;

/**
 * Computes viewport-clamped position, caret offset, placement direction, and
 * safe scrollable body height for the compact/expanded Selection Lookup Popover.
 */
export function computeFloatingLookupPosition(
  input: FloatingLookupPositionInput,
): FloatingLookupPosition {
  const {
    rect,
    viewportWidth,
    viewportHeight,
    expanded,
    measuredHeight,
    lockedPlacement,
    margin = 12,
    gap = 10,
  } = input;

  const isMobile = viewportWidth < 640;
  const desiredWidth = expanded ? EXPANDED_CARD_WIDTH : COMPACT_CAPSULE_WIDTH;
  const effectiveWidth = Math.min(desiredWidth, Math.max(168, viewportWidth - margin * 2));
  const targetHeight =
    measuredHeight !== undefined && measuredHeight > 0
      ? measuredHeight
      : expanded
        ? EXPANDED_FALLBACK_HEIGHT
        : COMPACT_FALLBACK_HEIGHT;

  const spaceAbove = Math.max(0, rect.top - margin - gap);
  const spaceBelow = Math.max(0, viewportHeight - (rect.top + rect.height) - margin - gap);

  let placement: "above" | "below";
  if (lockedPlacement) {
    placement = lockedPlacement;
  } else if (expanded) {
    const comfortBelow = Math.min(targetHeight, 260);
    if (spaceBelow >= comfortBelow || spaceBelow >= spaceAbove) {
      placement = "below";
    } else {
      placement = "above";
    }
  } else {
    placement = spaceAbove >= targetHeight ? "above" : "below";
  }

  const availableSpace = placement === "below" ? spaceBelow : spaceAbove;
  const desktopBodyCap = 280;
  const mobileBodyCap = Math.max(140, Math.min(260, Math.floor(viewportHeight * 0.38)));
  const bodyCap = isMobile ? mobileBodyCap : desktopBodyCap;
  const maxBodyHeight = Math.max(
    110,
    Math.min(bodyCap, Math.floor(availableSpace - EXPANDED_CHROME_HEIGHT)),
  );

  const effectiveHeight = expanded
    ? Math.min(targetHeight, Math.max(EXPANDED_CHROME_HEIGHT + 110, availableSpace))
    : targetHeight;

  const rawTop =
    placement === "below" ? rect.top + rect.height + gap : rect.top - effectiveHeight - gap;
  const maxTop = Math.max(margin, viewportHeight - effectiveHeight - margin);
  const top = Math.max(margin, Math.min(rawTop, maxTop));

  const centerX = rect.left + rect.width / 2;
  const rawLeft = centerX - effectiveWidth / 2;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));

  const minArrow = Math.min(22, effectiveWidth / 2);
  const arrowLeft = Math.max(minArrow, Math.min(centerX - left, effectiveWidth - minArrow));

  return { top, left, placement, arrowLeft, maxBodyHeight, effectiveWidth };
}
