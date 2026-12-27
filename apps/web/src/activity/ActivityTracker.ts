import type { ReadingSession, ReadingSessionSource } from "@lector/contracts";
import { DEFAULT_IDLE_CAP_SECONDS, READING_ESTIMATION_METHOD } from "@lector/domain";
import type { ActivityApiClient } from "./api.js";

export interface ActivityTrackerOptions {
  readonly api: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  readonly bookId: string;
  readonly source?: ReadingSessionSource;
  readonly idleCapSeconds?: number;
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
  readonly estimationMethod: typeof READING_ESTIMATION_METHOD;
  readonly startProgress?: number;
  readonly endProgress?: number;
  readonly pagesRead: number;
  readonly hidden: boolean;
  readonly disposed: boolean;
}

function clampProgress(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Headless reading activity tracker implementing `active_events_capped_idle_v1`.
 * Records zero active time when a tab stays open with no real reader events,
 * caps idle gaps at `idleCapSeconds`, and ignores hidden tab time.
 */
export class ActivityTracker {
  private readonly api: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  private readonly bookId: string;
  private readonly source: ReadingSessionSource;
  private readonly idleCapSeconds: number;
  private readonly deviceId: string | undefined;
  private readonly now: () => number;

  private sessionId: string | null = null;
  private startedAtMs: number | null = null;
  private lastEventMs: number | null = null;
  private durationMs = 0;
  private activeEventCount = 0;
  private hidden = false;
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
    this.deviceId = options.deviceId;
    this.now = options.now ?? (() => Date.now());

    const initial = clampProgress(options.initialProgress);
    if (initial !== undefined) {
      this.startProgress = initial;
      this.endProgress = initial;
    }
  }

  recordEvent(progress?: number, pagesDelta?: number): void {
    if (this.disposed || this.hidden) {
      return;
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
        this.durationMs += Math.min(deltaMs, this.idleCapSeconds * 1000);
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
  }

  setHidden(hidden: boolean): void {
    if (this.disposed || this.hidden === hidden) {
      return;
    }

    this.hidden = hidden;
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
      estimationMethod: READING_ESTIMATION_METHOD,
      ...(this.startProgress !== undefined ? { startProgress: this.startProgress } : {}),
      ...(this.endProgress !== undefined ? { endProgress: this.endProgress } : {}),
      pagesRead: this.pagesRead,
      hidden: this.hidden,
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
    this.lastEventMs = null;
    return this.flush();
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
