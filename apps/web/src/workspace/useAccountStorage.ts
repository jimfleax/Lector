import {
  type BinaryMetaStorePort,
  type IdbStore,
  type LocalAiCache,
  createLocalAiCache,
  deleteAccountDatabase,
  openIdbStore,
} from "@lector/platform-web";
import { useCallback, useEffect, useMemo } from "react";
import { clearAccountSwrCache } from "../lib/swr-cache.js";
import {
  type PersistentFileStore,
  createPersistentFileStore,
} from "../library/persistent-file-store.js";

export interface AccountStorageState {
  readonly fileStore: PersistentFileStore;
  readonly localAiCache: LocalAiCache | undefined;
  readonly getIdbStore: (() => Promise<IdbStore>) | undefined;
  readonly close: () => void;
  readonly clearLocalData: () => void;
}

/**
 * Manages the per-account IndexedDB metadata store, OPFS-backed file store, and
 * lazy local AI response cache, ensuring handles close cleanly on switch or unmount.
 */
export function useAccountStorage(
  accountId: string | null,
  onClearExtra?: () => void,
): AccountStorageState {
  const accountFileStore = useMemo(() => {
    if (!accountId || typeof globalThis.indexedDB === "undefined") {
      return {
        store: createPersistentFileStore(),
        localAiCache: undefined as LocalAiCache | undefined,
        getIdbStore: undefined as (() => Promise<IdbStore>) | undefined,
        close: () => {},
      };
    }

    let storePromise: Promise<IdbStore> | null = null;
    let aiCachePromise: Promise<LocalAiCache> | null = null;
    let closed = false;

    const getStore = (): Promise<IdbStore> => {
      if (storePromise === null) {
        const created = openIdbStore({ accountId }).catch((err) => {
          if (storePromise === created) {
            storePromise = null;
          }
          throw err;
        });
        storePromise = created;
        return created;
      }
      return storePromise;
    };

    const getAiCache = (): Promise<LocalAiCache> => {
      if (aiCachePromise === null) {
        const created = getStore()
          .then((store) => createLocalAiCache(store))
          .catch((err) => {
            if (aiCachePromise === created) {
              aiCachePromise = null;
            }
            throw err;
          });
        aiCachePromise = created;
      }
      return aiCachePromise;
    };

    const localAiCache: LocalAiCache = {
      async get(input, now) {
        return (await getAiCache()).get(input, now);
      },
      async set(input, value, ttlMs, now) {
        return (await getAiCache()).set(input, value, ttlMs, now);
      },
      async clear() {
        await (await getAiCache()).clear();
      },
      async pruneExpired(now) {
        return (await getAiCache()).pruneExpired(now);
      },
    };

    const metaStore: BinaryMetaStorePort = {
      async getBinaryMeta(publicId) {
        return (await getStore()).getBinaryMeta(publicId);
      },
      async putBinaryMeta(record) {
        await (await getStore()).putBinaryMeta(record);
      },
      async listBinaryMeta() {
        return (await getStore()).listBinaryMeta();
      },
      async deleteBinaryMeta(publicId) {
        await (await getStore()).deleteBinaryMeta(publicId);
      },
    };

    return {
      store: createPersistentFileStore({ metaStore }),
      localAiCache,
      getIdbStore: getStore,
      close: () => {
        if (closed) return;
        closed = true;
        aiCachePromise = null;
        if (storePromise) {
          void storePromise
            .then((db) => db.close())
            .catch((err) => {
              console.warn("[account-storage] Failed to close IndexedDB store:", err);
            });
          storePromise = null;
        }
      },
    };
  }, [accountId]);

  useEffect(() => {
    return () => {
      accountFileStore.close();
    };
  }, [accountFileStore]);

  const clearLocalData = useCallback(() => {
    onClearExtra?.();
    if (accountId) {
      clearAccountSwrCache(accountId);
    }
    if (!accountId || typeof globalThis.indexedDB === "undefined") {
      return;
    }
    accountFileStore.close();
    void deleteAccountDatabase(accountId).catch((err) => {
      console.warn("[account-storage] Failed to delete account database:", err);
    });
  }, [accountFileStore, accountId, onClearExtra]);

  return useMemo(
    () => ({
      fileStore: accountFileStore.store,
      localAiCache: accountFileStore.localAiCache,
      getIdbStore: accountFileStore.getIdbStore,
      close: accountFileStore.close,
      clearLocalData,
    }),
    [accountFileStore, clearLocalData],
  );
}
