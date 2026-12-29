import type { BinaryMetaRecord, EvictionReason, StorageQuotaInfo } from "@lector/platform-web";
import { validateImportFile } from "@lector/reader-core";
import { base64ToBytes, bytesToBase64 } from "./desktop-file-store.js";
import type { PersistentFileStore } from "./persistent-file-store.js";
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

const FORMAT_MIME_TYPES: Record<DesktopStoreBookFormat, string> = {
  txt: "text/plain;charset=utf-8",
  html: "text/html;charset=utf-8",
  epub: "application/epub+zip",
  pdf: "application/pdf",
};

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

function decodeBookContentToFile(content: DesktopStoreBookContent): File {
  const mimeType = FORMAT_MIME_TYPES[content.format] ?? "application/octet-stream";
  if (content.encoding === "base64" || content.format === "epub" || content.format === "pdf") {
    const encoded = content.contentBase64 ?? content.content;
    const bytes = base64ToBytes(encoded);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new File([copy.buffer], content.originalFilename, { type: mimeType });
  }
  return new File([content.content], content.originalFilename, { type: mimeType });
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
  const now = options.now ?? (() => new Date().toISOString());

  async function listBinaryMeta(): Promise<BinaryMetaRecord[]> {
    try {
      const result = await bridge.listBooks();
      if (!result.ok) {
        return [];
      }
      return result.data.map(toBinaryMetaRecord);
    } catch {
      return [];
    }
  }

  async function getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null> {
    const metas = await listBinaryMeta();
    return metas.find((meta) => meta.publicId === publicId) ?? null;
  }

  async function clearCachedFile(publicId: string): Promise<void> {
    memory.delete(publicId);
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
      void bridge.deleteBook({ bookId: publicId }).catch(() => {});
      return deleted;
    },

    clear(): void {
      memory.clear();
    },

    get size(): number {
      return memory.size;
    },

    async saveFile(publicId: string, file: File): Promise<BinaryMetaRecord> {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await validateImportFile({
        fileName: file.name,
        bytes,
        ...(file.type ? { mimeType: file.type } : {}),
      });

      const contentBase64 = bytesToBase64(bytes);
      const result = await bridge.importBookBytes({
        bookId: publicId,
        originalFilename: file.name,
        contentBase64,
      });
      if (!result.ok) {
        throw new Error(result.error.message);
      }

      memory.set(publicId, file);
      const timestamp = now();
      return {
        publicId,
        status: "downloaded",
        sizeBytes: bytes.byteLength,
        fileName: file.name,
        verifiedAt: timestamp,
        lastOpenedAt: timestamp,
        updatedAt: timestamp,
        ...(file.type ? { contentType: file.type } : {}),
      };
    },

    async getFileAsync(publicId: string): Promise<File | undefined> {
      const cached = memory.get(publicId);
      if (cached) {
        return cached;
      }
      try {
        const result = await bridge.readBook({ bookId: publicId });
        if (!result.ok) {
          return undefined;
        }
        const file = decodeBookContentToFile(result.data);
        memory.set(publicId, file);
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
      const timestamp = now();
      return {
        ...existing,
        lastOpenedAt: timestamp,
        updatedAt: timestamp,
      };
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
      const usage = metas.reduce((sum, meta) => sum + meta.sizeBytes, 0);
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
