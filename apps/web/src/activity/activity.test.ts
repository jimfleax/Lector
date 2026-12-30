import type {
  ActivityStatsSummary,
  ReadingGoal,
  ReadingSession,
  UpsertReadingGoalRequest,
} from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { ActivityTracker } from "./ActivityTracker.js";

function renderWithMenu(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}
import { ActivityView } from "./ActivityView.js";
import { FormatBreakdownCard } from "./FormatBreakdownCard.js";
import { GoalsEditor } from "./GoalsEditor.js";
import { ReadingSpeedCard, classifyReadingPace } from "./ReadingSpeedCard.js";
import type { ActivityApiClient } from "./api.js";
import {
  buildConsistencyStrip,
  computeBookShares,
  computeFormatShares,
  formatDurationMs,
  formatReadableDateKey,
  groupSittingsByDay,
  resolveVisibleSittings,
} from "./progress-helpers.js";
import type { UseActivityResult } from "./useActivity.js";
import { saveGoalsWithActivityRefresh, toSafeActivityErrorMessage } from "./useActivity.js";
import { ActivityApiError, createActivityApiClient } from "./api.js";

const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const SESSION_ID = "66666666-6666-4666-8666-666666666666";
const ISO_NOW = "2026-12-27T10:00:00.000Z";

function makeSession(overrides: Partial<ReadingSession> = {}): ReadingSession {
  return {
    publicId: SESSION_ID,
    bookId: BOOK_ID,
    startedAt: ISO_NOW,
    endedAt: "2026-12-27T10:05:00.000Z",
    durationMs: 180_000,
    activeEventCount: 5,
    idleCapSeconds: 120,
    estimationMethod: "active_events_capped_idle_v1",
    startProgress: 0.1,
    endProgress: 0.25,
    pagesRead: 12,
    source: "web",
    createdAt: ISO_NOW,
    updatedAt: "2026-12-27T10:05:00.000Z",
    schemaVersion: 1,
    ...overrides,
  };
}

function makeGoal(overrides: Partial<ReadingGoal> = {}): ReadingGoal {
  return {
    dailyTargetMinutes: 30,
    weeklyTargetMinutes: 180,
    dailyTargetPages: 20,
    weeklyTargetPages: 120,
    timezone: "UTC",
    updatedAt: ISO_NOW,
    revision: 1,
    ...overrides,
  };
}

function makeSummary(overrides: Partial<ActivityStatsSummary> = {}): ActivityStatsSummary {
  return {
    totalDurationMs: 180_000,
    totalSessions: 1,
    totalPagesRead: 12,
    totalProgressDelta: 0.15,
    activeDays: 1,
    currentStreakDays: 1,
    dailyBuckets: [
      {
        date: "2026-12-27",
        durationMs: 180_000,
        sessionCount: 1,
        pagesRead: 12,
        progressDelta: 0.15,
      },
    ],
    goalProgress: {
      dailyMinutes: { target: 30, actual: 3, ratio: 0.1, met: false },
      weeklyMinutes: { target: 180, actual: 3, ratio: 3 / 180, met: false },
    },
    ...overrides,
  };
}

function createMockActivityApi(): {
  api: Pick<ActivityApiClient, "startReadingSession" | "updateReadingSession">;
  startReadingSession: ReturnType<typeof vi.fn<ActivityApiClient["startReadingSession"]>>;
  updateReadingSession: ReturnType<typeof vi.fn<ActivityApiClient["updateReadingSession"]>>;
} {
  const startReadingSession = vi
    .fn<ActivityApiClient["startReadingSession"]>()
    .mockImplementation(async (input) =>
      makeSession({
        durationMs: input.durationMs ?? 0,
        activeEventCount: input.activeEventCount ?? 0,
        startedAt: input.startedAt ?? ISO_NOW,
        endedAt: input.endedAt ?? null,
      }),
    );
  const updateReadingSession = vi
    .fn<ActivityApiClient["updateReadingSession"]>()
    .mockImplementation(async (sessionId, input) =>
      makeSession({
        publicId: sessionId,
        durationMs: input.durationMs ?? 0,
        activeEventCount: input.activeEventCount ?? 0,
        endedAt: input.endedAt ?? null,
      }),
    );
  return {
    api: { startReadingSession, updateReadingSession },
    startReadingSession,
    updateReadingSession,
  };
}

