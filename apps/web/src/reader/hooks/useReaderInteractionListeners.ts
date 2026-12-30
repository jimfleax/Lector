import { useEffect, useRef } from "react";
import { ActivityTracker } from "../../activity/ActivityTracker.js";
import type { ActivityApiClient } from "../../activity/api.js";
import { type IdleWatchdog, createIdleWatchdog } from "../screen-awake-idle.js";

export interface UseReaderInteractionListenersOptions {
  readonly bookId: string;
  readonly activityApi?:
    | Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">
    | undefined;
  readonly screenAwakeWatchActive: boolean;
  readonly idleTimeoutMs: number;
  readonly onActivityFlushed?: (() => void) | undefined;
  readonly onTimerPausedForIdleChange: (paused: boolean) => void;
  readonly onScreenAwakeIdleChange: (idle: boolean) => void;
}

export interface UseReaderInteractionListenersResult {
  readonly trackerRef: React.MutableRefObject<ActivityTracker | null>;
  readonly idleWatchdogRef: React.MutableRefObject<IdleWatchdog | null>;
  readonly lastPdfPageRef: React.MutableRefObject<number | null>;
}

const ACTIVITY_INTERACTION_THROTTLE_MS = 15_000;
const WATCHDOG_INTERACTION_THROTTLE_MS = 5_000;

/**
 * Consolidates ActivityTracker and Screen-Awake IdleWatchdog onto a single set
 * of document interaction/visibility listeners (RD-08).
 */
export function useReaderInteractionListeners({
  bookId,
  activityApi,
  screenAwakeWatchActive,
  idleTimeoutMs,
  onActivityFlushed,
  onTimerPausedForIdleChange,
  onScreenAwakeIdleChange,
}: UseReaderInteractionListenersOptions): UseReaderInteractionListenersResult {
  const trackerRef = useRef<ActivityTracker | null>(null);
  const idleWatchdogRef = useRef<IdleWatchdog | null>(null);
  const lastPdfPageRef = useRef<number | null>(null);

  const idleTimeoutMsRef = useRef(idleTimeoutMs);
  idleTimeoutMsRef.current = idleTimeoutMs;
  const onActivityFlushedRef = useRef(onActivityFlushed);
  onActivityFlushedRef.current = onActivityFlushed;
  const onTimerPausedRef = useRef(onTimerPausedForIdleChange);
  onTimerPausedRef.current = onTimerPausedForIdleChange;
  const onScreenAwakeIdleRef = useRef(onScreenAwakeIdleChange);
  onScreenAwakeIdleRef.current = onScreenAwakeIdleChange;

  // Keep tracker lifecycle scoped to activityApi + bookId.
  useEffect(() => {
    if (!activityApi) {
      trackerRef.current = null;
      onTimerPausedRef.current(false);
      return;
    }
    onTimerPausedRef.current(false);
    const tracker = new ActivityTracker({
      api: activityApi,
      bookId,
      source: "web",
      onIdleStateChange: (paused) => {
        if (!paused) {
          onScreenAwakeIdleRef.current(false);
          idleWatchdogRef.current?.reset();
        }
        onTimerPausedRef.current(paused);
      },
    });
    tracker.setIdleTimeoutMs(idleTimeoutMsRef.current);
    trackerRef.current = tracker;
    lastPdfPageRef.current = null;

    return () => {
      void tracker
        .dispose()
        .then((session) => {
          if (session !== null) {
            onActivityFlushedRef.current?.();
          }
        })
        .catch(() => {});
      if (trackerRef.current === tracker) {
        trackerRef.current = null;
      }
    };
  }, [activityApi, bookId]);

  useEffect(() => {
    trackerRef.current?.setIdleTimeoutMs(idleTimeoutMs);
    idleWatchdogRef.current?.setTimeoutMs(idleTimeoutMs);
  }, [idleTimeoutMs]);

  // Keep IdleWatchdog lifecycle scoped to screenAwakeWatchActive.
  useEffect(() => {
    if (!screenAwakeWatchActive) {
      idleWatchdogRef.current?.dispose();
      idleWatchdogRef.current = null;
      onScreenAwakeIdleRef.current(false);
      return;
    }
    onScreenAwakeIdleRef.current(false);
    const watchdog = createIdleWatchdog({
      timeoutMs: idleTimeoutMsRef.current,
      onIdleChange: (idle) => onScreenAwakeIdleRef.current(idle),
    });
    idleWatchdogRef.current = watchdog;
    if (typeof document !== "undefined" && document.hidden) {
      watchdog.setHidden(true);
    }
    watchdog.start();

    return () => {
      watchdog.dispose();
      if (idleWatchdogRef.current === watchdog) {
        idleWatchdogRef.current = null;
      }
    };
  }, [screenAwakeWatchActive]);

  // Single document listener set fanning out to both consumers with independent throttles.
  const hasAnyConsumer = Boolean(activityApi) || screenAwakeWatchActive;
  useEffect(() => {
    if (!hasAnyConsumer || typeof document === "undefined") {
      return;
    }

    const handleVisibilityChange = () => {
      const hidden = document.hidden;
      trackerRef.current?.setHidden(hidden);
      idleWatchdogRef.current?.setHidden(hidden);
    };

    let lastActivityMs = 0;
    let lastWatchdogMs = 0;
    const handleInteraction = () => {
      if (document.hidden) {
        return;
      }
      const nowMs = Date.now();
      const tracker = trackerRef.current;
      if (tracker && nowMs - lastActivityMs >= ACTIVITY_INTERACTION_THROTTLE_MS) {
        lastActivityMs = nowMs;
        tracker.recordEvent(undefined, undefined, { isNavigation: false });
      }
      const watchdog = idleWatchdogRef.current;
      if (watchdog && nowMs - lastWatchdogMs >= WATCHDOG_INTERACTION_THROTTLE_MS) {
        lastWatchdogMs = nowMs;
        watchdog.recordActivity(false);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("scroll", handleInteraction, { capture: true, passive: true });
    document.addEventListener("keydown", handleInteraction, { passive: true });
    document.addEventListener("pointerdown", handleInteraction, { passive: true });

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("scroll", handleInteraction, { capture: true });
      document.removeEventListener("keydown", handleInteraction);
      document.removeEventListener("pointerdown", handleInteraction);
    };
  }, [hasAnyConsumer]);

  return { trackerRef, idleWatchdogRef, lastPdfPageRef };
}
