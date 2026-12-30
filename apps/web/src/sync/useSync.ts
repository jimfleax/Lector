import type {
  SyncConflict,
  SyncConflictResolution,
  SyncPayload,
  SyncPushOperation,
} from "@lector/contracts";
import {
  type ConnectivityMonitor,
  type IdbStore,
  createConnectivityMonitor,
  openIdbStore,
} from "@lector/platform-web";
import {
  SyncCoordinator,
  type SyncCursorStore,
  type SyncOperation,
  type SyncOutboxStore,
  type SyncPausedReason,
  type SyncPullChange,
  type SyncPullResult,
  type SyncPushItemOutcome,
  type SyncPushResult,
  type SyncTransportPort,
} from "@lector/sync-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { type SyncApiClient, SyncApiError } from "./api.js";

export type SyncUiStatus = "idle" | "syncing" | "offline" | "auth_expired" | "conflicts" | "error";

export interface DeriveSyncStatusInput {
  readonly syncing: boolean;
  readonly online: boolean;
  readonly pausedReason: SyncPausedReason;
  readonly conflictCount: number;
  readonly errorMessage: string | null;
}

export function deriveSyncStatus(input: DeriveSyncStatusInput): SyncUiStatus {
  if (input.syncing) return "syncing";
  if (input.pausedReason === "auth_expired") return "auth_expired";
  if (!input.online) return "offline";
  if (input.conflictCount > 0) return "conflicts";
  if (input.errorMessage !== null) return "error";
  return "idle";
}

export function deriveSyncStatusLabel(status: SyncUiStatus): string {
  switch (status) {
    case "idle":
      return "Up to date";
    case "syncing":
      return "Syncing";
    case "offline":
      return "Offline";
    case "auth_expired":
      return "Sign in to sync";
    case "conflicts":
      return "Choose which version to keep";
    case "error":
      return "Couldn't sync";
  }
}

export function extractConflictText(payload: SyncPayload): string {
  const candidates = ["note", "definition", "text", "selectedText", "content", "term"] as const;
  for (const key of candidates) {
    const value = payload[key];
    if (typeof value === "string") {
      return value;
    }
  }
  return JSON.stringify(payload, null, 2);
}

export async function runLogoutGate(
  pendingCount: number,
  confirmLogout: (pendingCount: number) => Promise<boolean> | boolean,
): Promise<boolean> {
  if (pendingCount <= 0) {
    return true;
  }
  return Boolean(await confirmLogout(pendingCount));
}

function toRecordPayload(value: unknown): SyncPayload {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as SyncPayload;
  }
  return {};
}

function toPushOperation(op: SyncOperation): SyncPushOperation {
  return {
    operationId: op.operationId,
    deviceId: op.deviceId,
    sequence: op.sequence,
    entityType: op.entityType,
    entityPublicId: op.entityPublicId,
    operationType: op.operationType,
    ...(op.baseRevision !== undefined ? { baseRevision: op.baseRevision } : {}),
    payload: toRecordPayload(op.payload),
    createdAt: op.createdAt,
  };
}

export function createIdbOutboxAdapter(store: IdbStore): SyncOutboxStore {
  return {
    async listPending(limit: number): Promise<readonly SyncOperation[]> {
      const records = await store.listOutbox("pending");
      return records.slice(0, limit).map((record) => ({
        operationId: record.operationId,
        deviceId: record.deviceId,
        sequence: record.sequence,
        entityType: record.entityType as SyncOperation["entityType"],
        entityPublicId: record.entityPublicId,
        operationType: record.operationType,
        ...(record.baseRevision !== undefined ? { baseRevision: record.baseRevision } : {}),
        payload: record.payload,
        createdAt: record.createdAt,
        status: record.status,
        retryCount: record.retryCount,
        ...(record.lastAttemptAt !== undefined ? { lastAttemptAt: record.lastAttemptAt } : {}),
        ...(record.nextRetryAt !== undefined ? { nextRetryAt: record.nextRetryAt } : {}),
        ...(record.errorCode !== undefined ? { errorCode: record.errorCode } : {}),
      }));
    },
    async updateOperations(ops: readonly SyncOperation[]): Promise<void> {
      for (const op of ops) {
        await store.updateOutboxOp(op.operationId, {
          status: op.status,
          retryCount: op.retryCount,
          ...(op.lastAttemptAt !== undefined ? { lastAttemptAt: op.lastAttemptAt } : {}),
          ...(op.nextRetryAt !== undefined ? { nextRetryAt: op.nextRetryAt } : {}),
          ...(op.errorCode !== undefined ? { errorCode: op.errorCode } : {}),
        });
      }
    },
    async countPending(): Promise<number> {
      return store.countPendingOutbox();
    },
  };
}

