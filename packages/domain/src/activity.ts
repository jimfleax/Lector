/**
 * @lector/domain — Reading sessions, goals, and event-based activity stats.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import type { PublicId } from "./library.js";

export const READING_ESTIMATION_METHOD = "active_events_capped_idle_v1" as const;
export type ReadingEstimationMethod = typeof READING_ESTIMATION_METHOD;

export type ReadingSessionSource = "web" | "desktop";

export const DEFAULT_IDLE_CAP_SECONDS = 120;
export const DEFAULT_ACTIVITY_TIMEZONE = "UTC";
export const READING_SESSION_SCHEMA_VERSION = 1;
export const READING_GOAL_SCHEMA_VERSION = 1;

export interface ReadingSessionRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly bookId: PublicId;
  readonly deviceId?: string | undefined;
  readonly startedAt: Date;
  readonly endedAt?: Date | null | undefined;
  readonly durationMs: number;
  readonly activeEventCount: number;
  readonly idleCapSeconds?: number | undefined;
  readonly estimationMethod: ReadingEstimationMethod;
  readonly startProgress?: number | undefined;
  readonly endProgress?: number | undefined;
  readonly pagesRead?: number | undefined;
  readonly source: ReadingSessionSource;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly schemaVersion: number;
}

export interface ReadingGoalRecord {
  readonly ownerId: PublicId;
  readonly dailyTargetMinutes?: number | undefined;
  readonly weeklyTargetMinutes?: number | undefined;
  readonly dailyTargetPages?: number | undefined;
  readonly weeklyTargetPages?: number | undefined;
  readonly timezone?: string | undefined;
  readonly updatedAt: Date;
  readonly revision: number;
  readonly schemaVersion: number;
}

export interface DailyActivityBucket {
  readonly date: string;
  readonly durationMs: number;
  readonly sessionCount: number;
  readonly pagesRead: number;
  readonly progressDelta: number;
}

export interface GoalProgressItem {
  readonly target: number;
  readonly actual: number;
  readonly ratio: number;
  readonly met: boolean;
}

export interface GoalProgress {
  readonly dailyMinutes?: GoalProgressItem | undefined;
  readonly weeklyMinutes?: GoalProgressItem | undefined;
  readonly dailyPages?: GoalProgressItem | undefined;
  readonly weeklyPages?: GoalProgressItem | undefined;
}

export interface ActivityStatsSummary {
  readonly totalDurationMs: number;
  readonly totalSessions: number;
  readonly totalPagesRead: number;
  readonly totalProgressDelta: number;
  readonly activeDays: number;
  readonly currentStreakDays: number;
  readonly dailyBuckets: readonly DailyActivityBucket[];
  readonly goalProgress: GoalProgress;
}

/**
 * Computes capped active reading duration for a session using `active_events_capped_idle_v1`.
 * Ensures an idle/open tab with zero interactions never counts as active reading time.
 */
