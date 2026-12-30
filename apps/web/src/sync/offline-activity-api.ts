import type {
  ActivityStatsSummary,
  DailyActivityBucket,
  ReadingActivityQuery,
  ReadingGoal,
  ReadingSession,
  StartReadingSessionRequest,
  UpdateReadingSessionRequest,
  UpsertReadingGoalRequest,
} from "@lector/contracts";
import type { ActivityApiClient, ReadingActivityPage } from "../activity/api.js";
import {
  type OfflineAdapter,
  type OfflineAdapterOptions,
  listCachedFiltered,
  mergeNullableFields,
  resolveAdapter,
  toCacheEntries,
} from "./offline-adapter.js";

const READING_GOAL_ENTITY_ID = "current";
const ESTIMATION_METHOD = "active_events_capped_idle_v1" as const;

function computeConsecutiveStreakDays(sortedDatesAsc: readonly string[]): number {
  if (sortedDatesAsc.length === 0) {
    return 0;
  }
  let streak = 1;
  for (let i = sortedDatesAsc.length - 1; i > 0; i -= 1) {
    const current = sortedDatesAsc[i];
    const previous = sortedDatesAsc[i - 1];
    if (!current || !previous) {
      break;
    }
    const diffMs = Date.parse(`${current}T00:00:00.000Z`) - Date.parse(`${previous}T00:00:00.000Z`);
    if (diffMs === 86_400_000) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

function buildLocalActivitySummary(sessions: readonly ReadingSession[]): ActivityStatsSummary {
  let totalDurationMs = 0;
  let totalPagesRead = 0;
  let totalProgressDelta = 0;
  const buckets = new Map<string, DailyActivityBucket>();

  for (const session of sessions) {
    const progressDelta =
      typeof session.startProgress === "number" &&
      typeof session.endProgress === "number" &&
      session.endProgress > session.startProgress
        ? session.endProgress - session.startProgress
        : 0;
    const pagesRead = session.pagesRead ?? 0;
    const dateKey = session.startedAt.slice(0, 10);

    totalDurationMs += session.durationMs;
    totalPagesRead += pagesRead;
    totalProgressDelta += progressDelta;

    const existing = buckets.get(dateKey);
    if (existing) {
      buckets.set(dateKey, {
        date: dateKey,
        durationMs: existing.durationMs + session.durationMs,
        sessionCount: existing.sessionCount + 1,
        pagesRead: existing.pagesRead + pagesRead,
        progressDelta: existing.progressDelta + progressDelta,
      });
    } else {
      buckets.set(dateKey, {
        date: dateKey,
        durationMs: session.durationMs,
        sessionCount: 1,
        pagesRead,
        progressDelta,
      });
    }
  }

  const dailyBuckets = Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date));
  const sortedDatesAsc = dailyBuckets.map((bucket) => bucket.date);

  return {
    totalDurationMs,
    totalSessions: sessions.length,
    totalPagesRead,
    totalProgressDelta,
    activeDays: dailyBuckets.length,
    currentStreakDays: computeConsecutiveStreakDays(sortedDatesAsc),
    dailyBuckets,
    goalProgress: {},
  };
}