export interface ChangedEntityGroups {
  readonly annotations: boolean;
  readonly vocabulary: boolean;
  readonly library: boolean;
  readonly activity: boolean;
}

export function summarizeChangedEntityGroups(entityTypes: readonly string[]): ChangedEntityGroups {
  let annotations = false;
  let vocabulary = false;
  let library = false;
  let activity = false;

  for (const entityType of entityTypes) {
    if (entityType === "annotation") {
      annotations = true;
    } else if (entityType === "vocabulary_entry") {
      vocabulary = true;
    } else if (
      entityType === "book" ||
      entityType === "book_preferences" ||
      entityType === "collection" ||
      entityType === "collection_membership"
    ) {
      library = true;
    } else if (entityType === "reading_goal" || entityType === "reading_session") {
      activity = true;
    }
  }

  return { annotations, vocabulary, library, activity };
}

export function createIdbCursorAdapter(
  store: IdbStore,
  onChangesApplied?: (entityTypes: readonly string[]) => void,
): SyncCursorStore {
  return {
    async getCursor(): Promise<string | null> {
      const meta = await store.getSyncMeta();
      return meta.cursor;
    },
    async applyChangesAndSaveCursor(
      changes: readonly SyncPullChange[],
      nextCursor: string | null,
    ): Promise<void> {
      const nowIso = new Date().toISOString();
      for (const change of changes) {
        if (change.operationType === "delete") {
          await store.deleteEntity(change.entityType, change.entityPublicId);
        } else {
          await store.putEntity({
            entityType: change.entityType,
            entityPublicId: change.entityPublicId,
            payload: change.payload,
            updatedAt: change.updatedAt,
            ...(change.revision !== undefined ? { revision: change.revision } : {}),
          });
        }
      }
      await store.setCursor(nextCursor, nowIso);
      if (changes.length > 0 && onChangesApplied !== undefined) {
        onChangesApplied(changes.map((change) => change.entityType));
      }
    },
  };
}

export function createSyncTransportAdapter(api: SyncApiClient): SyncTransportPort {
  return {
    async push(operations: readonly SyncOperation[]): Promise<SyncPushResult> {
      try {
        const res = await api.pushSyncOperations({
          operations: operations.map(toPushOperation),
        });
        const outcomes: SyncPushItemOutcome[] = res.results.map((item) => {
          if (item.status === "applied" || item.status === "duplicate") {
            return {
              operationId: item.operationId,
              status: item.status,
              ...(item.serverRevision !== null && item.serverRevision !== undefined
                ? { resultRevision: item.serverRevision }
                : {}),
            };
          }
          if (item.status === "conflict") {
            return {
              operationId: item.operationId,
              status: "conflict",
              conflictId: item.conflictId ?? item.operationId,
            };
          }
          return {
            operationId: item.operationId,
            status: "rejected",
            ...(item.reason !== null && item.reason !== undefined
              ? { errorCode: item.reason }
              : {}),
          };
        });
        return { ok: true, outcomes };
      } catch (err) {
        if (err instanceof SyncApiError) {
          if (err.status === 401) {
            return { ok: false, reason: "auth_expired", status: 401, errorCode: err.code };
          }
          return { ok: false, reason: "server_error", status: err.status, errorCode: err.code };
        }
        return { ok: false, reason: "network" };
      }
    },

    async pull(cursor: string | null, limit: number): Promise<SyncPullResult> {
      try {
        const res = await api.pullSyncChanges({
          ...(cursor !== null ? { cursor } : {}),
          limit,
        });
        return {
          ok: true,
          changes: res.items.map((item) => ({
            entityType: item.entityType,
            entityPublicId: item.entityPublicId,
            operationType: item.operationType,
            revision: item.revision,
            payload: item.data ?? {},
            updatedAt: item.updatedAt,
          })),
          nextCursor: res.nextCursor,
          hasMore: res.hasMore,
          serverTime: res.serverTime,
        };
      } catch (err) {
        if (err instanceof SyncApiError) {
          if (err.status === 401) {
            return { ok: false, reason: "auth_expired", status: 401, errorCode: err.code };
          }
          return { ok: false, reason: "server_error", status: err.status, errorCode: err.code };
        }
        return { ok: false, reason: "network" };
      }
    },
  };
}

