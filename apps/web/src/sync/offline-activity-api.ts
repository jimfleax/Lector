import type {
  ActivityStatsSummary,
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
  applyNullableField,
  createOfflineAdapter,
} from "./offline-adapter.js";

const READING_GOAL_ENTITY_ID = "current";
const ESTIMATION_METHOD = "active_events_capped_idle_v1" as const;

function resolveAdapter(adapterOrOptions: OfflineAdapter | OfflineAdapterOptions): OfflineAdapter {
  return "readWithFallback" in adapterOrOptions
    ? adapterOrOptions
    : createOfflineAdapter(adapterOrOptions);
}

function toSessionCacheEntries(sessions: readonly ReadingSession[]) {
  return sessions.map((session) => ({
    publicId: session.publicId,
    payload: session,
    updatedAt: session.updatedAt,
  }));
}

function buildLocalActivitySummary(sessions: readonly ReadingSession[]): ActivityStatsSummary {
  let totalDurationMs = 0;
  let totalPagesRead = 0;
  let totalProgressDelta = 0;
  const days = new Set<string>();

  for (const session of sessions) {
    totalDurationMs += session.durationMs;
    totalPagesRead += session.pagesRead ?? 0;
    if (
      typeof session.startProgress === "number" &&
      typeof session.endProgress === "number" &&
      session.endProgress > session.startProgress
    ) {
      totalProgressDelta += session.endProgress - session.startProgress;
    }
    days.add(session.startedAt.slice(0, 10));
  }

  return {
    totalDurationMs,
    totalSessions: sessions.length,
    totalPagesRead,
    totalProgressDelta,
    activeDays: days.size,
    currentStreakDays: days.size > 0 ? 1 : 0,
    dailyBuckets: [],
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
          adapter.cacheEntities("reading_session", toSessionCacheEntries([session])),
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
          adapter.cacheEntities("reading_session", toSessionCacheEntries([session])),
        buildLocal: ({ nowIso, existing }) => {
          const prev = existing?.payload;
          const payload: ReadingSession = {
            ...(prev ?? {
              publicId: sessionId,
              bookId: sessionId,
              startedAt: nowIso,
              durationMs: 0,
              activeEventCount: 0,
              estimationMethod: ESTIMATION_METHOD,
              source: "web" as const,
              createdAt: nowIso,
              schemaVersion: 1,
            }),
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
          adapter.cacheEntities("reading_session", toSessionCacheEntries(page.sessions)),
        readLocal: async (store) => {
          const records = await store.listEntities<ReadingSession>("reading_session");
          const sessions = records
            .map((rec) => rec.payload)
            .filter(
              (s): s is ReadingSession =>
                s !== null &&
                typeof s === "object" &&
                typeof s.publicId === "string" &&
                (query.bookId === undefined || s.bookId === query.bookId),
            )
            .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
          const limited = sessions.slice(0, query.limit ?? 20);
          return {
            summary: buildLocalActivitySummary(sessions),
            sessions: limited,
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
          const payload: ReadingGoal = {
            ...(existing?.payload ?? {}),
            updatedAt: nowIso,
            revision: nextRevision,
          };
          const mutable = payload as unknown as Record<string, unknown>;
          applyNullableField(mutable, "dailyTargetMinutes", input.dailyTargetMinutes);
          applyNullableField(mutable, "weeklyTargetMinutes", input.weeklyTargetMinutes);
          applyNullableField(mutable, "dailyTargetPages", input.dailyTargetPages);
          applyNullableField(mutable, "weeklyTargetPages", input.weeklyTargetPages);
          applyNullableField(mutable, "timezone", input.timezone);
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
