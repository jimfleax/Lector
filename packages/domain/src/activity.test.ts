import { describe, expect, it } from "vitest";
import {
  aggregateActivityStats,
  computeActiveDurationMs,
  DEFAULT_IDLE_CAP_SECONDS,
  READING_ESTIMATION_METHOD,
  type ReadingGoalRecord,
  type ReadingSessionRecord,
} from "./index.js";

function makeSession(overrides: Partial<ReadingSessionRecord> = {}): ReadingSessionRecord {
  const startedAt = new Date("2026-12-27T10:00:00.000Z");
  const endedAt = new Date("2026-12-27T10:10:00.000Z");
  return {
    publicId: "cccc1111-1111-4111-8111-111111111111",
    ownerId: "11111111-1111-4111-8111-111111111111",
    bookId: "22222222-2222-4222-8222-222222222222",
    startedAt,
    endedAt,
    durationMs: 600_000,
    activeEventCount: 10,
    idleCapSeconds: DEFAULT_IDLE_CAP_SECONDS,
    estimationMethod: READING_ESTIMATION_METHOD,
    startProgress: 0.1,
    endProgress: 0.2,
    pagesRead: 12,
    source: "web",
    createdAt: startedAt,
    updatedAt: endedAt,
    schemaVersion: 1,
    ...overrides,
  };
}

