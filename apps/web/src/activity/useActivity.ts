import type {
  ActivityStatsSummary,
  ReadingActivityQuery,
  ReadingGoal,
  ReadingSession,
  UpsertReadingGoalRequest,
} from "@lector/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeSwrSignature,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "../lib/swr-cache.js";
import { type ActivityApiClient, ActivityApiError } from "./api.js";

export function toSafeActivityErrorMessage(error: unknown): string {
  if (error instanceof ActivityApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Your session couldn’t be verified. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "NOT_FOUND":
        return "We couldn’t find your reading activity. Try refreshing the page.";
      case "VALIDATION_ERROR":
        return "Some goal values aren’t valid. Check your numbers and try again.";
      default:
        return "Couldn’t load or save your reading activity. Please try again.";
    }
  }
  return "Couldn’t load your reading activity. Check your connection and try again.";
}

export async function saveGoalsWithActivityRefresh(
  api: Pick<ActivityApiClient, "upsertReadingGoals" | "getReadingActivity">,
  input: UpsertReadingGoalRequest,
  query?: Partial<ReadingActivityQuery>,
): Promise<{
  readonly goals: ReadingGoal;
  readonly activity: Awaited<ReturnType<ActivityApiClient["getReadingActivity"]>>;
}> {
  const goals = await api.upsertReadingGoals(input);
  const activity = await api.getReadingActivity(query);
  return { goals, activity };
}

export interface UseActivityOptions {
  readonly accountId?: string | null | undefined;
  readonly autoLoad?: boolean;
  readonly query?: Partial<ReadingActivityQuery>;
}

export interface UseActivityResult {
  readonly summary: ActivityStatsSummary | null;
  readonly sessions: readonly ReadingSession[];
  readonly nextCursor: string | null;
  readonly goals: ReadingGoal | null;
  readonly loading: boolean;
  readonly refreshing?: boolean;
  readonly savingGoals: boolean;
  readonly errorMessage: string | null;
  refresh(queryOverride?: Partial<ReadingActivityQuery>): Promise<void>;
  loadGoals(): Promise<ReadingGoal | null>;
  saveGoals(input: UpsertReadingGoalRequest): Promise<ReadingGoal | null>;
  clearError(): void;
}

interface CachedActivityPayload {
  readonly summary: ActivityStatsSummary;
  readonly sessions: readonly ReadingSession[];
  readonly nextCursor: string | null;
}

function normalizeCacheScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function activityCacheKey(query?: Partial<ReadingActivityQuery>): string {
  return `activity:${computeSwrSignature(query ?? {})}`;
}

const GOALS_CACHE_KEY = "goals:current";

