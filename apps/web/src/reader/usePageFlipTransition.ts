import type { ReaderLayoutMode } from "@lector/reader-core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PageTurnAnimation } from "./useReaderPreferences.js";

export const PAGE_FLIP_DURATION_MS = 280;
export const PAGE_FLIP_STEP_MIDPOINT_MS = 115;
export const PAGE_CONTENT_SETTLE_MS = 180;

export type PageFlipDirection = "next" | "prev";

export interface PageFlipState {
  readonly id: number;
  readonly direction: PageFlipDirection;
}

export interface ResolveEffectivePageTurnModeInput {
  readonly preferred: PageTurnAnimation;
  readonly layout: ReaderLayoutMode | undefined;
  readonly showPagination: boolean;
  readonly reducedMotion: boolean;
}

/**
 * Resolves the effective page-turn transition mode respecting layout,
 * format capabilities, and `prefers-reduced-motion`.
 */
export function resolveEffectivePageTurnMode(
  input: ResolveEffectivePageTurnModeInput,
): PageTurnAnimation {
  if (input.reducedMotion || !input.showPagination || input.layout === "scroll") {
    return "off";
  }
  return input.preferred;
}

/**
 * Matches foliate-js's portrait/narrow collapse so a 2-column spine leaf only
 * runs when the viewport actually renders a 2-column spread.
 */
export function resolvePageFlipColumns(
  configuredColumns: 1 | 2,
  surfaceWidth: number,
  surfaceHeight: number,
): 1 | 2 {
  if (configuredColumns !== 2) {
    return 1;
  }
  if (
    !Number.isFinite(surfaceWidth) ||
    !Number.isFinite(surfaceHeight) ||
    surfaceWidth < 680 ||
    surfaceWidth <= surfaceHeight
  ) {
    return 1;
  }
  return 2;
}

/**
 * Prevents phantom flips when attempting to turn past the start or end of a book.
 */
export function shouldSkipBoundaryFlip(progress: number, delta: -1 | 1): boolean {
  if (!Number.isFinite(progress)) {
    return false;
  }
  const eps = 0.0005;
  if (delta === -1 && progress <= eps) {
    return true;
  }
  if (delta === 1 && progress >= 1 - eps) {
    return true;
  }
  return false;
}

export interface UsePageFlipTransitionOptions {
  readonly mode: PageTurnAnimation;
  readonly progress: number;
  readonly onStep: (delta: -1 | 1) => Promise<void> | void;
}

export interface UsePageFlipTransitionResult {
  readonly flipState: PageFlipState | null;
  readonly settlingDirection: PageFlipDirection | null;
  readonly triggerStep: (delta: -1 | 1) => Promise<void>;
}

/**
 * Orchestrates a quiet, non-blocking CSS 3D page-flip overlay around `onStep`.
 *
 * - Rapid taps cancel the in-flight visual timer and immediately flush any
 *   pending unexecuted step so turns are never dropped.
 * - Non-"flip" modes call `onStep(delta)` directly.
 */
export function usePageFlipTransition(
  options: UsePageFlipTransitionOptions,
): UsePageFlipTransitionResult {
  const { mode, progress, onStep } = options;

  const [flipState, setFlipState] = useState<PageFlipState | null>(null);
  const [settlingDirection, setSettlingDirection] = useState<PageFlipDirection | null>(null);

  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const progressRef = useRef(progress);
  progressRef.current = progress;

  const flipIdRef = useRef(0);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDeltaRef = useRef<-1 | 1 | null>(null);

  const clearTimers = useCallback(() => {
    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
    if (endTimerRef.current !== null) {
      clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
      pendingDeltaRef.current = null;
    };
  }, [clearTimers]);

  useEffect(() => {
    if (mode !== "flip") {
      clearTimers();
      pendingDeltaRef.current = null;
      setFlipState(null);
      setSettlingDirection(null);
    }
  }, [clearTimers, mode]);

  const triggerStep = useCallback(async (delta: -1 | 1): Promise<void> => {
    const currentMode = modeRef.current;
    if (currentMode !== "flip" || shouldSkipBoundaryFlip(progressRef.current, delta)) {
      await onStepRef.current(delta);
      return;
    }

    // If a previous turn hasn't hit its midpoint yet, flush it immediately so no turn is lost.
    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
      const previousDelta = pendingDeltaRef.current;
      pendingDeltaRef.current = null;
      if (previousDelta !== null) {
        void onStepRef.current(previousDelta);
      }
    }
    if (endTimerRef.current !== null) {
      clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }

    const direction: PageFlipDirection = delta === 1 ? "next" : "prev";
    flipIdRef.current += 1;
    const currentId = flipIdRef.current;
    pendingDeltaRef.current = delta;
    setFlipState({ id: currentId, direction });
    setSettlingDirection(null);

    await new Promise<void>((resolve) => {
      stepTimerRef.current = setTimeout(() => {
        stepTimerRef.current = null;
        pendingDeltaRef.current = null;
        setSettlingDirection(direction);
        settleTimerRef.current = setTimeout(() => {
          settleTimerRef.current = null;
          if (flipIdRef.current === currentId) {
            setSettlingDirection(null);
          }
        }, PAGE_CONTENT_SETTLE_MS);
        Promise.resolve(onStepRef.current(delta)).finally(resolve);
      }, PAGE_FLIP_STEP_MIDPOINT_MS);

      endTimerRef.current = setTimeout(() => {
        endTimerRef.current = null;
        if (flipIdRef.current === currentId) {
          setFlipState(null);
        }
      }, PAGE_FLIP_DURATION_MS);
    });
  }, []);

  return { flipState, settlingDirection, triggerStep };
}
