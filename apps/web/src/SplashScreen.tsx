import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useLoaderWakeLock } from "./lib/useLoaderWakeLock.js";

export const SPLASH_TEXT = "Lector";
export const SPLASH_COLOR = "#395fa2";
export const SPLASH_FONT_FAMILY = '"EB Garamond", Georgia, "Times New Roman", serif';
export const SPLASH_INITIAL_DELAY_MS = 180;
export const SPLASH_CHAR_INTERVAL_MS = 135;
export const SPLASH_POST_TYPE_DELAY_MS = 1300;
export const SPLASH_FONT_WAIT_TIMEOUT_MS = 400;
export const SPLASH_EXIT_DURATION_S = 0.42;

export function getTypewriterCompletionMs(
  text: string = SPLASH_TEXT,
  initialDelayMs: number = SPLASH_INITIAL_DELAY_MS,
  charIntervalMs: number = SPLASH_CHAR_INTERVAL_MS,
): number {
  if (text.length === 0) {
    return 0;
  }
  return initialDelayMs + (text.length - 1) * charIntervalMs;
}

export function getMinimumSplashDurationMs(
  text: string = SPLASH_TEXT,
  initialDelayMs: number = SPLASH_INITIAL_DELAY_MS,
  charIntervalMs: number = SPLASH_CHAR_INTERVAL_MS,
  postTypeDelayMs: number = SPLASH_POST_TYPE_DELAY_MS,
): number {
  return getTypewriterCompletionMs(text, initialDelayMs, charIntervalMs) + postTypeDelayMs;
}

export function shouldDismissSplash(state: {
  readonly minDurationMet: boolean;
  readonly isAppReady: boolean;
}): boolean {
  return state.minDurationMet && state.isAppReady;
}

export async function waitForSplashFont(
  timeoutMs: number = SPLASH_FONT_WAIT_TIMEOUT_MS,
): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) {
    return;
  }
  const fontSet = document.fonts;
  if (!fontSet || typeof fontSet.load !== "function") {
    return;
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const loadPromise = fontSet.load(`500 4rem "EB Garamond"`, SPLASH_TEXT).then(
      () => undefined,
      () => undefined,
    );
    const timeoutPromise = new Promise<void>((resolve) => {
      timeoutId = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([loadPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export function useLoaderSettled(enabled: boolean, loading: boolean, graceMs = 180): boolean {
  const [settled, setSettled] = useState(!enabled);
  const sawLoadingRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setSettled(true);
      return;
    }
    if (loading) {
      sawLoadingRef.current = true;
      setSettled(false);
      return;
    }
    if (sawLoadingRef.current) {
      setSettled(true);
      return;
    }
    const timer = setTimeout(() => {
      setSettled(true);
    }, graceMs);
    return () => clearTimeout(timer);
  }, [enabled, loading, graceMs]);

  return !enabled || settled;
}

export interface SplashLoadingBarProps {
  readonly label?: string | undefined;
  readonly color?: string | undefined;
  readonly trackColor?: string | undefined;
  readonly labelColor?: string | undefined;
  readonly width?: number | undefined;
}

export function SplashLoadingBar({
  label = "Preparing your library…",
  color = SPLASH_COLOR,
  trackColor = "rgba(57, 95, 162, 0.16)",
  labelColor = "rgba(57, 95, 162, 0.78)",
  width = 96,
}: SplashLoadingBarProps) {
  useLoaderWakeLock(true);
  const prefersReducedMotion = useReducedMotion() === true;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "0.65rem",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "relative",
          width,
          height: 2,
          borderRadius: 999,
          backgroundColor: trackColor,
          overflow: "hidden",
        }}
      >
        <motion.div
          initial={prefersReducedMotion ? { x: 0, scaleX: 1 } : { x: "-100%" }}
          animate={prefersReducedMotion ? { opacity: [0.45, 0.9, 0.45] } : { x: "100%" }}
          transition={{
            duration: prefersReducedMotion ? 1.8 : 1.35,
            repeat: Number.POSITIVE_INFINITY,
            ease: "easeInOut",
          }}
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: 999,
            backgroundColor: color,
            transformOrigin: "center",
          }}
        />
      </div>
      <span
        aria-live="polite"
        style={{
          fontFamily: SPLASH_FONT_FAMILY,
          fontSize: "0.95rem",
          letterSpacing: "0.02em",
          color: labelColor,
          whiteSpace: "nowrap",
        }}
      >
        {label}
      </span>
    </div>
  );
}

