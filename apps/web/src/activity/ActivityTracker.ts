import type { ReadingSession, ReadingSessionSource } from "@lector/contracts";
import { DEFAULT_IDLE_CAP_SECONDS, READING_ESTIMATION_METHOD } from "@lector/domain";
import { clampProgress as clampProgressCore } from "@lector/reader-core";
import type { ActivityApiClient } from "./api.js";

export type ActivityIdleMode = "pause" | "cap";

export interface ActivityEventOptions {
  /**
   * True when triggered by explicit page navigation or location change.
   * False for passive interaction events (scroll jitter, key tap, pointer move)
   * which refresh an active timer but never resume a timer that auto-paused.
   */
  readonly isNavigation?: boolean | undefined;
}

export interface ActivityTrackerOptions {
  readonly api: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  readonly bookId: string;
  readonly source?: ReadingSessionSource;
  readonly idleCapSeconds?: number;
  /**
   * `"pause"` (default): stops the timer and flushes with zero phantom idle time
   * when lingering past the threshold, resuming cleanly only on page navigation.
   * `"cap"`: legacy mode capping idle gaps to `idleCapSeconds`.
   */
  readonly idleMode?: ActivityIdleMode;
  /** Optional listener invoked when the tracker auto-pauses or resumes from idle. */
  readonly onIdleStateChange?: ((pausedForIdle: boolean) => void) | undefined;
  readonly deviceId?: string;
  readonly initialProgress?: number;
  readonly now?: () => number;
}

export interface ActivityTrackerSnapshot {
  readonly bookId: string;
  readonly sessionId: string | null;
  readonly startedAt: string | null;
  readonly durationMs: number;
  readonly activeEventCount: number;
  readonly idleCapSeconds: number;
  readonly idleTimeoutMs: number;
  readonly estimationMethod: typeof READING_ESTIMATION_METHOD;
  readonly startProgress?: number;
  readonly endProgress?: number;
  readonly pagesRead: number;
  readonly hidden: boolean;
  readonly pausedForIdle: boolean;
  readonly disposed: boolean;
}

function clampProgress(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  return clampProgressCore(value);
}

/**
 * Headless reading activity tracker implementing `active_events_capped_idle_v1`.
 * Records zero active time when a tab stays open with no real reader events,
 * auto-pauses and flushes on page linger (zero phantom idle time), ignores
 * hidden tab time, and resumes cleanly when the user navigates to a new page.
 */
export class ActivityTracker {
  private readonly api: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  private readonly bookId: string;
  private readonly source: ReadingSessionSource;
  private readonly idleCapSeconds: number;
  private readonly idleMode: ActivityIdleMode;
  private readonly onIdleStateChange: ((pausedForIdle: boolean) => void) | undefined;
  private readonly deviceId: string | undefined;
  private readonly now: () => number;

  private idleTimeoutMs: number;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionId: string | null = null;
  private startedAtMs: number | null = null;
  private lastEventMs: number | null = null;
  private durationMs = 0;
  private activeEventCount = 0;
  private hidden = false;
  private pausedForIdle = false;
  private disposed = false;
  private startProgress: number | undefined;
  private endProgress: number | undefined;
  private pagesRead = 0;
  private flushChain: Promise<ReadingSession | null> | null = null;

  constructor(options: ActivityTrackerOptions) {
    this.api = options.api;
    this.bookId = options.bookId;
    this.source = options.source ?? "web";
    this.idleCapSeconds =
      options.idleCapSeconds !== undefined &&
      Number.isFinite(options.idleCapSeconds) &&
      options.idleCapSeconds > 0
        ? Math.trunc(options.idleCapSeconds)
        : DEFAULT_IDLE_CAP_SECONDS;
    this.idleTimeoutMs = this.idleCapSeconds * 1000;
    this.idleMode = options.idleMode ?? "pause";
    this.onIdleStateChange = options.onIdleStateChange;
    this.deviceId = options.deviceId;
    this.now = options.now ?? (() => Date.now());

    const initial = clampProgress(options.initialProgress);
    if (initial !== undefined) {
      this.startProgress = initial;
      this.endProgress = initial;
    }
  }

