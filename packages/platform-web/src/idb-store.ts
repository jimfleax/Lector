/**
 * @lector/platform-web — Zero-dependency typed IndexedDB adapter.
 *
 * Scoped strictly per account (`lector_v1_<accountId>`) so pending operations
 * from Account A can never be read or uploaded under Account B.
 *
 * Object stores:
 * - `entities`: local entity records keyed by `[entityType, entityPublicId]`
 * - `outbox`: durable sync operations keyed by `operationId`
 * - `sync_meta`: persisted pull cursor, stable `deviceId`, monotonic `lastSequence`
 * - `binary_meta`: offline binary status, SHA-256, byte size (never raw local paths)
 * - `ai_cache`: per-account local AI response cache keyed by `cacheKey`
 */

export const IDB_SCHEMA_VERSION = 2;
export const IDB_STORES = {
  entities: "entities",
  outbox: "outbox",
  syncMeta: "sync_meta",
  binaryMeta: "binary_meta",
  aiCache: "ai_cache",
} as const;

export type OutboxOperationStatus =
  "pending" | "in_flight" | "acknowledged" | "conflict" | "failed_permanent";

export type OutboxOperationType = "create" | "update" | "delete" | "checkpoint";

export type OfflineBinaryStatus =
  "downloaded" | "downloading" | "partial" | "evicted" | "missing" | "failed";

export type EvictionReason = "age" | "quota" | "manual" | "browser";

export interface StoredEntityRecord<TPayload = unknown> {
  readonly entityType: string;
  readonly entityPublicId: string;
  readonly payload: TPayload;
  readonly updatedAt: string;
  readonly revision?: number | undefined;
  readonly deletedAt?: string | null | undefined;
}

export interface OutboxRecord<TPayload = unknown> {
  readonly operationId: string;
  readonly deviceId: string;
  readonly sequence: number;
  readonly entityType: string;
  readonly entityPublicId: string;
  readonly operationType: OutboxOperationType;
  readonly baseRevision?: number | null | undefined;
  readonly payload: TPayload;
  readonly createdAt: string;
  readonly status: OutboxOperationStatus;
  readonly retryCount: number;
  readonly lastAttemptAt?: string | undefined;
  readonly nextRetryAt?: string | undefined;
  readonly errorCode?: string | undefined;
}

export interface EnqueueOperationInput<TPayload = unknown> {
  readonly operationId: string;
  readonly entityType: string;
  readonly entityPublicId: string;
  readonly operationType: OutboxOperationType;
  readonly baseRevision?: number | null | undefined;
  readonly payload: TPayload;
  readonly createdAt: string;
  readonly status?: OutboxOperationStatus | undefined;
  readonly retryCount?: number | undefined;
  readonly lastAttemptAt?: string | undefined;
  readonly nextRetryAt?: string | undefined;
  readonly errorCode?: string | undefined;
}

export interface OutboxPatch {
  readonly status?: OutboxOperationStatus | undefined;
  readonly retryCount?: number | undefined;
  readonly lastAttemptAt?: string | undefined;
  readonly nextRetryAt?: string | undefined;
  readonly errorCode?: string | undefined;
}

export interface BinaryMetaRecord {
  readonly publicId: string;
  readonly status: OfflineBinaryStatus;
  readonly sha256?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly expectedBytes?: number | undefined;
  readonly contentType?: string | undefined;
  readonly fileName?: string | undefined;
  readonly verifiedAt?: string | undefined;
  readonly lastOpenedAt?: string | undefined;
  readonly evictionReason?: EvictionReason | undefined;
  readonly updatedAt: string;
  readonly errorCode?: string | undefined;
}

export interface AiCacheRecord {
  readonly cacheKey: string;
  readonly task: string;
  readonly responseText: string;
  readonly modelId: string;
  readonly providerSlug: string;
  readonly promptVersion: string;
  readonly policyVersion: string;
  readonly sourceLanguage?: string | undefined;
  readonly targetLanguage?: string | undefined;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly cacheScope?: string | undefined;
}

export interface SyncMetaState {
  readonly cursor: string | null;
  readonly deviceId: string;
  readonly lastSequence: number;
  readonly lastSyncAt: string | null;
  readonly schemaVersion: number;
}