export interface UseSyncOptions {
  readonly api: SyncApiClient;
  readonly accountId?: string | null;
  readonly autoLoadSync?: boolean;
  readonly connectivityMonitor?: ConnectivityMonitor;
}

export interface UseSyncResult {
  readonly status: SyncUiStatus;
  readonly pendingCount: number;
  readonly conflicts: readonly SyncConflict[];
  readonly lastSyncAt: string | null;
  readonly pausedReason: SyncPausedReason;
  readonly errorMessage: string | null;
  readonly busy: boolean;
  readonly remoteSyncVersion?: number;
  readonly lastRemoteChanges?: ChangedEntityGroups | null;
  syncNow(): Promise<void>;
  refreshPendingCount?(): Promise<void>;
  refreshConflicts(): Promise<void>;
  resolveConflict(
    conflictId: string,
    choice: SyncConflictResolution,
    expectedServerRevision: number,
    mergedPayload?: SyncPayload,
  ): Promise<boolean>;
  resume(): void;
}

export function useSync(options: UseSyncOptions): UseSyncResult {
  const { api, accountId = null, autoLoadSync = false, connectivityMonitor } = options;

  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflicts, setConflicts] = useState<readonly SyncConflict[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [pausedReason, setPausedReason] = useState<SyncPausedReason>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remoteSyncVersion, setRemoteSyncVersion] = useState(0);
  const [lastRemoteChanges, setLastRemoteChanges] = useState<ChangedEntityGroups | null>(null);

  const storeRef = useRef<IdbStore | null>(null);
  const coordinatorRef = useRef<SyncCoordinator | null>(null);

  const ensureCoordinator = useCallback(async (): Promise<{
    store: IdbStore;
    coordinator: SyncCoordinator;
  } | null> => {
    if (!accountId || typeof globalThis.indexedDB === "undefined") {
      return null;
    }
    if (storeRef.current && storeRef.current.accountId === accountId && coordinatorRef.current) {
      return { store: storeRef.current, coordinator: coordinatorRef.current };
    }
    if (storeRef.current) {
      storeRef.current.close();
      storeRef.current = null;
      coordinatorRef.current = null;
    }
    const store = await openIdbStore({ accountId });
    const coordinator = new SyncCoordinator({
      outbox: createIdbOutboxAdapter(store),
      cursorStore: createIdbCursorAdapter(store, (entityTypes) => {
        const groups = summarizeChangedEntityGroups(entityTypes);
        setLastRemoteChanges(groups);
        setRemoteSyncVersion((v) => v + 1);
      }),
      transport: createSyncTransportAdapter(api),
    });
    storeRef.current = store;
    coordinatorRef.current = coordinator;
    return { store, coordinator };
  }, [accountId, api]);

  const refreshPendingCount = useCallback(async () => {
    const initialized = await ensureCoordinator();
    if (!initialized) return;
    const count = await initialized.store.countPendingOutbox();
    setPendingCount(count);
  }, [ensureCoordinator]);

  const refreshConflicts = useCallback(async () => {
    try {
      const page = await api.listSyncConflicts({ status: "open" });
      setConflicts(page.items);
    } catch (err) {
      if (err instanceof SyncApiError && err.status === 401) {
        coordinatorRef.current?.pause("auth_expired");
        setPausedReason("auth_expired");
        return;
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Couldn't check for items with two versions. Please try again.",
      );
    }
  }, [api]);

  const syncNow = useCallback(async () => {
    setErrorMessage(null);
    const initialized = await ensureCoordinator();
    if (!initialized) {
      return;
    }
    const { store, coordinator } = initialized;
    setSyncing(true);
    try {
      const result = await coordinator.syncOnce();
      const state = coordinator.getState();
      setPausedReason(state.pausedReason);
      setLastSyncAt(state.lastSyncAt);
      setPendingCount(await store.countPendingOutbox());

      if (result.status === "paused") {
        setErrorMessage("You were signed out. Sign in again to continue syncing.");
      } else if (result.status === "retry_scheduled") {
        setErrorMessage(
          "Couldn't sync right now. We'll try again automatically when you're back online.",
        );
      } else if (result.status === "ok") {
        await refreshConflicts();
      }
    } finally {
      setSyncing(false);
    }
  }, [ensureCoordinator, refreshConflicts]);

  const resolveConflict = useCallback(
    async (
      conflictId: string,
      choice: SyncConflictResolution,
      expectedServerRevision: number,
      mergedPayload?: SyncPayload,
    ): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        await api.resolveSyncConflict(conflictId, {
          choice,
          expectedServerRevision,
          ...(mergedPayload !== undefined ? { mergedPayload } : {}),
        });
        setConflicts((prev) => prev.filter((item) => item.conflictId !== conflictId));
        await refreshPendingCount();
        return true;
      } catch (err) {
        if (err instanceof SyncApiError && err.status === 401) {
          coordinatorRef.current?.pause("auth_expired");
          setPausedReason("auth_expired");
        } else {
          setErrorMessage(
            err instanceof Error ? err.message : "Couldn't save your choice. Please try again.",
          );
        }
        return false;
      } finally {
        setBusy(false);
      }
    },
    [api, refreshPendingCount],
  );

  const resume = useCallback(() => {
    coordinatorRef.current?.resume();
    setPausedReason(null);
    setErrorMessage(null);
  }, []);

  useEffect(() => {
    if (!autoLoadSync || !accountId) {
      return;
    }

    let cancelled = false;
    const monitor = connectivityMonitor ?? createConnectivityMonitor();
    const unsubscribe = monitor.subscribe((change) => {
      if (cancelled) return;
      if (change.event === "offline") {
        setOnline(false);
        return;
      }
      setOnline(true);
      if (change.event === "online" || change.event === "focus" || change.event === "visible") {
        void syncNow();
      }
    });

    monitor.start();
    const initialHint = monitor.getHint();
    if (initialHint.navigatorOnline === false) {
      setOnline(false);
      void refreshPendingCount();
    } else {
      void syncNow();
    }

    return () => {
      cancelled = true;
      unsubscribe();
      monitor.stop();
    };
  }, [accountId, autoLoadSync, connectivityMonitor, refreshPendingCount, syncNow]);

  useEffect(() => {
    return () => {
      storeRef.current?.close();
      storeRef.current = null;
      coordinatorRef.current = null;
    };
  }, []);

  const status = deriveSyncStatus({
    syncing,
    online,
    pausedReason,
    conflictCount: conflicts.length,
    errorMessage,
  });

  return {
    status,
    pendingCount,
    conflicts,
    lastSyncAt,
    pausedReason,
    errorMessage,
    busy,
    remoteSyncVersion,
    lastRemoteChanges,
    syncNow,
    refreshPendingCount,
    refreshConflicts,
    resolveConflict,
    resume,
  };
}