describe("createActivityApiClient CSRF header", () => {
  it("sends X-CSRF-Token from __Host-lector_csrf cookie on startReadingSession", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: makeSession(),
          meta: { requestId: "11111111-1111-4111-8111-111111111111" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const api = createActivityApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "__Host-lector_csrf=secure-activity-csrf",
    });

    await api.startReadingSession({
      bookId: BOOK_ID,
      source: "web",
      durationMs: 60_000,
      activeEventCount: 2,
      idleCapSeconds: 120,
    });

    const init = fetchFn.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("secure-activity-csrf");
  });
});

describe("ActivityTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ISO_NOW));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("records zero active time and makes no API calls when tab stays open with 0 events", async () => {
    const { api, startReadingSession, updateReadingSession } = createMockActivityApi();
    const tracker = new ActivityTracker({ api, bookId: BOOK_ID });

    vi.advanceTimersByTime(60 * 60 * 1000);
    const flushed = await tracker.dispose();

    expect(flushed).toBeNull();
    expect(tracker.getSnapshot()).toMatchObject({
      activeEventCount: 0,
      durationMs: 0,
      estimationMethod: "active_events_capped_idle_v1",
      disposed: true,
    });
    expect(startReadingSession).not.toHaveBeenCalled();
    expect(updateReadingSession).not.toHaveBeenCalled();
  });

  it("auto-pauses and flushes with zero phantom idle time when lingering past idleCapSeconds, then resumes on navigation", async () => {
    const { api, startReadingSession, updateReadingSession } = createMockActivityApi();
    const onIdleStateChange = vi.fn<(paused: boolean) => void>();
    const tracker = new ActivityTracker({
      api,
      bookId: BOOK_ID,
      onIdleStateChange,
    });

    tracker.recordEvent(0.1, 1); // t=0s
    vi.advanceTimersByTime(45_000);
    tracker.recordEvent(0.12, 1); // t=45s -> +45_000ms
    expect(tracker.getSnapshot().durationMs).toBe(45_000);
    expect(tracker.getSnapshot().pausedForIdle).toBe(false);

    // User lingers on the same page past the 120s threshold -> watchdog stops timer & flushes
    vi.advanceTimersByTime(120_000);
    await Promise.resolve();
    expect(tracker.getSnapshot().pausedForIdle).toBe(true);
    expect(onIdleStateChange).toHaveBeenLastCalledWith(true);
    expect(startReadingSession).toHaveBeenCalledTimes(1);
    expect(startReadingSession).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: BOOK_ID,
        source: "web",
        durationMs: 45_000,
        activeEventCount: 2,
        idleCapSeconds: 120,
        startProgress: 0.1,
        endProgress: 0.12,
        pagesRead: 2,
      }),
    );

    // Passive interaction (mouse wiggle / key press / scroll without navigating) does NOT resume
    vi.advanceTimersByTime(10 * 60 * 1000);
    tracker.recordEvent(undefined, undefined, { isNavigation: false });
    expect(tracker.getSnapshot().pausedForIdle).toBe(true);
    expect(tracker.getSnapshot().activeEventCount).toBe(2);
    expect(tracker.getSnapshot().durationMs).toBe(45_000);

    // User navigates to the next page -> resumes cleanly with 0 ms added for the lingering gap
    tracker.recordEvent(0.15, 2, { isNavigation: true });
    expect(tracker.getSnapshot().pausedForIdle).toBe(false);
    expect(onIdleStateChange).toHaveBeenLastCalledWith(false);
    expect(tracker.getSnapshot().durationMs).toBe(45_000);
    expect(tracker.getSnapshot().activeEventCount).toBe(3);
    expect(tracker.getSnapshot().pagesRead).toBe(4);

    // Subsequent active reading counts normally
    vi.advanceTimersByTime(30_000);
    tracker.recordEvent(0.18, 1);
    await tracker.dispose();

    expect(updateReadingSession).toHaveBeenCalledTimes(1);
    expect(updateReadingSession).toHaveBeenCalledWith(
      SESSION_ID,
      expect.objectContaining({
        durationMs: 75_000,
        activeEventCount: 4,
        endProgress: 0.18,
        pagesRead: 5,
      }),
    );
  });

  it("handles sleep/wake gaps where watchdog timer could not fire on time without adding phantom duration", async () => {
    const { api } = createMockActivityApi();
    const tracker = new ActivityTracker({ api, bookId: BOOK_ID });

    tracker.recordEvent(0.1, 1);
    vi.advanceTimersByTime(30_000);
    tracker.recordEvent(0.12, 1); // +30s
    // Simulate a sudden clock jump (e.g., laptop sleep) bypassing setTimeout
    vi.setSystemTime(new Date(Date.now() + 20 * 60 * 1000));
    tracker.recordEvent(0.14, 1); // gap > 120s -> discarded, NOT capped to +120s

    expect(tracker.getSnapshot().durationMs).toBe(30_000);
    expect(tracker.getSnapshot().activeEventCount).toBe(3);
    expect(tracker.getSnapshot().pausedForIdle).toBe(false);

    vi.advanceTimersByTime(25_000);
    tracker.recordEvent(0.16, 1); // normal reading resumes (+25s)
    expect(tracker.getSnapshot().durationMs).toBe(55_000);
    await tracker.dispose();
  });

  it("supports explicit cap mode when idleMode='cap' is requested", async () => {
    const { api } = createMockActivityApi();
    const tracker = new ActivityTracker({ api, bookId: BOOK_ID, idleMode: "cap" });

    tracker.recordEvent(0.1, 1);
    vi.advanceTimersByTime(45_000);
    tracker.recordEvent(0.12, 1);
    vi.advanceTimersByTime(600_000);
    tracker.recordEvent(0.15, 2);

    expect(tracker.getSnapshot().durationMs).toBe(165_000);
    await tracker.dispose();
  });

  it("respects adaptive idleTimeoutMs updates from page density/WPM", async () => {
    const { api } = createMockActivityApi();
    const tracker = new ActivityTracker({ api, bookId: BOOK_ID });

    tracker.setIdleTimeoutMs(180_000);
    tracker.recordEvent(0.1, 1);
    vi.advanceTimersByTime(150_000);
    // Still active at 150s because dense page allows 180s
    expect(tracker.getSnapshot().pausedForIdle).toBe(false);
    vi.advanceTimersByTime(30_000);
    await Promise.resolve();
    expect(tracker.getSnapshot().pausedForIdle).toBe(true);
    await tracker.dispose();
  });

  it("ignores events and elapsed time while tab is hidden and flushes on hide", async () => {
    const { api, startReadingSession, updateReadingSession } = createMockActivityApi();
    const tracker = new ActivityTracker({ api, bookId: BOOK_ID });

    tracker.recordEvent(0.2); // t=0
    vi.advanceTimersByTime(20_000);
    tracker.recordEvent(0.21); // t=20s -> +20_000ms

    tracker.setHidden(true);
    await Promise.resolve();
    expect(startReadingSession).toHaveBeenCalledTimes(1);
    expect(startReadingSession.mock.calls[0]?.[0]).toMatchObject({
      durationMs: 20_000,
      activeEventCount: 2,
    });

    vi.advanceTimersByTime(15 * 60 * 1000); // hidden for 15 min
    tracker.recordEvent(0.99); // ignored while hidden
    tracker.setHidden(false);

    vi.advanceTimersByTime(10_000);
    tracker.recordEvent(0.22); // gap after unhide is NOT counted
    expect(tracker.getSnapshot().durationMs).toBe(20_000);
    expect(tracker.getSnapshot().activeEventCount).toBe(3);

    vi.advanceTimersByTime(15_000);
    tracker.recordEvent(0.23); // +15_000ms
    expect(tracker.getSnapshot().durationMs).toBe(35_000);

    await tracker.dispose();
    expect(updateReadingSession).toHaveBeenCalledTimes(1);
    expect(updateReadingSession.mock.calls[0]?.[1]).toMatchObject({
      durationMs: 35_000,
      activeEventCount: 4,
    });
  });

  it("does not double-start a session when setHidden and dispose flush concurrently", async () => {
    let resolveStart!: (session: ReadingSession) => void;
    const startReadingSession = vi.fn<ActivityApiClient["startReadingSession"]>().mockReturnValue(
      new Promise<ReadingSession>((resolve) => {
        resolveStart = resolve;
      }),
    );
    const updateReadingSession = vi
      .fn<ActivityApiClient["updateReadingSession"]>()
      .mockResolvedValue(makeSession());
    const tracker = new ActivityTracker({
      api: { startReadingSession, updateReadingSession },
      bookId: BOOK_ID,
    });

    tracker.recordEvent(0.1);
    tracker.setHidden(true);
    const disposePromise = tracker.dispose();

    resolveStart(makeSession({ durationMs: 0, activeEventCount: 1 }));
    await disposePromise;

    expect(startReadingSession).toHaveBeenCalledTimes(1);
  });
});

