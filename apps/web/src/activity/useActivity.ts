import type {
  ActivityStatsSummary,
  ReadingActivityQuery,
  ReadingGoal,
  ReadingSession,
  UpsertReadingGoalRequest,
} from "@lector/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ActivityApiClient, ActivityApiError } from "./api.js";

export function toSafeActivityErrorMessage(error: unknown): string {
  if (error instanceof ActivityApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "NOT_FOUND":
        return "Reading activity data was not found.";
      case "VALIDATION_ERROR":
        return "Invalid reading activity or goal values. Please check your input.";
      default:
        return "Unable to load or save reading activity. Please try again.";
    }
  }
  return "Something went wrong while accessing reading activity. Please try again.";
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

export function useActivity(
  api: ActivityApiClient,
  options: UseActivityOptions = {},
): UseActivityResult {
  const { autoLoad = false, query: initialQuery } = options;

  const [summary, setSummary] = useState<ActivityStatsSummary | null>(null);
  const [sessions, setSessions] = useState<readonly ReadingSession[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [goals, setGoals] = useState<ReadingGoal | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [savingGoals, setSavingGoals] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const lastActivitySigRef = useRef<string | null>(null);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const refresh = useCallback(
    async (queryOverride?: Partial<ReadingActivityQuery>) => {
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
          api.getReadingActivity(queryOverride ?? initialQuery),
          api.getReadingGoals(),
        ]);
        hasLoadedRef.current = true;
        const nextSig = JSON.stringify({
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
    [api, initialQuery],
  );

  const loadGoals = useCallback(async (): Promise<ReadingGoal | null> => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const currentGoals = await api.getReadingGoals();
      setGoals(currentGoals);
      return currentGoals;
    } catch (error) {
      setErrorMessage(toSafeActivityErrorMessage(error));
      return null;
    } finally {
      setLoading(false);
    }
  }, [api]);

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
        setGoals(saved);
        setSummary(activityPage.summary);
        setSessions(activityPage.sessions);
        setNextCursor(activityPage.nextCursor);
        return saved;
      } catch (error) {
        setErrorMessage(toSafeActivityErrorMessage(error));
        return null;
      } finally {
        setSavingGoals(false);
      }
    },
    [api, initialQuery],
  );

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refresh();
  }, [autoLoad, refresh]);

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
