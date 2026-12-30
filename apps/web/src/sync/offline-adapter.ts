import type { IdbStore, OutboxOperationType, StoredEntityRecord } from "@lector/platform-web";
import { ApiError } from "../lib/http.js";

export type OfflineMutationStore = Pick<
  IdbStore,
  "getEntity" | "putEntity" | "deleteEntity" | "listEntities" | "writeEntityAndEnqueue"
>;

export interface OfflineAdapterOptions {
  readonly getStore: () => Promise<OfflineMutationStore | null>;
  readonly onEnqueued?: (() => void) | undefined;
  readonly now?: (() => Date) | undefined;
  readonly generateId?: (() => string) | undefined;
  readonly isOffline?: (() => boolean) | undefined;
}

export interface CacheEntityEntry<TPayload = unknown> {
  readonly publicId: string;
  readonly payload: TPayload;
  readonly updatedAt: string;
  readonly revision?: number | undefined;
  readonly deletedAt?: string | null | undefined;
}

export interface ReadWithFallbackSpec<TResult> {
  readonly remoteCall: () => Promise<TResult>;
  readonly onOnlineResult?: ((result: TResult) => Promise<void> | void) | undefined;
  readonly readLocal: (store: OfflineMutationStore) => Promise<TResult>;
}

export interface LocalWritePlan<TResult> {
  readonly payload: TResult;
  readonly updatedAt: string;
  readonly revision?: number | undefined;
  readonly deletedAt?: string | null | undefined;
  readonly baseRevision?: number | undefined;
  readonly opPayload: Record<string, unknown>;
}

export interface WriteWithQueueSpec<TResult> {
  readonly entityType: string;
  readonly entityPublicId: string;
  readonly operationType: OutboxOperationType;
  readonly remoteCall: () => Promise<TResult>;
  readonly onOnlineResult?: ((result: TResult) => Promise<void> | void) | undefined;
  readonly buildLocal: (ctx: {
    readonly nowIso: string;
    readonly existing: StoredEntityRecord<TResult> | null;
    readonly store: OfflineMutationStore;
  }) => Promise<LocalWritePlan<TResult>> | LocalWritePlan<TResult>;
}

export interface LocalDeletePlan<TResult> {
  readonly payload: unknown;
  readonly updatedAt: string;
  readonly revision?: number | undefined;
  readonly deletedAt: string | null;
  readonly baseRevision?: number | undefined;
  readonly opPayload?: Record<string, unknown> | undefined;
  readonly result: TResult;
}

export interface DeleteWithQueueSpec<TResult, TExisting = unknown> {
  readonly entityType: string;
  readonly entityPublicId: string;
  readonly remoteCall: () => Promise<TResult>;
  readonly buildLocal: (ctx: {
    readonly nowIso: string;
    readonly existing: StoredEntityRecord<TExisting> | null;
    readonly store: OfflineMutationStore;
  }) => Promise<LocalDeletePlan<TResult>> | LocalDeletePlan<TResult>;
}

export interface OfflineAdapter {
  readonly now: () => Date;
  readonly generateId: () => string;
  readonly isOffline: () => boolean;
  getCached<TPayload = unknown>(
    entityType: string,
    entityPublicId: string,
  ): Promise<StoredEntityRecord<TPayload> | null>;
  listCached<TPayload = unknown>(entityType: string): Promise<StoredEntityRecord<TPayload>[]>;
  cacheEntities<TPayload = unknown>(
    entityType: string,
    entries: readonly CacheEntityEntry<TPayload>[],
  ): Promise<void>;
  deleteCached(entityType: string, entityPublicId: string): Promise<void>;
  readWithFallback<TResult>(spec: ReadWithFallbackSpec<TResult>): Promise<TResult>;
  writeWithQueue<TResult>(spec: WriteWithQueueSpec<TResult>): Promise<TResult>;
  deleteWithQueue<TResult, TExisting = unknown>(
    spec: DeleteWithQueueSpec<TResult, TExisting>,
  ): Promise<TResult>;
}

export function defaultGenerateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function defaultIsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Returns true only for offline state or fetch network errors (`TypeError`).
 * HTTP 4xx/5xx `ApiError` responses always propagate so validation, CSRF, auth,
 * conflict, and server configuration errors are never silently queued.
 */
export function isOfflineOrNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return false;
  }
  if (error instanceof TypeError) {
    return true;
  }
  return defaultIsOffline();
}

export function stripNullish(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined && value !== null) {
      out[key] = value;
    }
  }
  return out;
}

export function applyNullableField<T extends Record<string, unknown>, K extends string>(
  target: T,
  key: K,
  value: unknown,
): void {
  if (value === undefined) {
    return;
  }
  if (value === null) {
    delete target[key];
    return;
  }
  (target as Record<string, unknown>)[key] = value;
}

