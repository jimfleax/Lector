import { type RefObject, useEffect, useRef } from "react";

export type EdgeTapThreshold = "narrow" | "medium" | "wide";

export const DEFAULT_EDGE_TAP_THRESHOLD: EdgeTapThreshold = "medium";

export const EDGE_TAP_THRESHOLD_RATIOS: Readonly<Record<EdgeTapThreshold, number>> = {
  narrow: 0.12,
  medium: 0.18,
  wide: 0.26,
};

export const EDGE_TAP_THRESHOLDS: readonly EdgeTapThreshold[] = ["narrow", "medium", "wide"];

export const DEFAULT_EDGE_TAP_RATIO = EDGE_TAP_THRESHOLD_RATIOS[DEFAULT_EDGE_TAP_THRESHOLD];
export const DEFAULT_VERTICAL_ZONE_RATIO = 0.25;
export const DEFAULT_SWIPE_MIN_DISTANCE_PX = 60;
export const DEFAULT_SWIPE_DIRECTION_RATIO = 1.5;
export const DEFAULT_TAP_MAX_MOVE_PX = 12;

export const IFRAME_TOUCH_EVENT_NAME = "lector-reader-iframe-touch";

export interface IframeTouchTapDetail {
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
}

export function isEdgeTapThreshold(value: unknown): value is EdgeTapThreshold {
  return value === "narrow" || value === "medium" || value === "wide";
}

export function resolveEdgeTapRatio(threshold: EdgeTapThreshold): number {
  return EDGE_TAP_THRESHOLD_RATIOS[threshold] ?? DEFAULT_EDGE_TAP_RATIO;
}

const INTERACTIVE_SELECTOR =
  "button, a, input, select, textarea, [role=button], [role=slider], [contenteditable], [data-no-touch-nav]";

export type ReaderTouchNavAction =
  "prev-page" | "next-page" | "center-tap" | "top-tap" | "bottom-tap";

export interface TouchNavTargetLike {
  readonly closest?: ((selector: string) => unknown) | undefined;
}

export interface TouchNavPoint {
  readonly x: number;
  readonly y: number;
}

export interface TouchNavGestureInput {
  readonly start: TouchNavPoint;
  readonly end: TouchNavPoint;
  readonly containerWidth: number;
  readonly containerHeight?: number | undefined;
  readonly verticalZoneRatio?: number | undefined;
  readonly edgeRatio?: number | undefined;
  readonly swipeMinDistancePx?: number | undefined;
  readonly swipeDirectionRatio?: number | undefined;
  readonly tapMaxMovePx?: number | undefined;
}

/**
 * Pure helper to decide whether a touch gesture started inside an interactive
 * control that should handle the event itself.
 */
export function isTouchNavInteractiveTarget(
  target: EventTarget | TouchNavTargetLike | null,
): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  const el = target as TouchNavTargetLike;
  if (typeof el.closest !== "function") {
    return false;
  }
  return Boolean(el.closest(INTERACTIVE_SELECTOR));
}

/**
 * Pure classifier for a completed single-finger touch gesture.
 *
 * - Horizontal swipe (`|dx| >= 60px` and `|dx| >= |dy| * 1.5`):
 *   swipe left (`dx < 0`) => next page, swipe right (`dx > 0`) => prev page.
 * - Small-delta tap (`|dx| <= 12px` and `|dy| <= 12px`):
 *   left edge (~18%) => prev page, right edge (~18%) => next page,
 *   center (~64%) => center-tap (caller may ignore or toggle chrome).
 */
export function classifyTouchNavGesture(input: TouchNavGestureInput): ReaderTouchNavAction | null {
  const {
    start,
    end,
    containerWidth,
    containerHeight,
    verticalZoneRatio = DEFAULT_VERTICAL_ZONE_RATIO,
    edgeRatio = DEFAULT_EDGE_TAP_RATIO,
    swipeMinDistancePx = DEFAULT_SWIPE_MIN_DISTANCE_PX,
    swipeDirectionRatio = DEFAULT_SWIPE_DIRECTION_RATIO,
    tapMaxMovePx = DEFAULT_TAP_MAX_MOVE_PX,
  } = input;

  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return null;
  }
  if (
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(end.x) ||
    !Number.isFinite(end.y)
  ) {
    return null;
  }

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  if (absDx >= swipeMinDistancePx && absDx >= absDy * swipeDirectionRatio) {
    return dx < 0 ? "next-page" : "prev-page";
  }

  if (absDx <= tapMaxMovePx && absDy <= tapMaxMovePx) {
    if (
      containerHeight !== undefined &&
      Number.isFinite(containerHeight) &&
      containerHeight > 0 &&
      verticalZoneRatio > 0
    ) {
      const zonePx = containerHeight * verticalZoneRatio;
      if (start.y <= zonePx) {
        return "top-tap";
      }
      if (start.y >= containerHeight - zonePx) {
        return "bottom-tap";
      }
    }
    const edgePx = containerWidth * edgeRatio;
    if (start.x <= edgePx) {
      return "prev-page";
    }
    if (start.x >= containerWidth - edgePx) {
      return "next-page";
    }
    return "center-tap";
  }

  return null;
}

