import {
  type BinaryMetaRecord,
  type BinaryMetaStorePort,
  type EvictionReason,
  type OpfsBackend,
  OpfsBinaryStore,
  type StorageQuotaInfo,
} from "@lector/platform-web";
import { validateImportFile } from "@lector/reader-core";
import { type SessionFileStore, createSessionFileStore } from "./session-file-store.js";

/**
 * OPFS-backed persistent file store implementing the SessionFileStore contract.
 * Gracefully falls back to in-memory SessionFileStore when OPFS is unavailable.
 */
export interface GetFileAsyncOptions {
  readonly cacheInMemory?: boolean | undefined;
}

export interface SaveValidatedBytesMeta {
  readonly fileName: string;
  readonly contentType?: string | undefined;
  readonly file?: File | undefined;
}

export interface PersistentFileStore extends SessionFileStore {
  readonly backend: "opfs" | "memory";
  saveFile(publicId: string, file: File): Promise<BinaryMetaRecord>;
  saveValidatedBytes?(
    publicId: string,
    bytes: Uint8Array,
    meta: SaveValidatedBytesMeta,
  ): Promise<BinaryMetaRecord>;
  getFileAsync(publicId: string, options?: GetFileAsyncOptions): Promise<File | undefined>;
  touchLastOpened(publicId: string): Promise<BinaryMetaRecord | null>;
  evictFile(publicId: string, reason: EvictionReason): Promise<void>;
  setQuotaEvictor(fn: ((requiredBytes: number) => Promise<void>) | undefined): void;
  clearCachedFile(publicId: string): Promise<void>;
  reconcileEvictions(): Promise<string[]>;
  getStorageQuota(): Promise<StorageQuotaInfo>;
  requestPersistentStorage(): Promise<boolean | "unsupported">;
  listBinaryMeta(): Promise<BinaryMetaRecord[]>;
  getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null>;
}

export interface PersistentFileStoreOptions {
  readonly opfsBackend?: OpfsBackend | undefined;
  readonly metaStore?: BinaryMetaStorePort | undefined;
  readonly opfsAvailable?: boolean | undefined;
  readonly now?: (() => string) | undefined;
}

function detectOpfsAvailable(): boolean {
  return (
    typeof globalThis.navigator !== "undefined" &&
    typeof globalThis.navigator.storage?.getDirectory === "function"
  );
}

function createInMemoryMetaStore(): BinaryMetaStorePort {
  const records = new Map<string, BinaryMetaRecord>();
  return {
    async getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null> {
      return records.get(publicId) ?? null;
    },
    async putBinaryMeta(record: BinaryMetaRecord): Promise<void> {
      records.set(record.publicId, record);
    },
    async listBinaryMeta(): Promise<BinaryMetaRecord[]> {
      return Array.from(records.values());
    },
    async deleteBinaryMeta(publicId: string): Promise<void> {
      records.delete(publicId);
    },
  };
}