export interface SplashScreenProps {
  readonly isAppReady: boolean;
  readonly loadingMessage?: string | undefined;
  readonly onComplete: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function SplashScreen({ isAppReady, loadingMessage, onComplete }: SplashScreenProps) {
  useLoaderWakeLock(true);
  const prefersReducedMotion = useReducedMotion() === true;
  const [fontReady, setFontReady] = useState(false);
  const [visibleCount, setVisibleCount] = useState(0);
  const [minDurationMet, setMinDurationMet] = useState(false);
  const [caretVisible, setCaretVisible] = useState(true);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    const body = document.body;
    root.classList.add("lector-splash-lock");
    const prevRootOverflow = root.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    root.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      root.classList.remove("lector-splash-lock");
      root.style.overflow = prevRootOverflow;
      body.style.overflow = prevBodyOverflow;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void waitForSplashFont().then(() => {
      if (!cancelled) {
        setFontReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!fontReady) {
      return;
    }
    if (prefersReducedMotion) {
      setVisibleCount(SPLASH_TEXT.length);
      setCaretVisible(false);
      return;
    }
    if (visibleCount >= SPLASH_TEXT.length) {
      return;
    }
    const delay = visibleCount === 0 ? SPLASH_INITIAL_DELAY_MS : SPLASH_CHAR_INTERVAL_MS;
    const timer = setTimeout(() => {
      setVisibleCount((count) => Math.min(count + 1, SPLASH_TEXT.length));
    }, delay);
    return () => clearTimeout(timer);
  }, [fontReady, prefersReducedMotion, visibleCount]);

  const typingComplete = visibleCount >= SPLASH_TEXT.length;

  useEffect(() => {
    if (!typingComplete) {
      return;
    }
    const holdTimer = setTimeout(() => {
      setMinDurationMet(true);
    }, SPLASH_POST_TYPE_DELAY_MS);
    const caretTimer = prefersReducedMotion
      ? undefined
      : setTimeout(() => {
          setCaretVisible(false);
        }, 420);
    return () => {
      clearTimeout(holdTimer);
      if (caretTimer !== undefined) {
        clearTimeout(caretTimer);
      }
    };
  }, [prefersReducedMotion, typingComplete]);

  useEffect(() => {
    if (!completedRef.current && shouldDismissSplash({ minDurationMet, isAppReady })) {
      completedRef.current = true;
      onCompleteRef.current();
    }
  }, [isAppReady, minDurationMet]);

  const showExtendedWait = minDurationMet && !isAppReady;
  const displayedText = SPLASH_TEXT.slice(0, visibleCount);

  return (
    <motion.div
      aria-label="Loading Lector"
      onContextMenu={(event) => event.preventDefault()}
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{
        opacity: 0,
        pointerEvents: "none",
        transition: { duration: SPLASH_EXIT_DURATION_S, ease: EASE_OUT_EXPO },
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#ffffff",
        color: SPLASH_COLOR,
        padding: "clamp(1rem, 4vw, 2rem)",
        boxSizing: "border-box",
        overflow: "hidden",
        touchAction: "none",
      }}
    >
      <span
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {SPLASH_TEXT}
      </span>

      <div
        aria-hidden="true"
        style={{
          position: "relative",
          display: "inline-flex",
          alignItems: "baseline",
          fontFamily: SPLASH_FONT_FAMILY,
          fontSize: "clamp(2.5rem, 11vw, 6.25rem)",
          fontWeight: 500,
          letterSpacing: "0.03em",
          lineHeight: 1.05,
          color: SPLASH_COLOR,
          userSelect: "none",
        }}
      >
        <span style={{ visibility: "hidden", whiteSpace: "pre" }}>{SPLASH_TEXT}</span>

        <span
          style={{
            position: "absolute",
            inset: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "flex-start",
            whiteSpace: "pre",
          }}
        >
          <span>{displayedText}</span>
          {!prefersReducedMotion && (
            <motion.span
              initial={{ opacity: 0.9 }}
              animate={caretVisible ? { opacity: [1, 1, 0, 0] } : { opacity: 0 }}
              transition={
                caretVisible
                  ? {
                      duration: 0.9,
                      repeat: Number.POSITIVE_INFINITY,
                      ease: "linear",
                      times: [0, 0.5, 0.5, 1],
                    }
                  : { duration: 0.35, ease: "easeOut" }
              }
              style={{
                display: "inline-block",
                width: "2px",
                height: "0.8em",
                marginLeft: "0.06em",
                borderRadius: "1px",
                backgroundColor: SPLASH_COLOR,
                transform: "translateY(0.03em)",
              }}
            />
          )}
        </span>
      </div>

      <div
        style={{
          position: "absolute",
          bottom: "max(clamp(2.5rem, 10dvh, 5rem), calc(env(safe-area-inset-bottom) + 2rem))",
          left: "50%",
          transform: "translateX(-50%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "0.75rem",
          minHeight: "2.5rem",
        }}
      >
        <AnimatePresence>
          {showExtendedWait && (
            <motion.div
              key="splash-extended-loader"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
            >
              <SplashLoadingBar label={loadingMessage ?? "Preparing your library…"} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