describe("ActivityView & GoalsEditor", () => {
  const baseActivity: UseActivityResult = {
    summary: null,
    sessions: [],
    nextCursor: null,
    goals: null,
    loading: false,
    savingGoals: false,
    errorMessage: null,
    refresh: async () => {},
    loadGoals: async () => null,
    saveGoals: async () => null,
    clearError: () => {},
  };

  it("renders honest zero-state with inline SVG illustration and explains active reading tracking", () => {
    const html = renderWithMenu(
      createElement(ActivityView, {
        api: {} as ActivityApiClient,
        activity: baseActivity,
      }),
    );

    expect(html).toContain('aria-label="Reading Progress"');
    expect(html).toContain("Only counts time while you’re actively reading");
    expect(html).toContain("No reading sessions yet.");
    expect(html).toContain("<svg");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<table");
  });

  it("renders summary metrics, merged daily rhythm, and human-friendly recent sittings without raw UUIDs or ISO timestamps", () => {
    const html = renderWithMenu(
      createElement(ActivityView, {
        api: {} as ActivityApiClient,
        timeZone: "UTC",
        activity: {
          ...baseActivity,
          summary: makeSummary({
            bookBreakdown: [
              {
                bookId: BOOK_ID,
                title: "Discovery of India",
                format: "epub",
                durationMs: 180_000,
                sessionCount: 1,
                pagesRead: 12,
              },
            ],
          }),
          sessions: [makeSession()],
        },
      }),
    );

    expect(html).toContain("Only counts time while you’re actively reading");
    expect(html).toContain("3m");
    expect(html).toContain('aria-label="Daily rhythm"');
    expect(html).toContain('aria-label="28-day reading consistency"');
    expect(html).not.toContain('aria-label="Daily activity"');
    expect(html).not.toContain("<table");
    expect(html).toContain('aria-label="Recent reading sittings"');
    expect(html).toContain("Discovery of India");
    expect(html).toContain("10% to 25%");
    expect(html).not.toContain(BOOK_ID);
    expect(html).not.toContain(ISO_NOW);
    expect(html).not.toContain("actions");
  });

  it("renders optional detailed stats breakdowns with format chart, BookPoster monograms, and no duplicate book list inside ReadingSpeedCard", () => {
    const html = renderWithMenu(
      createElement(ActivityView, {
        api: {} as ActivityApiClient,
        activity: {
          ...baseActivity,
          summary: makeSummary({
            longestStreakDays: 7,
            avgDailyMinutes: 18.5,
            formatBreakdown: [
              { format: "epub", durationMs: 600_000, sessionCount: 2, pagesRead: 25 },
              { format: "pdf", durationMs: 300_000, sessionCount: 1, pagesRead: 10 },
            ],
            bookBreakdown: [
              {
                bookId: BOOK_ID,
                title: "Discovery of India",
                format: "epub",
                durationMs: 600_000,
                sessionCount: 2,
                pagesRead: 25,
              },
            ],
          }),
          sessions: [makeSession()],
        },
      }),
    );

    expect(html).toContain("Longest streak");
    expect(html).toContain("7 days");
    expect(html).toContain("18.5 min");
    expect(html).toContain('aria-label="Reading by format"');
    expect(html).toContain("epub");
    expect(html).toContain("pdf");
    expect(html).toContain('aria-label="Reading by book"');
    expect(html).toContain("Discovery of India");
    expect(html).toContain("lector-book-poster");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("<img");
  });

  it("renders single-format summary cleanly without a full donut ring", () => {
    const html = renderWithMenu(
      createElement(FormatBreakdownCard, {
        totalDurationMs: 600_000,
        items: [{ format: "epub", durationMs: 600_000, sessionCount: 2, pagesRead: 24 }],
      }),
    );
    expect(html).toContain("100% of your reading");
    expect(html).toContain("24 pages");
    expect(html).toContain("2 sittings");
  });

  it("renders GoalsEditor form with verbatim ReadingGoal field names", () => {
    const onSave = vi.fn<(input: UpsertReadingGoalRequest) => Promise<ReadingGoal | null>>();
    const html = renderWithMenu(
      createElement(GoalsEditor, {
        goals: makeGoal(),
        onSave,
      }),
    );

    expect(html).toContain("<form");
    expect(html).toContain('name="dailyTargetMinutes"');
    expect(html).toContain('name="weeklyTargetMinutes"');
    expect(html).toContain('name="dailyTargetPages"');
    expect(html).toContain('name="weeklyTargetPages"');
    expect(html).toContain('name="timezone"');
    expect(html).toContain('value="30"');
    expect(html).toContain('value="180"');
    expect(html).toContain('value="20"');
    expect(html).toContain('value="120"');
    expect(html).toContain('value="UTC"');
  });

  it("maps API errors to safe user-facing messages", () => {
    expect(
      toSafeActivityErrorMessage(new ActivityApiError(401, "UNAUTHENTICATED", "secret trace")),
    ).not.toContain("secret trace");
  });

  it("refreshes reading activity summary immediately after saveGoals succeeds", async () => {
    const updatedGoal = makeGoal({ dailyTargetMinutes: 45 });
    const refreshedSummary = makeSummary({
      goalProgress: {
        dailyMinutes: { target: 45, actual: 3, ratio: 3 / 45, met: false },
        weeklyMinutes: { target: 180, actual: 3, ratio: 3 / 180, met: false },
      },
    });
    const refreshedSession = makeSession();
    const callOrder: string[] = [];

    const upsertReadingGoals = vi
      .fn<ActivityApiClient["upsertReadingGoals"]>()
      .mockImplementation(async () => {
        callOrder.push("upsertReadingGoals");
        return updatedGoal;
      });
    const getReadingActivity = vi
      .fn<ActivityApiClient["getReadingActivity"]>()
      .mockImplementation(async () => {
        callOrder.push("getReadingActivity");
        return {
          summary: refreshedSummary,
          sessions: [refreshedSession],
          nextCursor: null,
        };
      });

    const input: UpsertReadingGoalRequest = {
      dailyTargetMinutes: 45,
      weeklyTargetMinutes: 180,
      timezone: "UTC",
    };
    const query = { bookId: BOOK_ID, limit: 10 };

    const result = await saveGoalsWithActivityRefresh(
      { upsertReadingGoals, getReadingActivity },
      input,
      query,
    );

    expect(callOrder).toEqual(["upsertReadingGoals", "getReadingActivity"]);
    expect(upsertReadingGoals).toHaveBeenCalledWith(input);
    expect(getReadingActivity).toHaveBeenCalledWith(query);
    expect(result.goals).toEqual(updatedGoal);
    expect(result.activity?.summary.goalProgress?.dailyMinutes?.target).toBe(45);
    expect(result.activity?.sessions).toEqual([refreshedSession]);
  });

  it("returns saved goals without calling getReadingActivity if upsertReadingGoals fails", async () => {
    const upsertReadingGoals = vi
      .fn<ActivityApiClient["upsertReadingGoals"]>()
      .mockRejectedValueOnce(new ActivityApiError(400, "VALIDATION_ERROR", "bad goal"));
    const getReadingActivity = vi.fn<ActivityApiClient["getReadingActivity"]>();

    await expect(
      saveGoalsWithActivityRefresh(
        { upsertReadingGoals, getReadingActivity },
        { dailyTargetMinutes: 10 },
      ),
    ).rejects.toThrow(ActivityApiError);
    expect(getReadingActivity).not.toHaveBeenCalled();
  });

  it("renders merged chart container for dailyBuckets, goal progress, and zero external images", () => {
    const html = renderWithMenu(
      createElement(ActivityView, {
        api: {} as ActivityApiClient,
        activity: {
          ...baseActivity,
          summary: makeSummary(),
          sessions: [makeSession()],
        },
      }),
    );

    expect(html).toContain('data-testid="daily-activity-chart"');
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).toContain('aria-label="Daily rhythm"');
    expect(html).toContain('aria-label="28-day reading consistency"');
    expect(html).not.toContain('aria-label="Daily activity"');
    expect(html).toContain('aria-label="Recent reading sittings"');
    expect(html).not.toContain('data-slot="table"');
    expect(html).toContain('data-slot="progress"');
    expect(html).toContain("tabular-nums");
    expect(html).toContain("30 min");
    expect(html).not.toContain("<img");
  });

  it("omits chart container in zero-state and renders alert banner on error", () => {
    const html = renderWithMenu(
      createElement(ActivityView, {
        api: {} as ActivityApiClient,
        activity: {
          ...baseActivity,
          errorMessage: "Unable to load reading activity.",
        },
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Unable to load reading activity.");
    expect(html).toContain("Try again");
    expect(html).not.toContain("No reading sessions yet.");
    expect(html).not.toContain('data-testid="daily-activity-chart"');
  });

  it("renders GoalsEditor with required ids, alert message, and no external images", () => {
    const onSave = vi.fn<(input: UpsertReadingGoalRequest) => Promise<ReadingGoal | null>>();
    const html = renderWithMenu(
      createElement(GoalsEditor, {
        goals: makeGoal(),
        errorMessage: "Invalid goal values.",
        onSave,
      }),
    );

    expect(html).toContain('aria-label="Reading Goals"');
    expect(html).toContain('id="goal-dailyTargetMinutes"');
    expect(html).toContain('id="goal-weeklyTargetMinutes"');
    expect(html).toContain('id="goal-dailyTargetPages"');
    expect(html).toContain('id="goal-weeklyTargetPages"');
    expect(html).toContain('id="goal-timezone"');
    expect(html).toContain("<datalist");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Invalid goal values.");
    expect(html).toContain("Save goals");
    expect(html).not.toContain("<img");
  });
});

describe("ReadingSpeedCard", () => {
  it("classifies reading speeds into clear human pace bands", () => {
    expect(classifyReadingPace(160).label).toBe("Leisure");
    expect(classifyReadingPace(238).label).toBe("Steady");
    expect(classifyReadingPace(320).label).toBe("Brisk");
    expect(classifyReadingPace(430).label).toBe("Rapid");
  });

  it("renders calibrated global WPM, pace gauge, and per-book breakdown without images", () => {
    const html = renderWithMenu(
      createElement(ReadingSpeedCard, {
        globalWpm: 282,
        books: [
          {
            bookId: BOOK_ID,
            title: "The Analytical Engine",
            format: "epub",
            snapshot: {
              emaWpm: 282.4,
              recentWpms: [275, 280, 288, 285, 284],
              sampleCount: 8,
              globalBaselineWpm: 270,
              updatedAt: ISO_NOW,
            },
          },
        ],
      }),
    );

    expect(html).toContain('aria-label="Reading speed"');
    expect(html).toContain("282");
    expect(html).toContain("WPM");
    expect(html).toContain("Calibrated");
    expect(html).toContain("Steady");
    expect(html).toContain("The Analytical Engine");
    expect(html).toContain("238");
    expect(html).toContain("tabular-nums");
    expect(html).not.toContain("<img");
  });

  it("renders learning baseline state cleanly when no speed data exists yet", () => {
    const html = renderWithMenu(
      createElement(ReadingSpeedCard, {
        globalWpm: null,
        books: [],
      }),
    );

    expect(html).toContain("238");
    expect(html).toContain("Baseline");
    expect(html).toContain("Read a few pages in a row");
  });

  it("renders ReadingSpeedCard inside ActivityView using globalReadingSpeedWpm", () => {
    const html = renderWithMenu(
      createElement(ActivityView, {
        api: {} as ActivityApiClient,
        globalReadingSpeedWpm: 295,
        activity: {
          summary: makeSummary(),
          goals: null,
          sessions: [makeSession()],
          nextCursor: null,
          loading: false,
          refreshing: false,
          savingGoals: false,
          errorMessage: null,
          refresh: async () => {},
          loadGoals: async () => null,
          saveGoals: async () => null,
          clearError: () => {},
        },
      }),
    );

    expect(html).toContain('aria-label="Reading speed"');
    expect(html).toContain("295");
    expect(html).toContain("WPM");
  });
});

describe("progress-helpers", () => {
  it("formats durations cleanly and builds a 28-day consistency strip with gap filling", () => {
    expect(formatDurationMs(3_600_000)).toBe("1h");
    expect(formatDurationMs(4_500_000)).toBe("1h 15m");
    expect(formatDurationMs(180_000)).toBe("3m");
    expect(formatDurationMs(12_000)).toBe("12s");
    // 2026-12-27T23:30:00Z is already 2026-12-28 in Asia/Tokyo (+9).
    expect(
      formatReadableDateKey("2026-12-28", "Asia/Tokyo", new Date("2026-12-27T23:30:00.000Z")),
    ).toBe("Today");
    expect(
      formatReadableDateKey("2026-12-27", "Asia/Tokyo", new Date("2026-12-27T23:30:00.000Z")),
    ).toBe("Yesterday");

    const strip = buildConsistencyStrip(
      [
        {
          date: "2026-12-27",
          durationMs: 1_800_000,
          sessionCount: 2,
          pagesRead: 20,
          progressDelta: 0.1,
        },
      ],
      28,
      "UTC",
      new Date("2026-12-27T12:00:00.000Z"),
    );
    expect(strip).toHaveLength(28);
    expect(strip[27]?.date).toBe("2026-12-27");
    expect(strip[27]?.intensity).toBe(4);
    expect(strip[27]?.isToday).toBe(true);
    expect(strip[0]?.intensity).toBe(0);
  });

  it("computes format shares and book shares sorted descending", () => {
    const formats = computeFormatShares([
      { format: "pdf", durationMs: 300_000, sessionCount: 1, pagesRead: 10 },
      { format: "epub", durationMs: 900_000, sessionCount: 3, pagesRead: 40 },
    ]);
    expect(formats[0]?.format).toBe("epub");
    expect(formats[0]?.sharePercent).toBe(75);
    expect(formats[1]?.sharePercent).toBe(25);

    const wpmMap = new Map([[BOOK_ID, 282]]);
    const books = computeBookShares(
      [
        {
          bookId: "other-book",
          title: "Short Notes",
          format: "pdf",
          durationMs: 300_000,
          sessionCount: 1,
          pagesRead: 30,
        },
        {
          bookId: BOOK_ID,
          title: "Long Novel",
          format: "epub",
          durationMs: 600_000,
          sessionCount: 2,
          pagesRead: 15,
        },
      ],
      "pages",
      wpmMap,
    );
    expect(books[0]?.title).toBe("Short Notes");
    expect(books[0]?.barRatio).toBe(1);
    expect(books[1]?.barRatio).toBe(0.5);
    expect(books[1]?.calibratedWpm).toBe(282);
  });

  it("filters empty zero-duration sessions, resolves titles, detects multi-source, and groups by day", () => {
    const meta = new Map([[BOOK_ID, { title: "Discovery of India", format: "epub" }]]);
    const result = resolveVisibleSittings(
      [
        makeSession({
          publicId: "empty-1",
          durationMs: 0,
          activeEventCount: 0,
          pagesRead: 0,
        }),
        makeSession({
          publicId: "web-1",
          startedAt: "2026-12-27T10:00:00.000Z",
          endedAt: "2026-12-27T10:30:00.000Z",
          durationMs: 1_800_000,
          source: "web",
        }),
        makeSession({
          publicId: "desktop-1",
          startedAt: "2026-12-26T21:00:00.000Z",
          endedAt: "2026-12-26T21:15:00.000Z",
          durationMs: 900_000,
          source: "desktop",
        }),
      ],
      meta,
      "UTC",
      new Date("2026-12-27T15:00:00.000Z"),
    );

    expect(result.hiddenEmptyCount).toBe(1);
    expect(result.hasMultipleSources).toBe(true);
    expect(result.sittings).toHaveLength(2);
    expect(result.sittings[0]?.title).toBe("Discovery of India");
    expect(result.sittings[0]?.durationRatio).toBe(1);
    expect(result.sittings[1]?.durationRatio).toBe(0.5);

    const groups = groupSittingsByDay(result.sittings);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.dayLabel).toBe("Today");
    expect(groups[1]?.dayLabel).toBe("Yesterday");
  });
});