export function createPersistentFileStore(
  options: PersistentFileStoreOptions = {},
): PersistentFileStore {
  const memory = createSessionFileStore();
  const metaStore = options.metaStore ?? createInMemoryMetaStore();
  const now = options.now ?? (() => new Date().toISOString());

  const opfsEnabled =
    options.opfsAvailable !== undefined
      ? options.opfsAvailable
      : options.opfsBackend !== undefined || detectOpfsAvailable();

  const opfsStore = opfsEnabled
    ? new OpfsBinaryStore({
        metaStore,
        ...(options.opfsBackend !== undefined ? { backend: options.opfsBackend } : {}),
        now,
      })
    : null;

  async function validateFileBytes(fileName: string, bytes: Uint8Array, mimeType?: string) {
    await validateImportFile({
      fileName,
      bytes,
      ...(mimeType ? { mimeType } : {}),
    });
  }

  return {
    backend: opfsStore ? "opfs" : "memory",

    set(publicId: string, file: File): void {
      memory.set(publicId, file);
    },

    get(publicId: string): File | undefined {
      return memory.get(publicId);
    },

    has(publicId: string): boolean {
      return memory.has(publicId);
    },

    delete(publicId: string): boolean {
      return memory.delete(publicId);
    },

    clear(): void {
      memory.clear();
    },

    get size(): number {
      return memory.size;
    },

    async saveValidatedBytes(
      publicId: string,
      bytes: Uint8Array,
      meta: SaveValidatedBytesMeta,
    ): Promise<BinaryMetaRecord> {
      const contentType =
        meta.contentType && meta.contentType !== "" ? meta.contentType : undefined;
      const toCacheFile = () => {
        if (meta.file) return meta.file;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return new File([copy.buffer], meta.fileName, {
          type: contentType ?? "application/octet-stream",
        });
      };

      const timestamp = now();
      if (!opfsStore) {
        const file = toCacheFile();
        memory.set(publicId, file);
        const record: BinaryMetaRecord = {
          publicId,
          status: "downloaded",
          sizeBytes: bytes.byteLength,
          fileName: meta.fileName,
          verifiedAt: timestamp,
          lastOpenedAt: timestamp,
          updatedAt: timestamp,
          ...(contentType ? { contentType } : {}),
        };
        await metaStore.putBinaryMeta(record);
        return record;
      }

      const record = await opfsStore.saveBinary({
        publicId,
        data: bytes,
        expectedBytes: bytes.byteLength,
        fileName: meta.fileName,
        lastOpenedAt: timestamp,
        ...(contentType ? { contentType } : {}),
      });
      memory.set(publicId, toCacheFile());
      return record;
    },

    async saveFile(publicId: string, file: File): Promise<BinaryMetaRecord> {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const contentType = file.type || undefined;

      if (!opfsStore) {
        await validateFileBytes(file.name, bytes, contentType);
        memory.set(publicId, file);
        const timestamp = now();
        const record: BinaryMetaRecord = {
          publicId,
          status: "downloaded",
          sizeBytes: bytes.byteLength,
          fileName: file.name,
          verifiedAt: timestamp,
          lastOpenedAt: timestamp,
          updatedAt: timestamp,
          ...(contentType ? { contentType } : {}),
        };
        await metaStore.putBinaryMeta(record);
        return record;
      }

      const timestamp = now();
      const record = await opfsStore.saveBinary({
        publicId,
        data: bytes,
        expectedBytes: bytes.byteLength,
        fileName: file.name,
        lastOpenedAt: timestamp,
        ...(contentType ? { contentType } : {}),
        validateFn: async (candidate) => {
          await validateFileBytes(file.name, candidate, contentType);
        },
      });
      memory.set(publicId, file);
      return record;
    },

    async getFileAsync(
      publicId: string,
      getOptions?: GetFileAsyncOptions,
    ): Promise<File | undefined> {
      const cached = memory.get(publicId);
      if (cached) {
        return cached;
      }
      if (!opfsStore) {
        return undefined;
      }
      const bytes = await opfsStore.getBinary(publicId);
      if (!bytes) {
        return undefined;
      }
      const meta = await metaStore.getBinaryMeta(publicId);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const file = new File([copy.buffer], meta?.fileName ?? `${publicId}.bin`, {
        type: meta?.contentType ?? "application/octet-stream",
      });
      if (getOptions?.cacheInMemory !== false) {
        memory.set(publicId, file);
      }
      return file;
    },

    async touchLastOpened(publicId: string): Promise<BinaryMetaRecord | null> {
      if (opfsStore) {
        return opfsStore.touchLastOpened(publicId);
      }
      const existing = await metaStore.getBinaryMeta(publicId);
      if (!existing) {
        return null;
      }
      const timestamp = now();
      const updated: BinaryMetaRecord = {
        ...existing,
        lastOpenedAt: timestamp,
        updatedAt: timestamp,
      };
      await metaStore.putBinaryMeta(updated);
      return updated;
    },

    async evictFile(publicId: string, reason: EvictionReason): Promise<void> {
      memory.delete(publicId);
      if (opfsStore) {
        await opfsStore.evictBinary(publicId, reason);
        return;
      }
      const existing = await metaStore.getBinaryMeta(publicId);
      if (existing) {
        await metaStore.putBinaryMeta({
          ...existing,
          status: "evicted",
          evictionReason: reason,
          updatedAt: now(),
        });
      }
    },

    setQuotaEvictor(fn: ((requiredBytes: number) => Promise<void>) | undefined): void {
      opfsStore?.setQuotaEvictor(fn);
    },

    async clearCachedFile(publicId: string): Promise<void> {
      memory.delete(publicId);
      if (opfsStore) {
        await opfsStore.clearCachedFile(publicId);
        return;
      }
      const existing = await metaStore.getBinaryMeta(publicId);
      if (existing) {
        await metaStore.putBinaryMeta({
          ...existing,
          status: "missing",
          evictionReason: "manual",
          updatedAt: now(),
        });
      }
    },

    async reconcileEvictions(): Promise<string[]> {
      if (!opfsStore) {
        return [];
      }
      const evicted = await opfsStore.reconcileEvictions();
      for (const id of evicted) {
        memory.delete(id);
      }
      return evicted;
    },

    async getStorageQuota(): Promise<StorageQuotaInfo> {
      if (!opfsStore) {
        return {
          supported: false,
          quota: null,
          usage: null,
          available: null,
          lowStorage: false,
        };
      }
      return opfsStore.getStorageQuota();
    },

    async requestPersistentStorage(): Promise<boolean | "unsupported"> {
      if (!opfsStore) {
        return "unsupported";
      }
      return opfsStore.requestPersistentStorage();
    },

    async listBinaryMeta(): Promise<BinaryMetaRecord[]> {
      return metaStore.listBinaryMeta();
    },

    async getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null> {
      return metaStore.getBinaryMeta(publicId);
    },
  };
}
