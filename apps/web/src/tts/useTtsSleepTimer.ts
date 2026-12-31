import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import type { TtsChannel, TtsPlaybackStatus, TtsSleepTimerMode } from "./types.js";

export interface UseTtsSleepTimerOptions {
  readonly channel: TtsChannel;
  readonly status: TtsPlaybackStatus;
  readonly chapterKey?: string | undefined;
  readonly onExpire: () => void;
}

export interface UseTtsSleepTimerResult {
  readonly sleepTimerMode: TtsSleepTimerMode;
  readonly sleepRemainingSeconds: number | null;
  readonly initialChapterKeyRef: MutableRefObject<string | undefined>;
  setSleepTimer(mode: TtsSleepTimerMode): void;
  resetSleepTimer(): void;
}

/**
 * Pure sleep-timer state helper.
 * Minute countdown only decrements `sleepRemainingSeconds` inside the interval
 * updater; `onExpire()` is triggered inside a separate effect once it reaches 0.
 */
export function decrementSleepTimerSeconds(prev: number | null): number | null {
  if (prev === null) {
    return null;
  }
  return prev <= 1 ? 0 : prev - 1;
}

export function useTtsSleepTimer(options: UseTtsSleepTimerOptions): UseTtsSleepTimerResult {
  const { channel, status, chapterKey, onExpire } = options;
  const [sleepTimerMode, setSleepTimerMode] = useState<TtsSleepTimerMode>("off");
  const [sleepRemainingSeconds, setSleepRemainingSeconds] = useState<number | null>(null);

  const sleepTimerModeRef = useRef<TtsSleepTimerMode>("off");
  sleepTimerModeRef.current = sleepTimerMode;
  const initialChapterKeyRef = useRef<string | undefined>(undefined);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const setSleepTimer = useCallback(
    (mode: TtsSleepTimerMode) => {
      setSleepTimerMode(mode);
      if (typeof mode === "number") {
        setSleepRemainingSeconds(mode * 60);
      } else {
        setSleepRemainingSeconds(null);
        if (mode === "chapter") {
          initialChapterKeyRef.current = chapterKey;
        }
      }
    },
    [chapterKey],
  );

  const resetSleepTimer = useCallback(() => {
    setSleepTimerMode("off");
    setSleepRemainingSeconds(null);
    initialChapterKeyRef.current = undefined;
  }, []);

  // Pure minute-based countdown interval.
  useEffect(() => {
    if (typeof sleepTimerMode !== "number" || channel !== "book" || status !== "speaking") {
      return;
    }
    const id = setInterval(() => {
      setSleepRemainingSeconds(decrementSleepTimerSeconds);
    }, 1000);
    return () => clearInterval(id);
  }, [channel, sleepTimerMode, status]);

  // Trigger expiration outside the state updater so React Strict Mode stays pure.
  useEffect(() => {
    if (typeof sleepTimerMode === "number" && sleepRemainingSeconds === 0) {
      onExpireRef.current();
    }
  }, [sleepRemainingSeconds, sleepTimerMode]);

  // Chapter-boundary sleep timer.
  useEffect(() => {
    if (
      sleepTimerModeRef.current === "chapter" &&
      channel === "book" &&
      initialChapterKeyRef.current !== undefined &&
      chapterKey !== undefined &&
      chapterKey !== initialChapterKeyRef.current
    ) {
      onExpireRef.current();
    }
  }, [channel, chapterKey]);

  return {
    sleepTimerMode,
    sleepRemainingSeconds,
    initialChapterKeyRef,
    setSleepTimer,
    resetSleepTimer,
  };
}
