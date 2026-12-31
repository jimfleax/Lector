import type { BinaryMetaRecord, EvictionReason, StorageQuotaInfo } from "@lector/platform-web";
import { validateImportFile } from "@lector/reader-core";
import { FORMAT_MIME_TYPES, bytesToBase64, decodeDesktopBookToFile } from "./desktop-file-store.js";
import type {
  GetFileAsyncOptions,
  PersistentFileStore,
  SaveValidatedBytesMeta,
} from "./persistent-file-store.js";
import { createSessionFileStore } from "./session-file-store.js";

export type DesktopStoreBookFormat = "txt" | "epub" | "pdf" | "html";

export interface DesktopStoreBookSummary {
  readonly bookId: string;
  readonly originalFilename: string;
  readonly format: DesktopStoreBookFormat;
  readonly sizeBytes: number;
  readonly importedAt: string;
}

export interface DesktopStoreBookContent {
  readonly bookId: string;
  readonly originalFilename: string;
  readonly format: DesktopStoreBookFormat;
  readonly content: string;
  readonly encoding?: "utf8" | "base64";
  readonly contentBase64?: string;
}

export type DesktopStoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

/**
 * Narrow structural subset of the Electron `lectorDesktop` preload bridge.
 * Avoids hard coupling to optional fields or branch-specific contract additions.
 */
export interface DesktopFileStoreBridge {
  listBooks(): Promise<DesktopStoreResult<DesktopStoreBookSummary[]>>;
  importBookBytes(request: {
    readonly bookId?: string;
    readonly originalFilename: string;
    readonly contentBase64: string;
  }): Promise<DesktopStoreResult<DesktopStoreBookSummary>>;
  readBook(request: {
    readonly bookId: string;
  }): Promise<DesktopStoreResult<DesktopStoreBookContent>>;
  deleteBook(request: {
    readonly bookId: string;
  }): Promise<DesktopStoreResult<{ readonly deleted: boolean }>>;
}

export interface DesktopPersistentFileStoreOptions {
  readonly now?: (() => string) | undefined;
}

interface WindowWithDesktopBridge {
  lectorDesktop?: unknown;
}

/**
 * Returns the narrow desktop file-store bridge when `window.lectorDesktop`
 * exposes all four required persistence methods as functions, else `null`.
 */
export function getDesktopFileStoreBridge(...args: [win?: unknown]): DesktopFileStoreBridge | null {
  const candidate = args.length > 0 ? args[0] : typeof window !== "undefined" ? window : undefined;
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  const bridge = (candidate as WindowWithDesktopBridge).lectorDesktop;
  if (typeof bridge !== "object" || bridge === null) {
    return null;
  }
  const record = bridge as Record<string, unknown>;
  if (
    typeof record.listBooks !== "function" ||
    typeof record.importBookBytes !== "function" ||
    typeof record.readBook !== "function" ||
    typeof record.deleteBook !== "function"
  ) {
    return null;
  }
  return bridge as DesktopFileStoreBridge;
}

function toBinaryMetaRecord(book: DesktopStoreBookSummary): BinaryMetaRecord {
  return {
    publicId: book.bookId,
    status: "downloaded",
    sizeBytes: book.sizeBytes,
    fileName: book.originalFilename,
    contentType: FORMAT_MIME_TYPES[book.format] ?? "application/octet-stream",
    verifiedAt: book.importedAt,
    lastOpenedAt: book.importedAt,
    updatedAt: book.importedAt,
  };
}

/**
 * PersistentFileStore backed by Electron's `userData/library` directory via IPC,
 * with an in-memory SessionFileStore cache for fast synchronous access.
 *
 * Keeps `backend: "opfs"` for full compatibility with existing PersistentFileStore
 * consumers (e.g. ReaderShell lazy-loading when a book is not yet in memory).
 */