export interface UseReaderTouchNavOptions {
  readonly enabled?: boolean | undefined;
  readonly enableVerticalZones?: boolean | undefined;
  readonly verticalZoneRatio?: number | undefined;
  readonly onPrevPage?: (() => void) | undefined;
  readonly onNextPage?: (() => void) | undefined;
  readonly onCenterTap?: (() => void) | undefined;
  readonly onTopTap?: (() => void) | undefined;
  readonly onBottomTap?: (() => void) | undefined;
  readonly hasSelection?: (() => boolean) | undefined;
  readonly edgeRatio?: number | undefined;
  readonly swipeMinDistancePx?: number | undefined;
  readonly swipeDirectionRatio?: number | undefined;
  readonly tapMaxMovePx?: number | undefined;
}

function hasIframeSelection(node: ParentNode | null): boolean {
  if (!node) {
    return false;
  }
  const visited = new WeakSet<ParentNode>();
  const check = (current: ParentNode): boolean => {
    if (visited.has(current)) {
      return false;
    }
    visited.add(current);
    const iframes = current.querySelectorAll?.("iframe") ?? [];
    for (let i = 0; i < iframes.length; i += 1) {
      try {
        const sel = (
          iframes[i] as HTMLIFrameElement | undefined
        )?.contentDocument?.getSelection?.();
        if (sel && sel.toString().trim().length > 0) {
          return true;
        }
      } catch {
        // Ignore opaque-origin iframe errors.
      }
    }
    const foliateViews = current.querySelectorAll?.("foliate-view") ?? [];
    for (let i = 0; i < foliateViews.length; i += 1) {
      const shadow = (foliateViews[i] as { shadowRoot?: ShadowRoot | null } | undefined)
        ?.shadowRoot;
      if (shadow && check(shadow)) {
        return true;
      }
    }
    return false;
  };
  return check(node);
}

function hasActiveTextSelection(
  node: ParentNode | null,
  externalHasSelection?: () => boolean,
): boolean {
  if (externalHasSelection?.()) {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.getSelection === "function") {
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) {
      return true;
    }
  }
  return hasIframeSelection(node);
}

/**
 * Non-intrusive touch page-turn hook for the reader surface.
 * Pair with `touch-pan-y` on the container so vertical scrolling stays native.
 */