export interface AtomicWriteResult<TEntityPayload = unknown, TOpPayload = unknown> {
  readonly entity: StoredEntityRecord<TEntityPayload>;
  readonly operation: OutboxRecord<TOpPayload>;
  readonly sequence: number;
}

export interface OpenIdbStoreOptions {
  readonly accountId: string;
  readonly indexedDB?: IDBFactory | undefined;
  readonly deviceIdFactory?: (() => string) | undefined;
  readonly version?: number | undefined;
}

interface SyncMetaRow {
  readonly key: string;
  readonly value: unknown;
}

const META_KEYS = {
  cursor: "cursor",
  deviceId: "deviceId",
  lastSequence: "lastSequence",
  lastSyncAt: "lastSyncAt",
  schemaVersion: "schemaVersion",
} as const;

function defaultDeviceId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function resolveIdbFactory(explicit?: IDBFactory): IDBFactory {
  const factory = explicit ?? globalThis.indexedDB;
  if (!factory) {
    throw new Error("IndexedDB is not available in this environment");
  }
  return factory;
}

export function getAccountDatabaseName(accountId: string): string {
  if (typeof accountId !== "string" || accountId.trim().length === 0) {
    throw new Error("accountId must be a non-empty string");
  }
  return `lector_v1_${encodeURIComponent(accountId)}`;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function ensureSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(IDB_STORES.entities)) {
    const entities = db.createObjectStore(IDB_STORES.entities, {
      keyPath: ["entityType", "entityPublicId"],
    });
    entities.createIndex("by_entityType", "entityType", { unique: false });
    entities.createIndex("by_updatedAt", "updatedAt", { unique: false });
    entities.createIndex("by_entity_updatedAt", ["entityType", "updatedAt"], { unique: false });
  }

  if (!db.objectStoreNames.contains(IDB_STORES.outbox)) {
    const outbox = db.createObjectStore(IDB_STORES.outbox, {
      keyPath: "operationId",
    });
    outbox.createIndex("by_status", "status", { unique: false });
    outbox.createIndex("by_sequence", "sequence", { unique: true });
    outbox.createIndex("by_status_sequence", ["status", "sequence"], { unique: false });
    outbox.createIndex("by_entityPublicId", "entityPublicId", { unique: false });
  }

  if (!db.objectStoreNames.contains(IDB_STORES.syncMeta)) {
    db.createObjectStore(IDB_STORES.syncMeta, { keyPath: "key" });
  }

  if (!db.objectStoreNames.contains(IDB_STORES.binaryMeta)) {
    const binaryMeta = db.createObjectStore(IDB_STORES.binaryMeta, {
      keyPath: "publicId",
    });
    binaryMeta.createIndex("by_status", "status", { unique: false });
  }

  if (!db.objectStoreNames.contains(IDB_STORES.aiCache)) {
    const aiCache = db.createObjectStore(IDB_STORES.aiCache, {
      keyPath: "cacheKey",
    });
    aiCache.createIndex("by_expiresAt", "expiresAt", { unique: false });
    aiCache.createIndex("by_task", "task", { unique: false });
  }
}

export class IdbStore {
  readonly accountId: string;
  readonly dbName: string;
  private db: IDBDatabase | null;
  private readonly deviceIdFactory: () => string;

  constructor(accountId: string, dbName: string, db: IDBDatabase, deviceIdFactory: () => string) {
    this.accountId = accountId;
    this.dbName = dbName;
    this.db = db;
    this.deviceIdFactory = deviceIdFactory;
  }

