/**
 * Per-account IndexedDB cover thumbnail cache (`lector_covers_v1_<accountId>`).
 * Keeps cover blobs isolated from the sync metadata DB schema version so no
 * schema migration is required, and gracefully falls back to memory when IDB is unavailable.
 */

const COVER_DB_PREFIX = "lector_covers_v1_";
const COVER_DB_VERSION = 1;
const COVER_STORE_NAME = "covers";

export interface CoverCacheRecord {
  readonly publicId: string;
  readonly status: "ok" | "none";
  readonly source?: "local" | "remote" | undefined;
  readonly blob?: Blob | undefined;
  readonly mimeType?: string | undefined;
  readonly fingerprint?: string | undefined;
  readonly updatedAt: string;
}

export interface CoverStore {
  get(publicId: string): Promise<CoverCacheRecord | null>;
  put(record: CoverCacheRecord): Promise<void>;
  delete(publicId: string): Promise<void>;
  clear(): Promise<void>;
  close(): void;
  deleteDatabase(): Promise<void>;
}

function dbNameForAccount(accountId: string): string {
  const safe = accountId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return `${COVER_DB_PREFIX}${safe}`;
}

export async function deleteAccountCoverCache(accountId: string): Promise<void> {
  if (typeof globalThis.indexedDB === "undefined") {
    return;
  }
  const dbName = dbNameForAccount(accountId);
  await new Promise<void>((resolve) => {
    const req = globalThis.indexedDB.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

export function createMemoryCoverStore(): CoverStore {
  const map = new Map<string, CoverCacheRecord>();
  return {
    async get(publicId) {
      return map.get(publicId) ?? null;
    },
    async put(record) {
      map.set(record.publicId, record);
    },
    async delete(publicId) {
      map.delete(publicId);
    },
    async clear() {
      map.clear();
    },
    close() {},
    async deleteDatabase() {
      map.clear();
    },
  };
}

export function createCoverStore(accountId: string | null): CoverStore {
  if (!accountId || typeof globalThis.indexedDB === "undefined") {
    return createMemoryCoverStore();
  }

  const dbName = dbNameForAccount(accountId);
  let dbPromise: Promise<IDBDatabase> | null = null;
  let closed = false;

  const openDb = (): Promise<IDBDatabase> => {
    if (closed) {
      return Promise.reject(new Error("Cover store is closed."));
    }
    if (dbPromise !== null) {
      return dbPromise;
    }
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = globalThis.indexedDB.open(dbName, COVER_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(COVER_STORE_NAME)) {
          db.createObjectStore(COVER_STORE_NAME, { keyPath: "publicId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error("Failed to open cover cache database."));
      };
    });
    return dbPromise;
  };

  return {
    async get(publicId) {
      try {
        const db = await openDb();
        return await new Promise<CoverCacheRecord | null>((resolve, reject) => {
          const tx = db.transaction(COVER_STORE_NAME, "readonly");
          const req = tx.objectStore(COVER_STORE_NAME).get(publicId);
          req.onsuccess = () => resolve((req.result as CoverCacheRecord | undefined) ?? null);
          req.onerror = () => reject(req.error ?? new Error("Failed to read cover cache."));
        });
      } catch {
        return null;
      }
    },

    async put(record) {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(COVER_STORE_NAME, "readwrite");
          tx.objectStore(COVER_STORE_NAME).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("Failed to write cover cache."));
        });
      } catch {
        // Non-fatal: cover cache writes must never block reading or imports.
      }
    },

    async delete(publicId) {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(COVER_STORE_NAME, "readwrite");
          tx.objectStore(COVER_STORE_NAME).delete(publicId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("Failed to delete cover cache entry."));
        });
      } catch {
        // Non-fatal
      }
    },

    async clear() {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(COVER_STORE_NAME, "readwrite");
          tx.objectStore(COVER_STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("Failed to clear cover cache."));
        });
      } catch {
        // Non-fatal
      }
    },

    close() {
      if (closed) return;
      closed = true;
      if (dbPromise !== null) {
        void dbPromise.then((db) => db.close()).catch(() => {});
        dbPromise = null;
      }
    },

    async deleteDatabase() {
      this.close();
      await new Promise<void>((resolve) => {
        const req = globalThis.indexedDB.deleteDatabase(dbName);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    },
  };
}
