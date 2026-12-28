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

export interface UseProgressSyncOptions {
  readonly accountId: string | null;
  readonly books: readonly BookRecord[];
  readonly activeTab: string;
  readonly libraryApi: LibraryApiClient;
  readonly autoLoadLibrary: boolean;
}

/**
 * Local-first reading progress subscription + server reconciliation for Home and Library views.
 */
export function useProgressSync(options: UseProgressSyncOptions) {
  const { accountId, books, activeTab, libraryApi, autoLoadLibrary } = options;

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
  const progressAccountIdRef = useRef<string | null>(accountId);

  useEffect(() => {
    if (progressAccountIdRef.current !== accountId) {
      progressAccountIdRef.current = accountId;
      fetchedProgressIdsRef.current = new Set();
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
    async (ids: readonly string[]) => {
      if (ids.length === 0 || isBrowserOffline()) {
        return;
      }
      await flushPendingLocalProgress(libraryApi, accountId);
      let shouldPushAfterReconcile = false;
      await Promise.allSettled(
        ids.map(async (bookId) => {
          const record = await libraryApi.getProgress(bookId);
          const reconciled = reconcileServerProgress(bookId, record, accountId);
          if (reconciled.winner === "local" && reconciled.shouldPush) {
            shouldPushAfterReconcile = true;
          }
        }),
      );
      if (shouldPushAfterReconcile) {
        await flushPendingLocalProgress(libraryApi, accountId);
      }
    },
    [accountId, libraryApi],
  );

  useEffect(() => {
    if (!autoLoadLibrary || progressBookIdsKey === "" || isBrowserOffline()) {
      return;
    }
    const missingIds = progressBookIdsKey
      .split(",")
      .filter((id) => id.length > 0 && !fetchedProgressIdsRef.current.has(id));
    if (missingIds.length === 0) {
      return;
    }
    for (const id of missingIds) {
      fetchedProgressIdsRef.current.add(id);
    }
    void revalidateProgressForIds(missingIds);
  }, [autoLoadLibrary, progressBookIdsKey, revalidateProgressForIds]);

  useEffect(() => {
    if (!autoLoadLibrary || typeof window === "undefined") {
      return;
    }
    const handleReconnectOrResume = () => {
      if (isBrowserOffline()) {
        return;
      }
      const ids = progressBookIdsKey === "" ? [] : progressBookIdsKey.split(",");
      void revalidateProgressForIds(ids);
    };
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        handleReconnectOrResume();
      }
    };
    window.addEventListener("online", handleReconnectOrResume);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    return () => {
      window.removeEventListener("online", handleReconnectOrResume);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [autoLoadLibrary, progressBookIdsKey, revalidateProgressForIds]);

  return {
    bookProgressById,
    lastReadBook,
    lastReadProgress,
  };
}
