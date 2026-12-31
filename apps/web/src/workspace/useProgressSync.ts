import type { BookRecord } from "@lector/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sortBooksForHome } from "../home/home-helpers.js";
import type { LibraryApiClient } from "../library/api.js";
import {
  type LocalProgressSnapshot,
  flushPendingLocalProgress,
  isBrowserOffline,
  readAllLocalProgress,
  reconcileServerProgress,
  subscribeLocalProgress,
  toProgressNumberMap,
} from "../reader/progress-store.js";

export const PROGRESS_SYNC_CONCURRENCY = 4;
export const PROGRESS_REVALIDATE_THROTTLE_MS = 2 * 60 * 1000;

export interface UseProgressSyncOptions {
  readonly accountId: string | null;
  readonly books: readonly BookRecord[];
  readonly activeTab: string;
  readonly libraryApi: LibraryApiClient;
  readonly autoLoadLibrary: boolean;
  readonly concurrency?: number;
  readonly revalidateThrottleMs?: number;
}

export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) {
    return;
  }
  const safeLimit = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runners = Array.from({ length: safeLimit }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item !== undefined) {
        await worker(item);
      }
    }
  });
  await Promise.all(runners);
}

/**
 * Local-first reading progress subscription + server reconciliation for Home and Library views.
 */
export function useProgressSync(options: UseProgressSyncOptions) {
  const {
    accountId,
    books,
    activeTab,
    libraryApi,
    autoLoadLibrary,
    concurrency = PROGRESS_SYNC_CONCURRENCY,
    revalidateThrottleMs = PROGRESS_REVALIDATE_THROTTLE_MS,
  } = options;

  const homeSortedBookIds = useMemo(
    () =>
      sortBooksForHome(books)
        .slice(0, 6)
        .map((book) => book.publicId),
    [books],
  );

  const [progressSnapshots, setProgressSnapshots] = useState<
    Readonly<Record<string, LocalProgressSnapshot>>
  >(() => readAllLocalProgress(accountId));
  const fetchedProgressIdsRef = useRef<Set<string>>(new Set());
  const inFlightIdsRef = useRef<Set<string>>(new Set());
  const lastRevalidateAtRef = useRef(0);
  const progressAccountIdRef = useRef<string | null>(accountId);

  useEffect(() => {
    if (progressAccountIdRef.current !== accountId) {
      progressAccountIdRef.current = accountId;
      fetchedProgressIdsRef.current = new Set();
      inFlightIdsRef.current = new Set();
      lastRevalidateAtRef.current = 0;
      setProgressSnapshots(readAllLocalProgress(accountId));
    }
    return subscribeLocalProgress((event) => {
      if (event.type === "clear") {
        setProgressSnapshots({});
        return;
      }
      if (event.type === "remove") {
        setProgressSnapshots((prev) => {
          if (!(event.bookId in prev)) {
            return prev;
          }
          const next = { ...prev };
          delete next[event.bookId];
          return next;
        });
        return;
      }
      setProgressSnapshots((prev) => ({
        ...prev,
        [event.bookId]: event.snapshot,
      }));
    }, accountId);
  }, [accountId]);

  const bookProgressById = useMemo(
    () => toProgressNumberMap(progressSnapshots),
    [progressSnapshots],
  );

  const lastReadBook = useMemo(() => {
    const readingBooks = books.filter((book) => book.status === "reading");
    if (readingBooks.length === 0) {
      return null;
    }
    const getActivityTimestamp = (book: BookRecord): string => {
      const localLastReadAt = progressSnapshots[book.publicId]?.lastReadAt;
      if (localLastReadAt && localLastReadAt > book.updatedAt) {
        return localLastReadAt;
      }
      return book.updatedAt;
    };
    return readingBooks.reduce((latest, candidate) =>
      getActivityTimestamp(candidate) > getActivityTimestamp(latest) ? candidate : latest,
    );
  }, [books, progressSnapshots]);

  const lastReadBookId = lastReadBook?.publicId ?? null;
  const lastReadProgress = lastReadBookId ? (bookProgressById[lastReadBookId] ?? null) : null;

  const progressBookIdsKey = useMemo(() => {
    const ids = new Set<string>(homeSortedBookIds);
    if (lastReadBookId) {
      ids.add(lastReadBookId);
    }
    if (activeTab === "library") {
      for (const book of books) {
        ids.add(book.publicId);
      }
    }
    return Array.from(ids)
      .filter((id) => id.length > 0)
      .sort()
      .join(",");
  }, [activeTab, books, homeSortedBookIds, lastReadBookId]);

  const revalidateProgressForIds = useCallback(
    async (ids: readonly string[], options?: { readonly markFetchedOnSuccess?: boolean }) => {
      if (ids.length === 0 || isBrowserOffline()) {
        return;
      }
      const uniquePending = ids.filter((id) => id.length > 0 && !inFlightIdsRef.current.has(id));
      if (uniquePending.length === 0) {
        return;
      }
      for (const id of uniquePending) {
        inFlightIdsRef.current.add(id);
      }
      try {
        await flushPendingLocalProgress(libraryApi, accountId);
        let shouldPushAfterReconcile = false;
        await runWithConcurrency(uniquePending, concurrency, async (bookId) => {
          try {
            const record = await libraryApi.getProgress(bookId);
            const reconciled = reconcileServerProgress(bookId, record, accountId);
            if (reconciled.winner === "local" && reconciled.shouldPush) {
              shouldPushAfterReconcile = true;
            }
            if (options?.markFetchedOnSuccess) {
              fetchedProgressIdsRef.current.add(bookId);
            }
          } catch {
            // Leave out of fetchedProgressIdsRef so transient failures retry on next pass.
          }
        });
        if (shouldPushAfterReconcile) {
          await flushPendingLocalProgress(libraryApi, accountId);
        }
      } finally {
        for (const id of uniquePending) {
          inFlightIdsRef.current.delete(id);
        }
      }
    },
    [accountId, concurrency, libraryApi],
  );

  useEffect(() => {
    if (!autoLoadLibrary || progressBookIdsKey === "" || isBrowserOffline()) {
      return;
    }
    const missingIds = progressBookIdsKey
      .split(",")
      .filter(
        (id) =>
          id.length > 0 &&
          !fetchedProgressIdsRef.current.has(id) &&
          !inFlightIdsRef.current.has(id),
      );
    if (missingIds.length === 0) {
      return;
    }
    void revalidateProgressForIds(missingIds, { markFetchedOnSuccess: true });
  }, [autoLoadLibrary, progressBookIdsKey, revalidateProgressForIds]);

  useEffect(() => {
    if (!autoLoadLibrary || typeof window === "undefined") {
      return;
    }
    const handleReconnectOrResume = (force: boolean) => {
      if (isBrowserOffline()) {
        return;
      }
      const nowMs = Date.now();
      if (!force && nowMs - lastRevalidateAtRef.current < revalidateThrottleMs) {
        return;
      }
      const ids = progressBookIdsKey === "" ? [] : progressBookIdsKey.split(",");
      if (ids.length === 0) {
        return;
      }
      lastRevalidateAtRef.current = nowMs;
      void revalidateProgressForIds(ids, { markFetchedOnSuccess: true });
    };
    const handleOnline = () => handleReconnectOrResume(true);
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        handleReconnectOrResume(false);
      }
    };
    window.addEventListener("online", handleOnline);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    return () => {
      window.removeEventListener("online", handleOnline);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [autoLoadLibrary, progressBookIdsKey, revalidateProgressForIds, revalidateThrottleMs]);

  return {
    bookProgressById,
    lastReadBook,
    lastReadProgress,
  };
}
