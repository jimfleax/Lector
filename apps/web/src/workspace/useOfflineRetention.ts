import type { BookRecord, OfflineRetentionDays } from "@lector/contracts";
import {
  type BinaryMetaRecord,
  type StorageQuotaInfo,
  planOfflineEvictions,
} from "@lector/platform-web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PersistentFileStore } from "../library/persistent-file-store.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { hasGoogleDriveSource, isPersistentFileStore } from "../library/useBookTransfers.js";
import type { OfflineStorageEntry } from "../sync/OfflineStoragePanel.js";

export interface UseOfflineRetentionOptions {
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly books: readonly BookRecord[];
  readonly activeBook: BookRecord | null;
  readonly activeTransferIds: readonly string[] | ReadonlySet<string>;
  readonly retentionDays: OfflineRetentionDays;
  readonly autoLoadLibrary: boolean;
  readonly autoLoadSync: boolean;
  readonly libraryReady: boolean;
  readonly activeTab: string;
  readonly onAttachFileForBook: (publicId: string, file: File) => void;
}

export function useOfflineRetention(options: UseOfflineRetentionOptions) {
  const {
    fileStore,
    books,
    activeBook,
    activeTransferIds,
    retentionDays,
    autoLoadLibrary,
    autoLoadSync,
    libraryReady,
    activeTab,
    onAttachFileForBook,
  } = options;

  const [quota, setQuota] = useState<StorageQuotaInfo | null>(null);
  const [persisted, setPersisted] = useState<boolean | "unsupported" | null>(null);
  const [binaryMetaList, setBinaryMetaList] = useState<readonly BinaryMetaRecord[]>([]);

  const refreshStorageState = useCallback(async () => {
    if (!isPersistentFileStore(fileStore)) {
      return;
    }
    const [nextQuota, nextMeta] = await Promise.all([
      fileStore.getStorageQuota(),
      fileStore.listBinaryMeta(),
    ]);
    setQuota(nextQuota);
    setBinaryMetaList(nextMeta);
  }, [fileStore]);

  const binaryMetaById = useMemo(() => {
    const map: Record<string, BinaryMetaRecord> = {};
    for (const meta of binaryMetaList) {
      map[meta.publicId] = meta;
    }
    return map;
  }, [binaryMetaList]);

  const booksRef = useRef(books);
  booksRef.current = books;
  const activeBookRef = useRef(activeBook);
  activeBookRef.current = activeBook;
  const activeTransferIdsRef = useRef(activeTransferIds);
  activeTransferIdsRef.current = activeTransferIds;
  const retentionDaysRef = useRef(retentionDays);
  retentionDaysRef.current = retentionDays;

  const runOfflineRetentionCleanup = useCallback(
    async (requiredBytes = 0) => {
      if (!isPersistentFileStore(fileStore)) {
        return;
      }
      const [metaRecords, quotaInfo] = await Promise.all([
        fileStore.listBinaryMeta(),
        fileStore.getStorageQuota(),
      ]);
      const booksById = new Map(
        booksRef.current.map((book) => [
          book.publicId,
          {
            publicId: book.publicId,
            status: book.status,
            hasCloudBackup: hasGoogleDriveSource(book),
          },
        ]),
      );
      const protectedBookIds = new Set<string>(activeTransferIdsRef.current);
      if (activeBookRef.current) {
        protectedBookIds.add(activeBookRef.current.publicId);
      }
      const plan = planOfflineEvictions({
        metaRecords,
        booksById,
        retentionDays: retentionDaysRef.current,
        nowMs: Date.now(),
        protectedBookIds,
        requiredBytes,
        availableBytes: quotaInfo.supported ? quotaInfo.available : null,
        protectLocalOnlyFromAgeEviction: true,
      });
      if (plan.evictions.length > 0) {
        for (const candidate of plan.evictions) {
          await fileStore.evictFile(candidate.publicId, candidate.reason);
        }
      }
      await refreshStorageState();
    },
    [fileStore, refreshStorageState],
  );

  // Register quota evictor so OPFS saves automatically free eligible non-reading books first.
  useEffect(() => {
    if (!isPersistentFileStore(fileStore)) {
      return;
    }
    fileStore.setQuotaEvictor((requiredBytes) => runOfflineRetentionCleanup(requiredBytes));
    return () => {
      fileStore.setQuotaEvictor(undefined);
    };
  }, [fileStore, runOfflineRetentionCleanup]);

  // Reconcile evictions and hydrate offline metadata once on mount / book load.
  const initialCleanupDoneRef = useRef(false);
  useEffect(() => {
    if (!isPersistentFileStore(fileStore)) {
      return;
    }
    if (!autoLoadLibrary && !autoLoadSync) {
      return;
    }
    if (autoLoadLibrary && !libraryReady) {
      return;
    }
    if (initialCleanupDoneRef.current) {
      return;
    }
    initialCleanupDoneRef.current = true;
    void fileStore
      .reconcileEvictions()
      .catch(() => {})
      .then(() => runOfflineRetentionCleanup());
  }, [autoLoadLibrary, autoLoadSync, fileStore, libraryReady, runOfflineRetentionCleanup]);

  // Re-run retention cleanup when retentionDays changes.
  const prevRetentionDaysRef = useRef(retentionDays);
  useEffect(() => {
    if (prevRetentionDaysRef.current === retentionDays) {
      return;
    }
    prevRetentionDaysRef.current = retentionDays;
    void runOfflineRetentionCleanup();
  }, [retentionDays, runOfflineRetentionCleanup]);

  // Throttled foreground cleanup on tab visibility return (ADR 0012).
  const lastVisibilityCleanupRef = useRef(0);
  useEffect(() => {
    if (typeof document === "undefined" || !isPersistentFileStore(fileStore)) {
      return;
    }
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const nowMs = Date.now();
      if (nowMs - lastVisibilityCleanupRef.current < 15 * 60 * 1000) {
        return;
      }
      lastVisibilityCleanupRef.current = nowMs;
      void runOfflineRetentionCleanup();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [fileStore, runOfflineRetentionCleanup]);

  useEffect(() => {
    if (!autoLoadSync && !(activeTab === "progress" && activeBook === null)) {
      return;
    }
    void refreshStorageState();
  }, [activeBook, activeTab, autoLoadSync, refreshStorageState]);

  const storageEntries: readonly OfflineStorageEntry[] = useMemo(() => {
    const bookById = new Map(books.map((book) => [book.publicId, book]));
    return binaryMetaList.map((meta) => {
      const book = bookById.get(meta.publicId);
      return {
        publicId: meta.publicId,
        title: book?.title ?? meta.publicId,
        status: meta.status,
        sizeBytes: meta.sizeBytes,
        updatedAt: meta.updatedAt,
        ...(meta.lastOpenedAt !== undefined ? { lastOpenedAt: meta.lastOpenedAt } : {}),
        ...(meta.evictionReason !== undefined ? { evictionReason: meta.evictionReason } : {}),
        pinned: book?.status === "reading",
      };
    });
  }, [binaryMetaList, books]);

  const handleRequestPersist = useCallback(() => {
    if (!isPersistentFileStore(fileStore)) {
      setPersisted("unsupported");
      return;
    }
    void fileStore.requestPersistentStorage().then((result) => {
      setPersisted(result);
    });
  }, [fileStore]);

  const handleClearCachedFile = useCallback(
    (publicId: string) => {
      if (!isPersistentFileStore(fileStore)) {
        fileStore.delete(publicId);
        return;
      }
      void fileStore.clearCachedFile(publicId).then(() => refreshStorageState());
    },
    [fileStore, refreshStorageState],
  );

  const handleReselectFile = useCallback(
    (publicId: string, file: File) => {
      if (!isPersistentFileStore(fileStore)) {
        onAttachFileForBook(publicId, file);
        return;
      }
      void fileStore.saveFile(publicId, file).then(() => refreshStorageState());
    },
    [fileStore, onAttachFileForBook, refreshStorageState],
  );

  return {
    quota,
    persisted,
    binaryMetaById,
    storageEntries,
    refreshStorageState,
    runOfflineRetentionCleanup,
    handleRequestPersist,
    handleClearCachedFile,
    handleReselectFile,
  };
}