export function computeActiveDurationMs(
  session: Pick<
    ReadingSessionRecord,
    "startedAt" | "endedAt" | "durationMs" | "activeEventCount" | "idleCapSeconds"
  >,
): number {
  if (!Number.isFinite(session.activeEventCount) || session.activeEventCount <= 0) {
    return 0;
  }

  const startedMs = session.startedAt.getTime();
  if (!Number.isFinite(startedMs)) return 0;

  let wallClockLimitMs: number | undefined;
  if (session.endedAt instanceof Date) {
    const endedMs = session.endedAt.getTime();
    if (!Number.isFinite(endedMs) || endedMs < startedMs) {
      return 0;
    }
    wallClockLimitMs = endedMs - startedMs;
  }

  const idleCapSeconds =
    session.idleCapSeconds !== undefined &&
    Number.isFinite(session.idleCapSeconds) &&
    session.idleCapSeconds > 0
      ? session.idleCapSeconds
      : DEFAULT_IDLE_CAP_SECONDS;

  const eventCapMs = Math.trunc(session.activeEventCount) * idleCapSeconds * 1000;

  let rawDurationMs = 0;
  if (Number.isFinite(session.durationMs) && session.durationMs > 0) {
    rawDurationMs = Math.trunc(session.durationMs);
  } else if (wallClockLimitMs !== undefined) {
    rawDurationMs = Math.trunc(wallClockLimitMs);
  } else {
    return 0;
  }

  let cappedMs = Math.min(rawDurationMs, eventCapMs);
  if (wallClockLimitMs !== undefined) {
    cappedMs = Math.min(cappedMs, Math.trunc(wallClockLimitMs));
  }
  return Math.max(0, cappedMs);
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function formatLocalDateKey(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Invalid IANA timezone falls back to UTC.
  }
  return date.toISOString().slice(0, 10);
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return dateKey;
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

function buildGoalItem(target: number | undefined, actual: number): GoalProgressItem | undefined {
  if (target === undefined || !Number.isFinite(target) || target <= 0) {
    return undefined;
  }
  return {
    target,
    actual,
    ratio: actual / target,
    met: actual >= target,
  };
}

/**
 * Aggregates reading activity strictly from real recorded active events.
 * Produces zeroed metrics when no active sessions exist.
 */
export function aggregateActivityStats(
  sessions: readonly ReadingSessionRecord[],
  goals: ReadingGoalRecord | null | undefined,
  now: Date,
): ActivityStatsSummary {
  const timeZone = goals?.timezone || DEFAULT_ACTIVITY_TIMEZONE;
  const buckets = new Map<
    string,
    { durationMs: number; sessionCount: number; pagesRead: number; progressDelta: number }
  >();

  let totalDurationMs = 0;
  let totalSessions = 0;
  let totalPagesRead = 0;
  let totalProgressDelta = 0;

  for (const session of sessions) {
    const activeDurationMs = computeActiveDurationMs(session);
    if (activeDurationMs <= 0) continue;

    const dateKey = formatLocalDateKey(session.startedAt, timeZone);
    const pages =
      session.pagesRead !== undefined && Number.isFinite(session.pagesRead) && session.pagesRead > 0
        ? session.pagesRead
        : 0;
    const progressDelta =
      session.startProgress !== undefined && session.endProgress !== undefined
        ? Math.max(0, clampUnit(session.endProgress) - clampUnit(session.startProgress))
        : 0;

    totalDurationMs += activeDurationMs;
    totalSessions += 1;
    totalPagesRead += pages;
    totalProgressDelta += progressDelta;

    const existing = buckets.get(dateKey);
    if (existing) {
      existing.durationMs += activeDurationMs;
      existing.sessionCount += 1;
      existing.pagesRead += pages;
      existing.progressDelta += progressDelta;
    } else {
      buckets.set(dateKey, {
        durationMs: activeDurationMs,
        sessionCount: 1,
        pagesRead: pages,
        progressDelta,
      });
    }
  }

  const dailyBuckets: DailyActivityBucket[] = Array.from(buckets.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, bucket]) => ({
      date,
      durationMs: bucket.durationMs,
      sessionCount: bucket.sessionCount,
      pagesRead: bucket.pagesRead,
      progressDelta: bucket.progressDelta,
    }));

  const activeDateSet = new Set(dailyBuckets.map((b) => b.date));
  const todayKey = formatLocalDateKey(now, timeZone);
  const yesterdayKey = shiftDateKey(todayKey, -1);

  let currentStreakDays = 0;
  let cursorKey: string | null = activeDateSet.has(todayKey)
    ? todayKey
    : activeDateSet.has(yesterdayKey)
      ? yesterdayKey
      : null;

  while (cursorKey !== null && activeDateSet.has(cursorKey)) {
    currentStreakDays += 1;
    cursorKey = shiftDateKey(cursorKey, -1);
  }

  const todayBucket = buckets.get(todayKey);
  const todayMinutes = (todayBucket?.durationMs ?? 0) / 60_000;
  const todayPages = todayBucket?.pagesRead ?? 0;

  const weekStartKey = shiftDateKey(todayKey, -6);
  let weekDurationMs = 0;
  let weekPages = 0;
  for (const bucket of dailyBuckets) {
    if (bucket.date >= weekStartKey && bucket.date <= todayKey) {
      weekDurationMs += bucket.durationMs;
      weekPages += bucket.pagesRead;
    }
  }
  const weekMinutes = weekDurationMs / 60_000;

  const goalProgress: GoalProgress = {
    ...(goals?.dailyTargetMinutes !== undefined
      ? { dailyMinutes: buildGoalItem(goals.dailyTargetMinutes, todayMinutes) }
      : {}),
    ...(goals?.weeklyTargetMinutes !== undefined
      ? { weeklyMinutes: buildGoalItem(goals.weeklyTargetMinutes, weekMinutes) }
      : {}),
    ...(goals?.dailyTargetPages !== undefined
      ? { dailyPages: buildGoalItem(goals.dailyTargetPages, todayPages) }
      : {}),
    ...(goals?.weeklyTargetPages !== undefined
      ? { weeklyPages: buildGoalItem(goals.weeklyTargetPages, weekPages) }
      : {}),
  };

  return {
    totalDurationMs,
    totalSessions,
    totalPagesRead,
    totalProgressDelta,
    activeDays: dailyBuckets.length,
    currentStreakDays,
    dailyBuckets,
    goalProgress,
  };
}