export function createDesktopPersistentFileStore(
  bridge: DesktopFileStoreBridge,
  options: DesktopPersistentFileStoreOptions = {},
): PersistentFileStore {
  const memory = createSessionFileStore();
  const metaCache = new Map<string, BinaryMetaRecord>();
  let metaCacheLoaded = false;
  const now = options.now ?? (() => new Date().toISOString());

  async function listBinaryMeta(): Promise<BinaryMetaRecord[]> {
    try {
      const result = await bridge.listBooks();
      if (!result.ok) {
        return [];
      }
      const metas = result.data.map(toBinaryMetaRecord);
      metaCache.clear();
      for (const meta of metas) {
        metaCache.set(meta.publicId, meta);
      }
      metaCacheLoaded = true;
      return metas;
    } catch {
      return [];
    }
  }

  async function getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null> {
    if (metaCache.has(publicId)) {
      return metaCache.get(publicId) ?? null;
    }
    if (metaCacheLoaded) {
      return null;
    }
    const metas = await listBinaryMeta();
    return metas.find((meta) => meta.publicId === publicId) ?? null;
  }

  async function persistBytes(
    publicId: string,
    bytes: Uint8Array,
    meta: SaveValidatedBytesMeta,
  ): Promise<BinaryMetaRecord> {
    const contentBase64 = bytesToBase64(bytes);
    const result = await bridge.importBookBytes({
      bookId: publicId,
      originalFilename: meta.fileName,
      contentBase64,
    });
    if (!result.ok) {
      throw new Error(result.error.message);
    }

    const contentType = meta.contentType && meta.contentType !== "" ? meta.contentType : undefined;
    const fileToCache = (() => {
      if (meta.file) return meta.file;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new File([copy.buffer], meta.fileName, {
        type: contentType ?? "application/octet-stream",
      });
    })();
    memory.set(publicId, fileToCache);

    const timestamp = now();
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
    metaCache.set(publicId, record);
    return record;
  }

  async function clearCachedFile(publicId: string): Promise<void> {
    memory.delete(publicId);
    metaCache.delete(publicId);
    try {
      await bridge.deleteBook({ bookId: publicId });
    } catch {
      // Ignore missing/IPC errors on cleanup.
    }
  }

  return {
    backend: "opfs",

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
      const deleted = memory.delete(publicId);
      metaCache.delete(publicId);
      void bridge.deleteBook({ bookId: publicId }).catch(() => {});
      return deleted;
    },

    clear(): void {
      memory.clear();
      metaCache.clear();
      metaCacheLoaded = false;
    },

    get size(): number {
      return memory.size;
    },

    async saveValidatedBytes(
      publicId: string,
      bytes: Uint8Array,
      meta: SaveValidatedBytesMeta,
    ): Promise<BinaryMetaRecord> {
      return persistBytes(publicId, bytes, meta);
    },

    async saveFile(publicId: string, file: File): Promise<BinaryMetaRecord> {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await validateImportFile({
        fileName: file.name,
        bytes,
        ...(file.type ? { mimeType: file.type } : {}),
      });
      return persistBytes(publicId, bytes, {
        fileName: file.name,
        ...(file.type ? { contentType: file.type } : {}),
        file,
      });
    },

    async getFileAsync(
      publicId: string,
      getOptions?: GetFileAsyncOptions,
    ): Promise<File | undefined> {
      const cached = memory.get(publicId);
      if (cached) {
        return cached;
      }
      try {
        const result = await bridge.readBook({ bookId: publicId });
        if (!result.ok) {
          return undefined;
        }
        const file = decodeDesktopBookToFile(result.data);
        if (getOptions?.cacheInMemory !== false) {
          memory.set(publicId, file);
        }
        return file;
      } catch {
        return undefined;
      }
    },

    async touchLastOpened(publicId: string): Promise<BinaryMetaRecord | null> {
      const existing = await getBinaryMeta(publicId);
      if (!existing) {
        return null;
      }
      // Desktop IPC metadata is read-only; update in-memory cache and return updated timestamp.
      const timestamp = now();
      const updated: BinaryMetaRecord = {
        ...existing,
        lastOpenedAt: timestamp,
        updatedAt: timestamp,
      };
      metaCache.set(publicId, updated);
      return updated;
    },

    async evictFile(publicId: string, _reason: EvictionReason): Promise<void> {
      await clearCachedFile(publicId);
    },

    setQuotaEvictor(_fn: ((requiredBytes: number) => Promise<void>) | undefined): void {
      // OS filesystem manages disk space; no OPFS eviction hook needed.
    },

    clearCachedFile,

    async reconcileEvictions(): Promise<string[]> {
      return [];
    },

    async getStorageQuota(): Promise<StorageQuotaInfo> {
      const metas = await listBinaryMeta();
      const usage = metas.reduce((sum, meta) => sum + (meta.sizeBytes ?? 0), 0);
      return {
        supported: true,
        quota: null,
        usage,
        available: null,
        lowStorage: false,
      };
    },

    async requestPersistentStorage(): Promise<boolean | "unsupported"> {
      return true;
    },

    listBinaryMeta,

    getBinaryMeta,
  };
}