export function useActivity(
  api: ActivityApiClient,
  options: UseActivityOptions = {},
): UseActivityResult {
  const { accountId, autoLoad = false, query: initialQuery } = options;
  const cacheScope = normalizeCacheScope(accountId);
  const initialActivityKey = activityCacheKey(initialQuery);

  const initialCachedActivity =
    cacheScope !== null
      ? readSwrCache<CachedActivityPayload>(cacheScope, initialActivityKey)
      : null;
  const initialCachedGoals =
    cacheScope !== null ? readSwrCache<ReadingGoal | null>(cacheScope, GOALS_CACHE_KEY) : null;

  const [summary, setSummary] = useState<ActivityStatsSummary | null>(
    () => initialCachedActivity?.data.summary ?? null,
  );
  const [sessions, setSessions] = useState<readonly ReadingSession[]>(
    () => initialCachedActivity?.data.sessions ?? [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    () => initialCachedActivity?.data.nextCursor ?? null,
  );
  const [goals, setGoals] = useState<ReadingGoal | null>(() => initialCachedGoals?.data ?? null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [savingGoals, setSavingGoals] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hasLoadedRef = useRef(initialCachedActivity !== null || initialCachedGoals !== null);
  const lastActivitySigRef = useRef<string | null>(
    initialCachedActivity !== null && initialCachedGoals !== null
      ? computeSwrSignature({
          summary: initialCachedActivity.data.summary,
          sessions: initialCachedActivity.data.sessions,
          nextCursor: initialCachedActivity.data.nextCursor,
          goals: initialCachedGoals.data,
        })
      : null,
  );

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    const cachedActivity = readSwrCache<CachedActivityPayload>(cacheScope, initialActivityKey);
    if (cachedActivity) {
      hasLoadedRef.current = true;
      setSummary(cachedActivity.data.summary);
      setSessions(cachedActivity.data.sessions);
      setNextCursor(cachedActivity.data.nextCursor);
    }
    const cachedGoals = readSwrCache<ReadingGoal | null>(cacheScope, GOALS_CACHE_KEY);
    if (cachedGoals) {
      hasLoadedRef.current = true;
      setGoals(cachedGoals.data);
    }
  }, [cacheScope, initialActivityKey]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const refresh = useCallback(
    async (queryOverride?: Partial<ReadingActivityQuery>) => {
      const targetQuery = queryOverride ?? initialQuery;
      const isInitialLoad = !hasLoadedRef.current;
      if (isInitialLoad) {
        setLoading(true);
        setErrorMessage(null);
      } else {
        setRefreshing(true);
        setErrorMessage(null);
      }
      try {
        const [activityPage, currentGoals] = await Promise.all([
          api.getReadingActivity(targetQuery),
          api.getReadingGoals(),
        ]);
        hasLoadedRef.current = true;
        const activityPayload: CachedActivityPayload = {
          summary: activityPage.summary,
          sessions: activityPage.sessions,
          nextCursor: activityPage.nextCursor,
        };
        const nextSig = computeSwrSignature({
          summary: activityPage.summary,
          sessions: activityPage.sessions,
          nextCursor: activityPage.nextCursor,
          goals: currentGoals,
        });
        if (nextSig !== lastActivitySigRef.current) {
          lastActivitySigRef.current = nextSig;
          setSummary(activityPage.summary);
          setSessions(activityPage.sessions);
          setNextCursor(activityPage.nextCursor);
          setGoals(currentGoals);
        }
        if (cacheScope !== null) {
          writeSwrCache(cacheScope, activityCacheKey(targetQuery), activityPayload);
          writeSwrCache(cacheScope, GOALS_CACHE_KEY, currentGoals);
        }
      } catch (error) {
        setErrorMessage(toSafeActivityErrorMessage(error));
      } finally {
        if (isInitialLoad) {
          setLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    },
    [api, cacheScope, initialQuery],
  );

  const loadGoals = useCallback(async (): Promise<ReadingGoal | null> => {
    const isInitialLoad = !hasLoadedRef.current;
    if (isInitialLoad) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setErrorMessage(null);
    try {
      const currentGoals = await api.getReadingGoals();
      hasLoadedRef.current = true;
      setGoals(currentGoals);
      if (cacheScope !== null) {
        writeSwrCache(cacheScope, GOALS_CACHE_KEY, currentGoals);
      }
      return currentGoals;
    } catch (error) {
      setErrorMessage(toSafeActivityErrorMessage(error));
      return null;
    } finally {
      if (isInitialLoad) {
        setLoading(false);
      } else {
        setRefreshing(false);
      }
    }
  }, [api, cacheScope]);

  const saveGoals = useCallback(
    async (input: UpsertReadingGoalRequest): Promise<ReadingGoal | null> => {
      setSavingGoals(true);
      setErrorMessage(null);
      try {
        const { goals: saved, activity: activityPage } = await saveGoalsWithActivityRefresh(
          api,
          input,
          initialQuery,
        );
        hasLoadedRef.current = true;
        const activityPayload: CachedActivityPayload = {
          summary: activityPage.summary,
          sessions: activityPage.sessions,
          nextCursor: activityPage.nextCursor,
        };
        lastActivitySigRef.current = computeSwrSignature({
          summary: activityPage.summary,
          sessions: activityPage.sessions,
          nextCursor: activityPage.nextCursor,
          goals: saved,
        });
        setGoals(saved);
        setSummary(activityPage.summary);
        setSessions(activityPage.sessions);
        setNextCursor(activityPage.nextCursor);
        if (cacheScope !== null) {
          writeSwrCache(cacheScope, activityCacheKey(initialQuery), activityPayload, {
            broadcast: true,
          });
          writeSwrCache(cacheScope, GOALS_CACHE_KEY, saved, { broadcast: true });
        }
        return saved;
      } catch (error) {
        setErrorMessage(toSafeActivityErrorMessage(error));
        return null;
      } finally {
        setSavingGoals(false);
      }
    },
    [api, cacheScope, initialQuery],
  );

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refresh();
  }, [autoLoad, refresh]);

  useEffect(() => {
    if (cacheScope === null) {
      return;
    }
    return subscribeSwrInvalidation(cacheScope, "activity:", () => {
      void refresh();
    });
  }, [cacheScope, refresh]);

  return {
    summary,
    sessions,
    nextCursor,
    goals,
    loading,
    refreshing,
    savingGoals,
    errorMessage,
    refresh,
    loadGoals,
    saveGoals,
    clearError,
  };
}