  /**
   * Adjusts the active page-linger timeout (clamped to >= 1000ms) for adaptive
   * page density / reader WPM pacing. Re-arms any active watchdog timer.
   */
  setIdleTimeoutMs(timeoutMs: number): void {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1_000) {
      return;
    }
    this.idleTimeoutMs = Math.trunc(timeoutMs);
    if (this.idleTimer !== null && !this.disposed && !this.hidden && !this.pausedForIdle) {
      this.armIdleWatchdog();
    }
  }

  recordEvent(progress?: number, pagesDelta?: number, options?: ActivityEventOptions): void {
    if (this.disposed || this.hidden) {
      return;
    }

    const isNavigation = options?.isNavigation ?? true;
    if (this.pausedForIdle) {
      if (!isNavigation) {
        return;
      }
      this.setPausedForIdle(false);
    }

    const nowMs = this.now();
    const clamped = clampProgress(progress);

    if (this.startedAtMs === null) {
      this.startedAtMs = nowMs;
      if (clamped !== undefined && this.startProgress === undefined) {
        this.startProgress = clamped;
      }
    }

    if (this.lastEventMs !== null) {
      const deltaMs = nowMs - this.lastEventMs;
      if (deltaMs > 0) {
        if (this.idleMode === "cap") {
          this.durationMs += Math.min(deltaMs, this.idleCapSeconds * 1000);
        } else if (deltaMs <= this.idleTimeoutMs) {
          this.durationMs += deltaMs;
        }
        // In pause mode, if deltaMs > idleTimeoutMs (e.g., laptop sleep bypassed
        // setTimeout), discard the lingering gap cleanly with 0 ms added.
      }
    }

    this.lastEventMs = nowMs;
    this.activeEventCount += 1;

    if (clamped !== undefined) {
      this.endProgress = clamped;
    }
    if (pagesDelta !== undefined && Number.isFinite(pagesDelta) && pagesDelta > 0) {
      this.pagesRead += Math.trunc(pagesDelta);
    }

    if (this.idleMode === "pause") {
      this.armIdleWatchdog();
    }
  }

  setHidden(hidden: boolean): void {
    if (this.disposed || this.hidden === hidden) {
      return;
    }

    this.hidden = hidden;
    this.clearIdleWatchdog();
    this.lastEventMs = null;

    if (hidden) {
      void this.flush();
    }
  }

  getSnapshot(): ActivityTrackerSnapshot {
    return {
      bookId: this.bookId,
      sessionId: this.sessionId,
      startedAt: this.startedAtMs !== null ? new Date(this.startedAtMs).toISOString() : null,
      durationMs: Math.trunc(this.durationMs),
      activeEventCount: this.activeEventCount,
      idleCapSeconds: this.idleCapSeconds,
      idleTimeoutMs: this.idleTimeoutMs,
      estimationMethod: READING_ESTIMATION_METHOD,
      ...(this.startProgress !== undefined ? { startProgress: this.startProgress } : {}),
      ...(this.endProgress !== undefined ? { endProgress: this.endProgress } : {}),
      pagesRead: this.pagesRead,
      hidden: this.hidden,
      pausedForIdle: this.pausedForIdle,
      disposed: this.disposed,
    };
  }

  flush(endedAtMs?: number): Promise<ReadingSession | null> {
    const next =
      this.flushChain === null
        ? this.performFlush(endedAtMs)
        : this.flushChain.catch(() => null).then(() => this.performFlush(endedAtMs));
    this.flushChain = next;
    void next.finally(() => {
      if (this.flushChain === next) {
        this.flushChain = null;
      }
    });
    return next;
  }

  dispose(): Promise<ReadingSession | null> {
    if (this.disposed) {
      return this.flushChain ?? Promise.resolve(null);
    }
    this.disposed = true;
    this.clearIdleWatchdog();
    this.lastEventMs = null;
    return this.flush();
  }

  private setPausedForIdle(paused: boolean): void {
    if (this.pausedForIdle === paused) {
      return;
    }
    this.pausedForIdle = paused;
    this.onIdleStateChange?.(paused);
  }

  private armIdleWatchdog(): void {
    this.clearIdleWatchdog();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.disposed || this.hidden || this.pausedForIdle) {
        return;
      }
      const lastActiveMs = this.lastEventMs;
      this.lastEventMs = null;
      this.setPausedForIdle(true);
      if (lastActiveMs !== null) {
        void this.flush(lastActiveMs);
      }
    }, this.idleTimeoutMs);
  }

  private clearIdleWatchdog(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private async performFlush(endedAtMs?: number): Promise<ReadingSession | null> {
    if (this.activeEventCount <= 0 || this.startedAtMs === null) {
      return null;
    }

    const endedAt = new Date(endedAtMs ?? this.lastEventMs ?? this.now()).toISOString();
    const durationMs = Math.trunc(this.durationMs);
    const activeEventCount = this.activeEventCount;
    const pagesRead = this.pagesRead;

    if (this.sessionId === null) {
      const created = await this.api.startReadingSession({
        bookId: this.bookId,
        source: this.source,
        startedAt: new Date(this.startedAtMs).toISOString(),
        endedAt,
        durationMs,
        activeEventCount,
        idleCapSeconds: this.idleCapSeconds,
        ...(this.deviceId !== undefined ? { deviceId: this.deviceId } : {}),
        ...(this.startProgress !== undefined ? { startProgress: this.startProgress } : {}),
        ...(this.endProgress !== undefined ? { endProgress: this.endProgress } : {}),
        ...(pagesRead > 0 ? { pagesRead } : {}),
      });
      this.sessionId = created.publicId;
      return created;
    }

    return this.api.updateReadingSession(this.sessionId, {
      endedAt,
      durationMs,
      activeEventCount,
      idleCapSeconds: this.idleCapSeconds,
      ...(this.endProgress !== undefined ? { endProgress: this.endProgress } : {}),
      ...(pagesRead > 0 ? { pagesRead } : {}),
    });
  }
}
