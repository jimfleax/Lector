const MIN_WATCHDOG_TIMEOUT_MS = 1_000;
const FALLBACK_WATCHDOG_TIMEOUT_MS = 60_000;

export interface IdleWatchdogOptions {
  readonly timeoutMs: number;
  readonly onIdleChange: (idle: boolean) => void;
}

export interface IdleWatchdog {
  start(): void;
  setTimeoutMs(timeoutMs: number): void;
  recordActivity(isNavigation: boolean): void;
  setHidden(hidden: boolean): void;
  reset(): void;
  isIdle(): boolean;
  dispose(): void;
}

function normalizeInitialTimeoutMs(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) {
    return FALLBACK_WATCHDOG_TIMEOUT_MS;
  }
  return Math.max(MIN_WATCHDOG_TIMEOUT_MS, Math.trunc(timeoutMs));
}

export function createIdleWatchdog(options: IdleWatchdogOptions): IdleWatchdog {
  let timeoutMs = normalizeInitialTimeoutMs(options.timeoutMs);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let started = false;
  let hidden = false;
  let idle = false;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const armTimer = () => {
    clearTimer();
    if (disposed || !started || hidden || idle) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (disposed || hidden || idle) {
        return;
      }
      idle = true;
      options.onIdleChange(true);
    }, timeoutMs);
  };

  const setIdle = (nextIdle: boolean) => {
    if (idle === nextIdle) {
      return;
    }
    idle = nextIdle;
    options.onIdleChange(nextIdle);
  };

  return {
    start() {
      if (disposed || started) {
        return;
      }
      started = true;
      armTimer();
    },

    setTimeoutMs(nextTimeoutMs: number) {
      if (disposed || !Number.isFinite(nextTimeoutMs) || nextTimeoutMs < MIN_WATCHDOG_TIMEOUT_MS) {
        return;
      }
      timeoutMs = Math.trunc(nextTimeoutMs);
      if (timer !== null && started && !hidden && !idle) {
        armTimer();
      }
    },

    recordActivity(isNavigation: boolean) {
      if (disposed || hidden) {
        return;
      }
      if (idle) {
        if (!isNavigation) {
          return;
        }
        setIdle(false);
      }
      armTimer();
    },

    setHidden(nextHidden: boolean) {
      if (disposed || hidden === nextHidden) {
        return;
      }
      hidden = nextHidden;
      if (hidden) {
        clearTimer();
      } else {
        armTimer();
      }
    },

    reset() {
      if (disposed) {
        return;
      }
      setIdle(false);
      armTimer();
    },

    isIdle() {
      return idle;
    },

    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      clearTimer();
    },
  };
}
