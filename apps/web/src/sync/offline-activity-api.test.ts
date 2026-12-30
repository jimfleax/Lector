import type { ReadingGoal, ReadingSession } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import { ActivityApiError, type ActivityApiClient } from "../activity/api.js";
import { createFakeStore } from "./__test-utils__/fake-store.js";
import { createOfflineAdapter } from "./offline-adapter.js";
import { createOfflineActivityApi } from "./offline-activity-api.js";

const BOOK_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const ISO_NOW = "2026-12-29T10:00:00.000Z";

function makeStubActivityApi(): ActivityApiClient {
  return {
    startReadingSession: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    updateReadingSession: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getReadingActivity: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    getReadingGoals: vi.fn(async () => {
      throw new TypeError("offline");
    }),
    upsertReadingGoals: vi.fn(async () => {
      throw new TypeError("offline");
    }),
  };
}

describe("createOfflineActivityApi", () => {
  it("queues reading_session start/update offline and serves cached activity summary", async () => {
    const store = createFakeStore();
    const onEnqueued = vi.fn();
    let seq = 0;
    const ids = [SESSION_ID, "op-1", "op-2"];
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[seq++] ?? "op-x",
      isOffline: () => true,
    });

    const api = createOfflineActivityApi(makeStubActivityApi(), adapter);

    const started: ReadingSession = await api.startReadingSession({
      bookId: BOOK_ID,
      source: "web",
      durationMs: 60_000,
      activeEventCount: 5,
      startProgress: 0.1,
    });

    expect(started.publicId).toBe(SESSION_ID);
    expect(store.outbox[0]).toMatchObject({
      entityType: "reading_session",
      entityPublicId: SESSION_ID,
      operationType: "create",
      payload: {
        bookId: BOOK_ID,
        source: "web",
        durationMs: 60_000,
        activeEventCount: 5,
        startProgress: 0.1,
      },
    });

    const updated = await api.updateReadingSession(SESSION_ID, {
      endedAt: ISO_NOW,
      durationMs: 120_000,
      activeEventCount: 12,
      endProgress: 0.2,
      pagesRead: 4,
    });

    expect(updated.durationMs).toBe(120_000);
    expect(updated.pagesRead).toBe(4);
    expect(store.outbox[1]).toMatchObject({
      entityType: "reading_session",
      entityPublicId: SESSION_ID,
      operationType: "update",
      payload: {
        durationMs: 120_000,
        activeEventCount: 12,
        endProgress: 0.2,
        pagesRead: 4,
      },
    });

    const activity = await api.getReadingActivity({ bookId: BOOK_ID });
    expect(activity.sessions).toHaveLength(1);
    expect(activity.summary.totalDurationMs).toBe(120_000);
    expect(activity.summary.totalPagesRead).toBe(4);
    expect(onEnqueued).toHaveBeenCalledTimes(2);
  });

  it("queues reading_goal upsert offline and serves cached goals", async () => {
    const store = createFakeStore();
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-goal-1",
      isOffline: () => true,
    });

    const api = createOfflineActivityApi(makeStubActivityApi(), adapter);

    const saved: ReadingGoal = await api.upsertReadingGoals({
      dailyTargetMinutes: 30,
      weeklyTargetPages: 150,
      timezone: "UTC",
    });

    expect(saved.dailyTargetMinutes).toBe(30);
    expect(saved.weeklyTargetPages).toBe(150);
    expect(store.outbox[0]).toMatchObject({
      entityType: "reading_goal",
      entityPublicId: "current",
      operationType: "update",
      payload: {
        dailyTargetMinutes: 30,
        weeklyTargetPages: 150,
        timezone: "UTC",
      },
    });

    const readBack = await api.getReadingGoals();
    expect(readBack.dailyTargetMinutes).toBe(30);
    expect(readBack.weeklyTargetPages).toBe(150);
  });

  it("fails fast without fabricating bookId when updating an uncached reading session offline", async () => {
    const store = createFakeStore();
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-missing",
      isOffline: () => true,
    });
    const api = createOfflineActivityApi(makeStubActivityApi(), adapter);
    await expect(
      api.updateReadingSession(SESSION_ID, { durationMs: 5000, activeEventCount: 1 }),
    ).rejects.toThrow(/isn't saved on this device/i);
    expect(store.outbox).toHaveLength(0);
  });

  it("computes consecutive-day streaks and dailyBuckets locally offline", async () => {
    const store = createFakeStore();
    let seq = 0;
    const ids = [
      "11111111-1111-4111-8111-111111111101",
      "11111111-1111-4111-8111-111111111102",
      "11111111-1111-4111-8111-111111111103",
      "11111111-1111-4111-8111-111111111104",
    ];
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => ids[seq++] ?? "op-x",
      isOffline: () => true,
    });
    const api = createOfflineActivityApi(makeStubActivityApi(), adapter);
    await api.startReadingSession({
      bookId: BOOK_ID,
      source: "web",
      startedAt: "2026-12-28T10:00:00.000Z",
      durationMs: 30_000,
      pagesRead: 2,
    });
    await api.startReadingSession({
      bookId: BOOK_ID,
      source: "web",
      startedAt: "2026-12-29T10:00:00.000Z",
      durationMs: 60_000,
      pagesRead: 5,
    });

    const activity = await api.getReadingActivity({ bookId: BOOK_ID });
    expect(activity.summary.currentStreakDays).toBe(2);
    expect(activity.summary.activeDays).toBe(2);
    expect(activity.summary.dailyBuckets).toEqual([
      {
        date: "2026-12-28",
        durationMs: 30_000,
        sessionCount: 1,
        pagesRead: 2,
        progressDelta: 0,
      },
      {
        date: "2026-12-29",
        durationMs: 60_000,
        sessionCount: 1,
        pagesRead: 5,
        progressDelta: 0,
      },
    ]);
  });

  it("propagates HTTP ApiError without queueing", async () => {
    const store = createFakeStore();
    const baseApi = makeStubActivityApi();
    baseApi.upsertReadingGoals = vi.fn(async () => {
      throw new ActivityApiError(400, "VALIDATION_ERROR", "Invalid goal");
    });

    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-err",
      isOffline: () => false,
    });

    const api = createOfflineActivityApi(baseApi, adapter);
    await expect(api.upsertReadingGoals({ dailyTargetMinutes: 30 })).rejects.toThrow(
      "Invalid goal",
    );
    expect(store.outbox).toHaveLength(0);
  });
});