  private requireDb(): IDBDatabase {
    if (!this.db) {
      throw new Error(`IndexedDB store for account "${this.accountId}" is closed`);
    }
    return this.db;
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  /**
   * Atomically writes an entity record, inserts an outbox operation, and bumps
   * the monotonic sequence counter inside ONE `readwrite` transaction.
   * Any failure aborts the transaction and rolls back all three writes.
   */
  async writeEntityAndEnqueue<TEntityPayload = unknown, TOpPayload = unknown>(
    entityRecord: StoredEntityRecord<TEntityPayload>,
    op: EnqueueOperationInput<TOpPayload>,
  ): Promise<AtomicWriteResult<TEntityPayload, TOpPayload>> {
    const db = this.requireDb();
    const tx = db.transaction(
      [IDB_STORES.entities, IDB_STORES.outbox, IDB_STORES.syncMeta],
      "readwrite",
    );
    const completion = waitForTransaction(tx);

    const entitiesStore = tx.objectStore(IDB_STORES.entities);
    const outboxStore = tx.objectStore(IDB_STORES.outbox);
    const metaStore = tx.objectStore(IDB_STORES.syncMeta);

    let resultOp: OutboxRecord<TOpPayload> | undefined;
    let nextSequence = 0;

    try {
      const [seqRow, devRow] = await Promise.all([
        requestToPromise(
          metaStore.get(META_KEYS.lastSequence) as IDBRequest<SyncMetaRow | undefined>,
        ),
        requestToPromise(metaStore.get(META_KEYS.deviceId) as IDBRequest<SyncMetaRow | undefined>),
      ]);

      const currentSequence = typeof seqRow?.value === "number" ? seqRow.value : 0;
      nextSequence = currentSequence + 1;
      const deviceId =
        typeof devRow?.value === "string" && devRow.value.length > 0
          ? devRow.value
          : this.deviceIdFactory();

      const operation: OutboxRecord<TOpPayload> = {
        operationId: op.operationId,
        deviceId,
        sequence: nextSequence,
        entityType: op.entityType,
        entityPublicId: op.entityPublicId,
        operationType: op.operationType,
        payload: op.payload,
        createdAt: op.createdAt,
        status: op.status ?? "pending",
        retryCount: op.retryCount ?? 0,
        ...(op.baseRevision !== undefined ? { baseRevision: op.baseRevision } : {}),
        ...(op.lastAttemptAt !== undefined ? { lastAttemptAt: op.lastAttemptAt } : {}),
        ...(op.nextRetryAt !== undefined ? { nextRetryAt: op.nextRetryAt } : {}),
        ...(op.errorCode !== undefined ? { errorCode: op.errorCode } : {}),
      };

      resultOp = operation;

      const entityReq = entitiesStore.put(entityRecord);
      const outboxReq = outboxStore.add(operation);
      const seqPutReq = metaStore.put({ key: META_KEYS.lastSequence, value: nextSequence });
      const devPutReq =
        devRow?.value === deviceId
          ? undefined
          : metaStore.put({ key: META_KEYS.deviceId, value: deviceId });

      // Prevent unhandled rejection before transaction abort propagates
      const requests: Array<Promise<unknown>> = [
        requestToPromise(entityReq),
        requestToPromise(outboxReq),
        requestToPromise(seqPutReq),
      ];
      if (devPutReq) {
        requests.push(requestToPromise(devPutReq));
      }

      await Promise.all(requests);
      await completion;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Transaction may already be aborted/finished.
      }
      await completion.catch(() => {});
      throw err;
    }

    if (!resultOp) {
      throw new Error("Atomic write failed to build outbox record");
    }

    return {
      entity: entityRecord,
      operation: resultOp,
      sequence: nextSequence,
    };
  }