function makeGoal(overrides: Partial<ReadingGoalRecord> = {}): ReadingGoalRecord {
  return {
    ownerId: "11111111-1111-4111-8111-111111111111",
    dailyTargetMinutes: 30,
    weeklyTargetMinutes: 150,
    dailyTargetPages: 20,
    weeklyTargetPages: 100,
    timezone: "UTC",
    updatedAt: new Date("2026-12-27T08:00:00.000Z"),
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("computeActiveDurationMs", () => {
  it("returns 0 when session has zero active events (open tab != active reading)", () => {
    const fourHoursMs = 4 * 60 * 60 * 1000;
    const session = makeSession({
      endedAt: new Date("2026-12-27T14:00:00.000Z"),
      durationMs: fourHoursMs,
      activeEventCount: 0,
    });
    expect(computeActiveDurationMs(session)).toBe(0);
  });

  it("caps idle gaps using activeEventCount * idleCapSeconds", () => {
    const fourHoursMs = 4 * 60 * 60 * 1000;
    const session = makeSession({
      endedAt: new Date("2026-12-27T14:00:00.000Z"),
      durationMs: fourHoursMs,
      activeEventCount: 2,
      idleCapSeconds: 120,
    });
    expect(computeActiveDurationMs(session)).toBe(240_000);
  });

  it("returns wall-clock duration when smaller than event cap", () => {
    const session = makeSession({
      startedAt: new Date("2026-12-27T10:00:00.000Z"),
      endedAt: new Date("2026-12-27T10:05:00.000Z"),
      durationMs: 300_000,
      activeEventCount: 10,
      idleCapSeconds: 120,
    });
    expect(computeActiveDurationMs(session)).toBe(300_000);
  });

  it("clamps inflated durationMs to endedAt - startedAt", () => {
    const session = makeSession({
      startedAt: new Date("2026-12-27T10:00:00.000Z"),
      endedAt: new Date("2026-12-27T10:02:00.000Z"),
      durationMs: 999_000,
      activeEventCount: 10,
    });
    expect(computeActiveDurationMs(session)).toBe(120_000);
  });

  it("returns 0 for reversed timestamps or invalid durations", () => {
    const reversed = makeSession({
      startedAt: new Date("2026-12-27T10:10:00.000Z"),
      endedAt: new Date("2026-12-27T10:00:00.000Z"),
      durationMs: 60_000,
      activeEventCount: 5,
    });
    expect(computeActiveDurationMs(reversed)).toBe(0);
  });
});

describe("aggregateActivityStats", () => {
  const now = new Date("2026-12-27T18:00:00.000Z");

  it("returns strictly zero stats when there are no recorded active sessions", () => {
    const stats = aggregateActivityStats([], makeGoal(), now);
    expect(stats.totalDurationMs).toBe(0);
    expect(stats.totalSessions).toBe(0);
    expect(stats.totalPagesRead).toBe(0);
    expect(stats.totalProgressDelta).toBe(0);
    expect(stats.activeDays).toBe(0);
    expect(stats.currentStreakDays).toBe(0);
    expect(stats.dailyBuckets).toEqual([]);
    expect(stats.goalProgress.dailyMinutes).toEqual({
      target: 30,
      actual: 0,
      ratio: 0,
      met: false,
    });
  });

  it("ignores open-tab zero-event sessions", () => {
    const idleTab = makeSession({
      durationMs: 3_600_000,
      activeEventCount: 0,
      pagesRead: 0,
      startProgress: 0.2,
      endProgress: 0.2,
    });
    const stats = aggregateActivityStats([idleTab], null, now);
    expect(stats.totalDurationMs).toBe(0);
    expect(stats.totalSessions).toBe(0);
    expect(stats.activeDays).toBe(0);
    expect(stats.currentStreakDays).toBe(0);
  });

  it("aggregates duration, pages, progress delta, active days, streak, and goal progress", () => {
    const sessions = [
      makeSession({
        publicId: "s1",
        startedAt: new Date("2026-12-25T10:00:00.000Z"),
        endedAt: new Date("2026-12-25T10:20:00.000Z"),
        durationMs: 20 * 60_000,
        activeEventCount: 20,
        pagesRead: 15,
        startProgress: 0.1,
        endProgress: 0.2,
      }),
      makeSession({
        publicId: "s2",
        startedAt: new Date("2026-12-26T09:00:00.000Z"),
        endedAt: new Date("2026-12-26T09:30:00.000Z"),
        durationMs: 30 * 60_000,
        activeEventCount: 30,
        pagesRead: 25,
        startProgress: 0.2,
        endProgress: 0.35,
      }),
      makeSession({
        publicId: "s3",
        startedAt: new Date("2026-12-27T11:00:00.000Z"),
        endedAt: new Date("2026-12-27T11:30:00.000Z"),
        durationMs: 30 * 60_000,
        activeEventCount: 30,
        pagesRead: 20,
        startProgress: 0.35,
        endProgress: 0.5,
      }),
    ];

    const stats = aggregateActivityStats(sessions, makeGoal(), now);
    expect(stats.totalSessions).toBe(3);
    expect(stats.totalDurationMs).toBe(80 * 60_000);
    expect(stats.totalPagesRead).toBe(60);
    expect(stats.totalProgressDelta).toBeCloseTo(0.4, 5);
    expect(stats.activeDays).toBe(3);
    expect(stats.currentStreakDays).toBe(3);
    expect(stats.dailyBuckets).toHaveLength(3);
    expect(stats.goalProgress.dailyMinutes).toEqual({
      target: 30,
      actual: 30,
      ratio: 1,
      met: true,
    });
    expect(stats.goalProgress.weeklyMinutes).toEqual({
      target: 150,
      actual: 80,
      ratio: 80 / 150,
      met: false,
    });
    expect(stats.goalProgress.dailyPages).toEqual({
      target: 20,
      actual: 20,
      ratio: 1,
      met: true,
    });
    expect(stats.goalProgress.weeklyPages).toEqual({
      target: 100,
      actual: 60,
      ratio: 0.6,
      met: false,
    });
  });

  it("supports yesterday grace period and resets streak after a missed day", () => {
    const yesterdayAndDayBefore = [
      makeSession({
        publicId: "y1",
        startedAt: new Date("2026-12-25T10:00:00.000Z"),
        endedAt: new Date("2026-12-25T10:10:00.000Z"),
        durationMs: 10 * 60_000,
      }),
      makeSession({
        publicId: "y2",
        startedAt: new Date("2026-12-26T10:00:00.000Z"),
        endedAt: new Date("2026-12-26T10:10:00.000Z"),
        durationMs: 10 * 60_000,
      }),
    ];
    expect(aggregateActivityStats(yesterdayAndDayBefore, null, now).currentStreakDays).toBe(2);

    const brokenStreak = [
      makeSession({
        publicId: "b1",
        startedAt: new Date("2026-12-25T10:00:00.000Z"),
        endedAt: new Date("2026-12-25T10:10:00.000Z"),
        durationMs: 10 * 60_000,
      }),
    ];
    expect(aggregateActivityStats(brokenStreak, null, now).currentStreakDays).toBe(0);
  });
});