export function useReaderTouchNav<T extends HTMLElement>(
  ref: RefObject<T | null>,
  options: UseReaderTouchNavOptions,
): void {
  const {
    enabled = true,
    enableVerticalZones = false,
    verticalZoneRatio = DEFAULT_VERTICAL_ZONE_RATIO,
    onPrevPage,
    onNextPage,
    onCenterTap,
    onTopTap,
    onBottomTap,
    hasSelection,
    edgeRatio = DEFAULT_EDGE_TAP_RATIO,
    swipeMinDistancePx = DEFAULT_SWIPE_MIN_DISTANCE_PX,
    swipeDirectionRatio = DEFAULT_SWIPE_DIRECTION_RATIO,
    tapMaxMovePx = DEFAULT_TAP_MAX_MOVE_PX,
  } = options;

  const handlersRef = useRef({
    onPrevPage,
    onNextPage,
    onCenterTap,
    onTopTap,
    onBottomTap,
    hasSelection,
  });
  handlersRef.current = {
    onPrevPage,
    onNextPage,
    onCenterTap,
    onTopTap,
    onBottomTap,
    hasSelection,
  };

  const configRef = useRef({
    enableVerticalZones,
    verticalZoneRatio,
    edgeRatio,
    swipeMinDistancePx,
    swipeDirectionRatio,
    tapMaxMovePx,
  });
  configRef.current = {
    enableVerticalZones,
    verticalZoneRatio,
    edgeRatio,
    swipeMinDistancePx,
    swipeDirectionRatio,
    tapMaxMovePx,
  };

  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node) {
      return undefined;
    }

    let startPoint: TouchNavPoint | null = null;
    let cancelled = false;

    const reset = () => {
      startPoint = null;
      cancelled = false;
    };

    const dispatchTouchAction = (action: ReaderTouchNavAction | null) => {
      if (action === "prev-page") {
        handlersRef.current.onPrevPage?.();
      } else if (action === "next-page") {
        handlersRef.current.onNextPage?.();
      } else if (action === "center-tap") {
        handlersRef.current.onCenterTap?.();
      } else if (action === "top-tap") {
        handlersRef.current.onTopTap?.();
      } else if (action === "bottom-tap") {
        handlersRef.current.onBottomTap?.();
      }
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        cancelled = true;
        startPoint = null;
        return;
      }
      if (
        hasActiveTextSelection(node, handlersRef.current.hasSelection) ||
        isTouchNavInteractiveTarget(event.target)
      ) {
        reset();
        return;
      }
      const touch = event.touches[0];
      if (!touch) {
        reset();
        return;
      }
      const rect = node.getBoundingClientRect();
      startPoint = {
        x: touch.clientX - rect.left,
        y: touch.clientY - rect.top,
      };
      cancelled = false;
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (event.touches.length > 1) {
        cancelled = true;
        startPoint = null;
      }
    };

    const handleTouchCancel = () => {
      reset();
    };

    const handleTouchEnd = (event: TouchEvent) => {
      if (cancelled || !startPoint) {
        reset();
        return;
      }
      if (event.touches.length > 0 || event.changedTouches.length !== 1) {
        reset();
        return;
      }
      if (hasActiveTextSelection(node, handlersRef.current.hasSelection)) {
        reset();
        return;
      }
      const touch = event.changedTouches[0];
      if (!touch) {
        reset();
        return;
      }
      const rect = node.getBoundingClientRect();
      const action = classifyTouchNavGesture({
        start: startPoint,
        end: {
          x: touch.clientX - rect.left,
          y: touch.clientY - rect.top,
        },
        containerWidth: rect.width,
        containerHeight: configRef.current.enableVerticalZones ? rect.height : undefined,
        verticalZoneRatio: configRef.current.verticalZoneRatio,
        edgeRatio: configRef.current.edgeRatio,
        swipeMinDistancePx: configRef.current.swipeMinDistancePx,
        swipeDirectionRatio: configRef.current.swipeDirectionRatio,
        tapMaxMovePx: configRef.current.tapMaxMovePx,
      });
      reset();
      dispatchTouchAction(action);
    };

    const handleIframeTap = (event: Event) => {
      if (hasActiveTextSelection(node, handlersRef.current.hasSelection)) {
        return;
      }
      const detail = (event as CustomEvent<IframeTouchTapDetail>).detail;
      if (
        !detail ||
        !Number.isFinite(detail.startX) ||
        !Number.isFinite(detail.startY) ||
        !Number.isFinite(detail.endX) ||
        !Number.isFinite(detail.endY)
      ) {
        return;
      }
      const rect = node.getBoundingClientRect();
      const action = classifyTouchNavGesture({
        start: { x: detail.startX - rect.left, y: detail.startY - rect.top },
        end: { x: detail.endX - rect.left, y: detail.endY - rect.top },
        containerWidth: rect.width,
        containerHeight: configRef.current.enableVerticalZones ? rect.height : undefined,
        verticalZoneRatio: configRef.current.verticalZoneRatio,
        edgeRatio: configRef.current.edgeRatio,
        swipeMinDistancePx: configRef.current.swipeMinDistancePx,
        swipeDirectionRatio: configRef.current.swipeDirectionRatio,
        tapMaxMovePx: configRef.current.tapMaxMovePx,
      });
      dispatchTouchAction(action);
    };

    node.addEventListener("touchstart", handleTouchStart, { passive: true });
    node.addEventListener("touchmove", handleTouchMove, { passive: true });
    node.addEventListener("touchend", handleTouchEnd, { passive: true });
    node.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    if (typeof window !== "undefined") {
      window.addEventListener(IFRAME_TOUCH_EVENT_NAME, handleIframeTap);
    }

    return () => {
      node.removeEventListener("touchstart", handleTouchStart);
      node.removeEventListener("touchmove", handleTouchMove);
      node.removeEventListener("touchend", handleTouchEnd);
      node.removeEventListener("touchcancel", handleTouchCancel);
      if (typeof window !== "undefined") {
        window.removeEventListener(IFRAME_TOUCH_EVENT_NAME, handleIframeTap);
      }
    };
  }, [enabled, ref]);
}