  async getEntity<TPayload = unknown>(
    entityType: string,
    entityPublicId: string,
  ): Promise<StoredEntityRecord<TPayload> | null> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.entities, "readonly");
    const result = await requestToPromise(
      tx.objectStore(IDB_STORES.entities).get([entityType, entityPublicId]) as IDBRequest<
        StoredEntityRecord<TPayload> | undefined
      >,
    );
    return result ?? null;
  }

  async putEntity<TPayload = unknown>(record: StoredEntityRecord<TPayload>): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.entities, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(tx.objectStore(IDB_STORES.entities).put(record));
    await completion;
  }

  async deleteEntity(entityType: string, entityPublicId: string): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.entities, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(
      tx.objectStore(IDB_STORES.entities).delete([entityType, entityPublicId]),
    );
    await completion;
  }

  async listEntities<TPayload = unknown>(
    entityType: string,
  ): Promise<StoredEntityRecord<TPayload>[]> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.entities, "readonly");
    const idx = tx.objectStore(IDB_STORES.entities).index("by_entityType");
    return requestToPromise(idx.getAll(entityType) as IDBRequest<StoredEntityRecord<TPayload>[]>);
  }

  async getOutboxOp<TPayload = unknown>(
    operationId: string,
  ): Promise<OutboxRecord<TPayload> | null> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.outbox, "readonly");
    const result = await requestToPromise(
      tx.objectStore(IDB_STORES.outbox).get(operationId) as IDBRequest<
        OutboxRecord<TPayload> | undefined
      >,
    );
    return result ?? null;
  }

  async updateOutboxOp<TPayload = unknown>(
    operationId: string,
    patch: OutboxPatch,
  ): Promise<OutboxRecord<TPayload>> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.outbox, "readwrite");
    const completion = waitForTransaction(tx);
    const store = tx.objectStore(IDB_STORES.outbox);
    const existing = await requestToPromise(
      store.get(operationId) as IDBRequest<OutboxRecord<TPayload> | undefined>,
    );
    if (!existing) {
      tx.abort();
      await completion.catch(() => {});
      throw new Error(`Outbox operation "${operationId}" not found`);
    }
    const updated: OutboxRecord<TPayload> = {
      ...existing,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.retryCount !== undefined ? { retryCount: patch.retryCount } : {}),
      ...(patch.lastAttemptAt !== undefined ? { lastAttemptAt: patch.lastAttemptAt } : {}),
      ...(patch.nextRetryAt !== undefined ? { nextRetryAt: patch.nextRetryAt } : {}),
      ...(patch.errorCode !== undefined ? { errorCode: patch.errorCode } : {}),
    };
    await requestToPromise(store.put(updated));
    await completion;
    return updated;
  }

  async listOutbox<TPayload = unknown>(
    status?: OutboxOperationStatus,
  ): Promise<OutboxRecord<TPayload>[]> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.outbox, "readonly");
    const store = tx.objectStore(IDB_STORES.outbox);
    const records = status
      ? await requestToPromise(
          store.index("by_status").getAll(status) as IDBRequest<OutboxRecord<TPayload>[]>,
        )
      : await requestToPromise(store.getAll() as IDBRequest<OutboxRecord<TPayload>[]>);
    return records.sort((a, b) => a.sequence - b.sequence);
  }

  async countPendingOutbox(): Promise<number> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.outbox, "readonly");
    return requestToPromise(tx.objectStore(IDB_STORES.outbox).index("by_status").count("pending"));
  }

  async getSyncMeta(): Promise<SyncMetaState> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.syncMeta, "readonly");
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORES.syncMeta).getAll() as IDBRequest<SyncMetaRow[]>,
    );
    const map = new Map(rows.map((row) => [row.key, row.value]));
    return {
      cursor:
        typeof map.get(META_KEYS.cursor) === "string"
          ? (map.get(META_KEYS.cursor) as string)
          : null,
      deviceId:
        typeof map.get(META_KEYS.deviceId) === "string"
          ? (map.get(META_KEYS.deviceId) as string)
          : "",
      lastSequence:
        typeof map.get(META_KEYS.lastSequence) === "number"
          ? (map.get(META_KEYS.lastSequence) as number)
          : 0,
      lastSyncAt:
        typeof map.get(META_KEYS.lastSyncAt) === "string"
          ? (map.get(META_KEYS.lastSyncAt) as string)
          : null,
      schemaVersion:
        typeof map.get(META_KEYS.schemaVersion) === "number"
          ? (map.get(META_KEYS.schemaVersion) as number)
          : IDB_SCHEMA_VERSION,
    };
  }

  async setCursor(cursor: string | null, lastSyncAt?: string): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.syncMeta, "readwrite");
    const completion = waitForTransaction(tx);
    const store = tx.objectStore(IDB_STORES.syncMeta);
    const ops: Array<Promise<unknown>> = [
      requestToPromise(store.put({ key: META_KEYS.cursor, value: cursor })),
    ];
    if (lastSyncAt !== undefined) {
      ops.push(requestToPromise(store.put({ key: META_KEYS.lastSyncAt, value: lastSyncAt })));
    }
    await Promise.all(ops);
    await completion;
  }

  async getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.binaryMeta, "readonly");
    const result = await requestToPromise(
      tx.objectStore(IDB_STORES.binaryMeta).get(publicId) as IDBRequest<
        BinaryMetaRecord | undefined
      >,
    );
    return result ?? null;
  }

  async putBinaryMeta(record: BinaryMetaRecord): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.binaryMeta, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(tx.objectStore(IDB_STORES.binaryMeta).put(record));
    await completion;
  }

  async listBinaryMeta(): Promise<BinaryMetaRecord[]> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.binaryMeta, "readonly");
    return requestToPromise(
      tx.objectStore(IDB_STORES.binaryMeta).getAll() as IDBRequest<BinaryMetaRecord[]>,
    );
  }

  async deleteBinaryMeta(publicId: string): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.binaryMeta, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(tx.objectStore(IDB_STORES.binaryMeta).delete(publicId));
    await completion;
  }

  async getAiCache(cacheKey: string, nowIso?: string): Promise<AiCacheRecord | null> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.aiCache, "readonly");
    const record = await requestToPromise(
      tx.objectStore(IDB_STORES.aiCache).get(cacheKey) as IDBRequest<AiCacheRecord | undefined>,
    );
    if (!record) {
      return null;
    }
    const effectiveNow = nowIso ?? new Date().toISOString();
    if (record.expiresAt <= effectiveNow) {
      return null;
    }
    return record;
  }

  async putAiCache(record: AiCacheRecord): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.aiCache, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(tx.objectStore(IDB_STORES.aiCache).put(record));
    await completion;
  }

  async deleteAiCache(cacheKey: string): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.aiCache, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(tx.objectStore(IDB_STORES.aiCache).delete(cacheKey));
    await completion;
  }

  async pruneExpiredAiCache(nowIso: string): Promise<number> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.aiCache, "readwrite");
    const completion = waitForTransaction(tx);
    const index = tx.objectStore(IDB_STORES.aiCache).index("by_expiresAt");
    const range =
      typeof globalThis.IDBKeyRange !== "undefined"
        ? globalThis.IDBKeyRange.upperBound(nowIso, false)
        : undefined;

    let deleted = 0;
    await new Promise<void>((resolve, reject) => {
      const req = range ? index.openCursor(range) : index.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        if (typeof cursor.key === "string" && cursor.key <= nowIso) {
          cursor.delete();
          deleted += 1;
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error("Failed to prune expired ai_cache rows"));
    });

    await completion;
    return deleted;
  }

  async clearAiCache(): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(IDB_STORES.aiCache, "readwrite");
    const completion = waitForTransaction(tx);
    await requestToPromise(tx.objectStore(IDB_STORES.aiCache).clear());
    await completion;
  }
}