export function createOfflineAdapter(options: OfflineAdapterOptions): OfflineAdapter {
  const now = options.now ?? (() => new Date());
  const generateId = options.generateId ?? defaultGenerateId;
  const isOffline = options.isOffline ?? defaultIsOffline;

  const getCached = async <TPayload = unknown>(
    entityType: string,
    entityPublicId: string,
  ): Promise<StoredEntityRecord<TPayload> | null> => {
    const store = await options.getStore();
    if (!store) {
      return null;
    }
    return store.getEntity<TPayload>(entityType, entityPublicId);
  };

  const listCached = async <TPayload = unknown>(
    entityType: string,
  ): Promise<StoredEntityRecord<TPayload>[]> => {
    const store = await options.getStore();
    if (!store) {
      return [];
    }
    return store.listEntities<TPayload>(entityType);
  };

  const cacheEntities = async <TPayload = unknown>(
    entityType: string,
    entries: readonly CacheEntityEntry<TPayload>[],
  ): Promise<void> => {
    const store = await options.getStore();
    if (!store) {
      return;
    }
    for (const entry of entries) {
      try {
        await store.putEntity({
          entityType,
          entityPublicId: entry.publicId,
          payload: entry.payload,
          updatedAt: entry.updatedAt,
          ...(entry.revision !== undefined ? { revision: entry.revision } : {}),
          ...(entry.deletedAt !== undefined ? { deletedAt: entry.deletedAt } : {}),
        });
      } catch {
        // Cache writes are best-effort.
      }
    }
  };

  const deleteCached = async (entityType: string, entityPublicId: string): Promise<void> => {
    const store = await options.getStore();
    if (!store) {
      return;
    }
    try {
      await store.deleteEntity(entityType, entityPublicId);
    } catch {
      // Cache deletes are best-effort.
    }
  };

  const readWithFallback = async <TResult>(
    spec: ReadWithFallbackSpec<TResult>,
  ): Promise<TResult> => {
    if (isOffline()) {
      const store = await options.getStore();
      if (store) {
        return spec.readLocal(store);
      }
    }
    try {
      const result = await spec.remoteCall();
      if (spec.onOnlineResult) {
        void Promise.resolve(spec.onOnlineResult(result)).catch(() => {});
      }
      return result;
    } catch (error) {
      if (!isOfflineOrNetworkError(error)) {
        throw error;
      }
      const store = await options.getStore();
      if (!store) {
        throw error;
      }
      return spec.readLocal(store);
    }
  };

  const writeWithQueue = async <TResult>(spec: WriteWithQueueSpec<TResult>): Promise<TResult> => {
    const executeLocal = async (): Promise<TResult> => {
      const store = await options.getStore();
      if (!store) {
        throw new TypeError("Offline storage isn't available on this device right now.");
      }
      const nowIso = now().toISOString();
      const existing = await store.getEntity<TResult>(spec.entityType, spec.entityPublicId);
      const plan = await spec.buildLocal({ nowIso, existing, store });
      await store.writeEntityAndEnqueue(
        {
          entityType: spec.entityType,
          entityPublicId: spec.entityPublicId,
          payload: plan.payload,
          updatedAt: plan.updatedAt,
          ...(plan.revision !== undefined ? { revision: plan.revision } : {}),
          ...(plan.deletedAt !== undefined ? { deletedAt: plan.deletedAt } : {}),
        },
        {
          operationId: generateId(),
          entityType: spec.entityType,
          entityPublicId: spec.entityPublicId,
          operationType: spec.operationType,
          ...(plan.baseRevision !== undefined ? { baseRevision: plan.baseRevision } : {}),
          payload: stripNullish(plan.opPayload),
          createdAt: nowIso,
        },
      );
      options.onEnqueued?.();
      return plan.payload;
    };

    if (isOffline()) {
      return executeLocal();
    }
    try {
      const result = await spec.remoteCall();
      if (spec.onOnlineResult) {
        void Promise.resolve(spec.onOnlineResult(result)).catch(() => {});
      }
      return result;
    } catch (error) {
      if (!isOfflineOrNetworkError(error)) {
        throw error;
      }
      return executeLocal();
    }
  };

  const deleteWithQueue = async <TResult, TExisting = unknown>(
    spec: DeleteWithQueueSpec<TResult, TExisting>,
  ): Promise<TResult> => {
    const executeLocal = async (): Promise<TResult> => {
      const store = await options.getStore();
      if (!store) {
        throw new TypeError("Offline storage isn't available on this device right now.");
      }
      const nowIso = now().toISOString();
      const existing = await store.getEntity<TExisting>(spec.entityType, spec.entityPublicId);
      const plan = await spec.buildLocal({ nowIso, existing, store });
      await store.writeEntityAndEnqueue(
        {
          entityType: spec.entityType,
          entityPublicId: spec.entityPublicId,
          payload: plan.payload,
          updatedAt: plan.updatedAt,
          ...(plan.revision !== undefined ? { revision: plan.revision } : {}),
          deletedAt: plan.deletedAt,
        },
        {
          operationId: generateId(),
          entityType: spec.entityType,
          entityPublicId: spec.entityPublicId,
          operationType: "delete",
          ...(plan.baseRevision !== undefined ? { baseRevision: plan.baseRevision } : {}),
          payload: stripNullish(plan.opPayload ?? {}),
          createdAt: nowIso,
        },
      );
      options.onEnqueued?.();
      return plan.result;
    };

    if (isOffline()) {
      return executeLocal();
    }
    try {
      const result = await spec.remoteCall();
      void deleteCached(spec.entityType, spec.entityPublicId);
      return result;
    } catch (error) {
      if (!isOfflineOrNetworkError(error)) {
        throw error;
      }
      return executeLocal();
    }
  };

  return {
    now,
    generateId,
    isOffline,
    getCached,
    listCached,
    cacheEntities,
    deleteCached,
    readWithFallback,
    writeWithQueue,
    deleteWithQueue,
  };
}