export function createOfflineActivityApi(
  baseApi: ActivityApiClient,
  adapterOrOptions: OfflineAdapter | OfflineAdapterOptions,
): ActivityApiClient {
  const adapter = resolveAdapter(adapterOrOptions);

  return {
    startReadingSession(input: StartReadingSessionRequest): Promise<ReadingSession> {
      const publicId = input.publicId ?? adapter.generateId();
      return adapter.writeWithQueue({
        entityType: "reading_session",
        entityPublicId: publicId,
        operationType: "create",
        remoteCall: () => baseApi.startReadingSession({ ...input, publicId }),
        onOnlineResult: (session) =>
          adapter.cacheEntities("reading_session", toCacheEntries([session])),
        buildLocal: ({ nowIso }) => {
          const payload: ReadingSession = {
            publicId,
            bookId: input.bookId,
            ...(input.deviceId !== undefined ? { deviceId: input.deviceId } : {}),
            startedAt: input.startedAt ?? nowIso,
            endedAt: input.endedAt ?? null,
            durationMs: input.durationMs ?? 0,
            activeEventCount: input.activeEventCount ?? 0,
            ...(input.idleCapSeconds !== undefined ? { idleCapSeconds: input.idleCapSeconds } : {}),
            estimationMethod: ESTIMATION_METHOD,
            ...(input.startProgress !== undefined ? { startProgress: input.startProgress } : {}),
            ...(input.endProgress !== undefined ? { endProgress: input.endProgress } : {}),
            ...(input.pagesRead !== undefined ? { pagesRead: input.pagesRead } : {}),
            source: input.source,
            createdAt: nowIso,
            updatedAt: nowIso,
            schemaVersion: 1,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            opPayload: {
              bookId: payload.bookId,
              startedAt: payload.startedAt,
              endedAt: payload.endedAt,
              durationMs: payload.durationMs,
              activeEventCount: payload.activeEventCount,
              idleCapSeconds: payload.idleCapSeconds,
              startProgress: payload.startProgress,
              endProgress: payload.endProgress,
              pagesRead: payload.pagesRead,
              source: payload.source,
            },
          };
        },
      });
    },

    updateReadingSession(
      sessionId: string,
      input: UpdateReadingSessionRequest,
    ): Promise<ReadingSession> {
      return adapter.writeWithQueue({
        entityType: "reading_session",
        entityPublicId: sessionId,
        operationType: "update",
        remoteCall: () => baseApi.updateReadingSession(sessionId, input),
        onOnlineResult: (session) =>
          adapter.cacheEntities("reading_session", toCacheEntries([session])),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          if (!prev) {
            throw new Error(
              "Can't update this reading session offline because it isn't saved on this device yet.",
            );
          }
          const payload: ReadingSession = {
            ...prev,
            ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
            ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
            ...(input.activeEventCount !== undefined
              ? { activeEventCount: input.activeEventCount }
              : {}),
            ...(input.idleCapSeconds !== undefined ? { idleCapSeconds: input.idleCapSeconds } : {}),
            ...(input.endProgress !== undefined ? { endProgress: input.endProgress } : {}),
            ...(input.pagesRead !== undefined ? { pagesRead: input.pagesRead } : {}),
            updatedAt: nowIso,
          };
          return {
            payload,
            updatedAt: nowIso,
            revision: 1,
            opPayload: {
              bookId: payload.bookId,
              startedAt: payload.startedAt,
              endedAt: payload.endedAt,
              durationMs: payload.durationMs,
              activeEventCount: payload.activeEventCount,
              idleCapSeconds: payload.idleCapSeconds,
              startProgress: payload.startProgress,
              endProgress: payload.endProgress,
              pagesRead: payload.pagesRead,
              source: payload.source,
            },
          };
        },
      });
    },

    getReadingActivity: (query: Partial<ReadingActivityQuery> = {}): Promise<ReadingActivityPage> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.getReadingActivity(query),
        onOnlineResult: (page) =>
          adapter.cacheEntities("reading_session", toCacheEntries(page.sessions)),
        readLocal: async (store) => {
          const all = await listCachedFiltered<ReadingSession>(store, "reading_session", {
            matches: (s) => query.bookId === undefined || s.bookId === query.bookId,
            sortBy: (a, b) => b.startedAt.localeCompare(a.startedAt),
            limit: Number.MAX_SAFE_INTEGER,
          });
          return {
            summary: buildLocalActivitySummary(all.items),
            sessions: all.items.slice(0, query.limit ?? 20),
            nextCursor: null,
          };
        },
      }),

    getReadingGoals: (): Promise<ReadingGoal> =>
      adapter.readWithFallback({
        remoteCall: () => baseApi.getReadingGoals(),
        onOnlineResult: (goals) =>
          adapter.cacheEntities("reading_goal", [
            {
              publicId: READING_GOAL_ENTITY_ID,
              payload: goals,
              updatedAt: goals.updatedAt,
              revision: goals.revision,
            },
          ]),
        readLocal: async (store) => {
          const rec = await store.getEntity<ReadingGoal>("reading_goal", READING_GOAL_ENTITY_ID);
          if (rec) {
            return rec.payload;
          }
          return { updatedAt: adapter.now().toISOString(), revision: 0 };
        },
      }),

    upsertReadingGoals(input: UpsertReadingGoalRequest): Promise<ReadingGoal> {
      return adapter.writeWithQueue({
        entityType: "reading_goal",
        entityPublicId: READING_GOAL_ENTITY_ID,
        operationType: "update",
        remoteCall: () => baseApi.upsertReadingGoals(input),
        onOnlineResult: (goals) =>
          adapter.cacheEntities("reading_goal", [
            {
              publicId: READING_GOAL_ENTITY_ID,
              payload: goals,
              updatedAt: goals.updatedAt,
              revision: goals.revision,
            },
          ]),
        buildLocal: ({ nowIso, existing }) => {
          const nextRevision = (existing?.payload?.revision ?? existing?.revision ?? 0) + 1;
          const payload = mergeNullableFields<ReadingGoal>(
            {
              ...(existing?.payload ?? {}),
              updatedAt: nowIso,
              revision: nextRevision,
            },
            {
              dailyTargetMinutes: input.dailyTargetMinutes,
              weeklyTargetMinutes: input.weeklyTargetMinutes,
              dailyTargetPages: input.dailyTargetPages,
              weeklyTargetPages: input.weeklyTargetPages,
              timezone: input.timezone,
            },
          );
          return {
            payload,
            updatedAt: nowIso,
            revision: nextRevision,
            opPayload: {
              dailyTargetMinutes: input.dailyTargetMinutes,
              weeklyTargetMinutes: input.weeklyTargetMinutes,
              dailyTargetPages: input.dailyTargetPages,
              weeklyTargetPages: input.weeklyTargetPages,
              timezone: input.timezone,
            },
          };
        },
      });
    },
  };
}