export async function openIdbStore(options: OpenIdbStoreOptions): Promise<IdbStore> {
  const dbName = getAccountDatabaseName(options.accountId);
  const factory = resolveIdbFactory(options.indexedDB);
  const deviceIdFactory = options.deviceIdFactory ?? defaultDeviceId;
  const version = options.version ?? IDB_SCHEMA_VERSION;

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(dbName, version);
    req.onupgradeneeded = () => {
      ensureSchema(req.result);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(`Failed to open IndexedDB "${dbName}"`));
    req.onblocked = () => reject(new Error(`Opening IndexedDB "${dbName}" was blocked`));
  });

  // Ensure stable deviceId & schemaVersion are initialized once.
  const tx = db.transaction(IDB_STORES.syncMeta, "readwrite");
  const completion = waitForTransaction(tx);
  const metaStore = tx.objectStore(IDB_STORES.syncMeta);
  const existingDeviceId = await requestToPromise(
    metaStore.get(META_KEYS.deviceId) as IDBRequest<SyncMetaRow | undefined>,
  );
  const initOps: Array<Promise<unknown>> = [
    requestToPromise(metaStore.put({ key: META_KEYS.schemaVersion, value: version })),
  ];
  if (typeof existingDeviceId?.value !== "string" || existingDeviceId.value.length === 0) {
    initOps.push(
      requestToPromise(metaStore.put({ key: META_KEYS.deviceId, value: deviceIdFactory() })),
    );
  }
  await Promise.all(initOps);
  await completion;

  return new IdbStore(options.accountId, dbName, db, deviceIdFactory);
}

export async function deleteAccountDatabase(
  accountId: string,
  indexedDBFactory?: IDBFactory,
): Promise<void> {
  const dbName = getAccountDatabaseName(accountId);
  const factory = resolveIdbFactory(indexedDBFactory);
  await new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error(`Failed to delete IndexedDB "${dbName}"`));
    req.onblocked = () => reject(new Error(`Deleting IndexedDB "${dbName}" was blocked`));
  });
}
