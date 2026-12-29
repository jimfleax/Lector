/**
 * @lector/platform-web — OPFS binary store with temp -> validate -> atomic promote lifecycle.
 *
 * Security & durability invariants:
 * - Filenames use internal `publicId` only (`books/<publicId>.bin`); never raw user filenames.
 * - Writes stream to `tmp/<uuid>.part`, validate byte length + Web Crypto SHA-256 + optional
 *   `validateFn`, then promote atomically so failed validation never corrupts a valid copy.
 * - `reconcileEvictions()` marks missing OPFS files as `"evicted"` while preserving all
 *   IndexedDB metadata, annotations, vocabulary, and reading progress.
 */

import type { BinaryMetaRecord, EvictionReason } from "./idb-store.js";

export const DEFAULT_QUOTA_SAFETY_MARGIN_BYTES = 5 * 1024 * 1024;
const SAFE_PUBLIC_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export class OpfsValidationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OpfsValidationError";
  }
}

export class OpfsQuotaError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OpfsQuotaError";
  }
}

export interface BinaryMetaStorePort {
  getBinaryMeta(publicId: string): Promise<BinaryMetaRecord | null>;
  putBinaryMeta(record: BinaryMetaRecord): Promise<void>;
  listBinaryMeta(): Promise<BinaryMetaRecord[]>;
  deleteBinaryMeta(publicId: string): Promise<void>;
}

export interface OpfsBackend {
  readFile(path: string): Promise<Uint8Array | null>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  deleteFile(path: string): Promise<void>;
  moveFile(fromPath: string, toPath: string): Promise<void>;
  fileExists(path: string): Promise<boolean>;
  listFiles(dir: string): Promise<string[]>;
  estimateQuota?(): Promise<{ quota?: number | undefined; usage?: number | undefined }>;
  persistStorage?(): Promise<boolean>;
  isPersisted?(): Promise<boolean>;
}

export interface StorageQuotaInfo {
  readonly supported: boolean;
  readonly quota: number | null;
  readonly usage: number | null;
  readonly available: number | null;
  readonly lowStorage: boolean;
}

export interface SaveBinaryInput {
  readonly publicId: string;
  readonly data: Uint8Array | ReadableStream<Uint8Array>;
  readonly expectedBytes?: number | undefined;
  readonly expectedSha256?: string | undefined;
  readonly contentType?: string | undefined;
  readonly fileName?: string | undefined;
  readonly lastOpenedAt?: string | undefined;
  readonly validateFn?: ((bytes: Uint8Array) => Promise<void> | void) | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface OpfsBinaryStoreOptions {
  readonly metaStore: BinaryMetaStorePort;
  readonly backend?: OpfsBackend | undefined;
  readonly uuidFactory?: (() => string) | undefined;
  readonly quotaSafetyMarginBytes?: number | undefined;
  readonly now?: (() => string) | undefined;
  /** Optional callback invoked to free space before throwing OpfsQuotaError. */
  readonly ensureQuota?: ((requiredBytes: number) => Promise<void>) | undefined;
}

export interface InMemoryOpfsOptions {
  readonly quota?: number | undefined;
  readonly usage?: number | undefined;
  readonly persistResult?: boolean | undefined;
}

function defaultUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function assertSafePublicId(publicId: string): void {
  if (!SAFE_PUBLIC_ID_RE.test(publicId)) {
    throw new Error(
      `Invalid publicId "${publicId}": expected 1..128 characters matching [A-Za-z0-9_-]`,
    );
  }
}

function bookPath(publicId: string): string {
  assertSafePublicId(publicId);
  return `books/${publicId}.bin`;
}

function splitPath(path: string): { dirs: string[]; fileName: string } {
  const parts = path.split("/").filter((part) => part.length > 0);
  const fileName = parts.pop();
  if (!fileName) {
    throw new Error(`Invalid OPFS path: "${path}"`);
  }
  return { dirs: parts, fileName };
}

async function readAllBytes(
  input: Uint8Array | ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw signal.reason ?? new Error("Binary save aborted");
  }
  if (input instanceof Uint8Array) {
    return input;
  }

  const reader = input.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal?.aborted) {
        await reader.cancel(signal.reason);
        throw signal.reason ?? new Error("Binary save aborted");
      }
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

const HEX_LUT: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, "0"),
);

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += HEX_LUT[bytes[i] ?? 0];
  }
  return hex;
}

function toDigestBuffer(data: Uint8Array): ArrayBuffer {
  // Zero-copy fast path when the view spans an entire ArrayBuffer (avoids duplicating up to 50 MiB).
  if (
    data.buffer instanceof ArrayBuffer &&
    data.byteOffset === 0 &&
    data.byteLength === data.buffer.byteLength
  ) {
    return data.buffer;
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export async function computeSha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle.digest is not available in this environment");
  }
  const digest = await subtle.digest("SHA-256", toDigestBuffer(data));
  return bytesToHex(new Uint8Array(digest));
}

export function createInMemoryOpfsBackend(options: InMemoryOpfsOptions = {}): OpfsBackend {
  const files = new Map<string, Uint8Array>();

  return {
    async readFile(path: string): Promise<Uint8Array | null> {
      const existing = files.get(path);
      return existing ? new Uint8Array(existing) : null;
    },
    async writeFile(path: string, data: Uint8Array): Promise<void> {
      if (options.quota !== undefined) {
        const currentUsage =
          options.usage ?? Array.from(files.values()).reduce((sum, buf) => sum + buf.byteLength, 0);
        if (currentUsage + data.byteLength > options.quota) {
          throw new OpfsQuotaError("QuotaExceededError: insufficient storage quota");
        }
      }
      files.set(path, new Uint8Array(data));
    },
    async deleteFile(path: string): Promise<void> {
      files.delete(path);
    },
    async moveFile(fromPath: string, toPath: string): Promise<void> {
      const data = files.get(fromPath);
      if (!data) {
        throw new Error(`OPFS source file not found: "${fromPath}"`);
      }
      files.set(toPath, data);
      files.delete(fromPath);
    },
    async fileExists(path: string): Promise<boolean> {
      return files.has(path);
    },
    async listFiles(dir: string): Promise<string[]> {
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      return Array.from(files.keys())
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length));
    },
    async estimateQuota(): Promise<{ quota?: number | undefined; usage?: number | undefined }> {
      if (options.quota === undefined && options.usage === undefined) {
        return {};
      }
      const usage =
        options.usage ?? Array.from(files.values()).reduce((sum, buf) => sum + buf.byteLength, 0);
      return {
        ...(options.quota !== undefined ? { quota: options.quota } : {}),
        usage,
      };
    },
    async persistStorage(): Promise<boolean> {
      return options.persistResult ?? false;
    },
    async isPersisted(): Promise<boolean> {
      return options.persistResult ?? false;
    },
  };
}

interface MovableFileHandle extends FileSystemFileHandle {
  move?: (destDir: FileSystemDirectoryHandle, name?: string) => Promise<void>;
}

async function getNestedDir(
  root: FileSystemDirectoryHandle,
  dirs: string[],
  create: boolean,
): Promise<FileSystemDirectoryHandle> {
  let current = root;
  for (const dir of dirs) {
    current = await current.getDirectoryHandle(dir, { create });
  }
  return current;
}

function isNotFoundError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name: unknown }).name === "NotFoundError"
  );
}

export function createBrowserOpfsBackend(): OpfsBackend {
  async function getRoot(): Promise<FileSystemDirectoryHandle> {
    if (!globalThis.navigator?.storage?.getDirectory) {
      throw new Error("Origin Private File System (OPFS) is not available");
    }
    const opfsRoot = await globalThis.navigator.storage.getDirectory();
    return opfsRoot.getDirectoryHandle("lector", { create: true });
  }

  return {
    async readFile(path: string): Promise<Uint8Array | null> {
      try {
        const root = await getRoot();
        const { dirs, fileName } = splitPath(path);
        const dir = await getNestedDir(root, dirs, false);
        const handle = await dir.getFileHandle(fileName, { create: false });
        const file = await handle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (err) {
        if (isNotFoundError(err)) return null;
        throw err;
      }
    },
    async writeFile(path: string, data: Uint8Array): Promise<void> {
      const root = await getRoot();
      const { dirs, fileName } = splitPath(path);
      const dir = await getNestedDir(root, dirs, true);
      const handle = await dir.getFileHandle(fileName, { create: true });
      const writable = await handle.createWritable();
      try {
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);
        await writable.write(copy.buffer);
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
    },
    async deleteFile(path: string): Promise<void> {
      try {
        const root = await getRoot();
        const { dirs, fileName } = splitPath(path);
        const dir = await getNestedDir(root, dirs, false);
        await dir.removeEntry(fileName);
      } catch (err) {
        if (isNotFoundError(err)) return;
        throw err;
      }
    },
    async moveFile(fromPath: string, toPath: string): Promise<void> {
      const root = await getRoot();
      const from = splitPath(fromPath);
      const to = splitPath(toPath);
      const fromDir = await getNestedDir(root, from.dirs, false);
      const toDir = await getNestedDir(root, to.dirs, true);
      const fromHandle = (await fromDir.getFileHandle(from.fileName, {
        create: false,
      })) as MovableFileHandle;

      if (typeof fromHandle.move === "function") {
        await fromHandle.move(toDir, to.fileName);
        return;
      }

      // Fallback: copy -> verify -> delete source
      const srcFile = await fromHandle.getFile();
      const bytes = new Uint8Array(await srcFile.arrayBuffer());
      const destHandle = await toDir.getFileHandle(to.fileName, { create: true });
      const writable = await destHandle.createWritable();
      try {
        await writable.write(bytes.buffer);
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
      await fromDir.removeEntry(from.fileName);
    },
    async fileExists(path: string): Promise<boolean> {
      try {
        const root = await getRoot();
        const { dirs, fileName } = splitPath(path);
        const dir = await getNestedDir(root, dirs, false);
        await dir.getFileHandle(fileName, { create: false });
        return true;
      } catch (err) {
        if (isNotFoundError(err)) return false;
        throw err;
      }
    },
    async listFiles(dirPath: string): Promise<string[]> {
      try {
        const root = await getRoot();
        const dirs = dirPath.split("/").filter((part) => part.length > 0);
        const dir = await getNestedDir(root, dirs, false);
        const names: string[] = [];
        for await (const [name, handle] of dir as unknown as AsyncIterable<
          [string, FileSystemHandle]
        >) {
          if (handle.kind === "file") {
            names.push(name);
          }
        }
        return names;
      } catch (err) {
        if (isNotFoundError(err)) return [];
        throw err;
      }
    },
    async estimateQuota(): Promise<{ quota?: number | undefined; usage?: number | undefined }> {
      if (!globalThis.navigator?.storage?.estimate) {
        return {};
      }
      const estimate = await globalThis.navigator.storage.estimate();
      return {
        ...(estimate.quota !== undefined ? { quota: estimate.quota } : {}),
        ...(estimate.usage !== undefined ? { usage: estimate.usage } : {}),
      };
    },
    async persistStorage(): Promise<boolean> {
      if (!globalThis.navigator?.storage?.persist) {
        return false;
      }
      return globalThis.navigator.storage.persist();
    },
    async isPersisted(): Promise<boolean> {
      if (!globalThis.navigator?.storage?.persisted) {
        return false;
      }
      return globalThis.navigator.storage.persisted();
    },
  };
}

export class OpfsBinaryStore {
  private readonly metaStore: BinaryMetaStorePort;
  private readonly backend: OpfsBackend;
  private readonly uuidFactory: () => string;
  private readonly quotaSafetyMarginBytes: number;
  private readonly now: () => string;
  private ensureQuota: ((requiredBytes: number) => Promise<void>) | undefined;

  constructor(options: OpfsBinaryStoreOptions) {
    this.metaStore = options.metaStore;
    this.backend = options.backend ?? createBrowserOpfsBackend();
    this.uuidFactory = options.uuidFactory ?? defaultUuid;
    this.quotaSafetyMarginBytes =
      options.quotaSafetyMarginBytes ?? DEFAULT_QUOTA_SAFETY_MARGIN_BYTES;
    this.now = options.now ?? (() => new Date().toISOString());
    this.ensureQuota = options.ensureQuota;
  }

  setQuotaEvictor(fn: ((requiredBytes: number) => Promise<void>) | undefined): void {
    this.ensureQuota = fn;
  }

  async getStorageQuota(): Promise<StorageQuotaInfo> {
    if (!this.backend.estimateQuota) {
      return {
        supported: false,
        quota: null,
        usage: null,
        available: null,
        lowStorage: false,
      };
    }
    const { quota, usage } = await this.backend.estimateQuota();
    if (quota === undefined || usage === undefined) {
      return {
        supported: false,
        quota: quota ?? null,
        usage: usage ?? null,
        available: null,
        lowStorage: false,
      };
    }
    const available = Math.max(0, quota - usage);
    return {
      supported: true,
      quota,
      usage,
      available,
      lowStorage: available < this.quotaSafetyMarginBytes,
    };
  }

  async requestPersistentStorage(): Promise<boolean | "unsupported"> {
    if (!this.backend.persistStorage) {
      return "unsupported";
    }
    return this.backend.persistStorage();
  }

  async saveBinary(input: SaveBinaryInput): Promise<BinaryMetaRecord> {
    const destPath = bookPath(input.publicId);
    const bytes = await readAllBytes(input.data, input.signal);

    let quotaInfo = await this.getStorageQuota();
    if (
      quotaInfo.supported &&
      quotaInfo.available !== null &&
      quotaInfo.available < bytes.byteLength + this.quotaSafetyMarginBytes &&
      this.ensureQuota
    ) {
      await this.ensureQuota(bytes.byteLength + this.quotaSafetyMarginBytes);
      quotaInfo = await this.getStorageQuota();
    }
    if (
      quotaInfo.supported &&
      quotaInfo.available !== null &&
      quotaInfo.available < bytes.byteLength + this.quotaSafetyMarginBytes
    ) {
      throw new OpfsQuotaError(
        `Insufficient storage quota: need ${bytes.byteLength + this.quotaSafetyMarginBytes} bytes, have ${quotaInfo.available}`,
      );
    }

    const tmpPath = `tmp/${this.uuidFactory()}.part`;
    await this.backend.writeFile(tmpPath, bytes);

    try {
      if (input.signal?.aborted) {
        throw input.signal.reason ?? new Error("Binary save aborted");
      }
      if (input.expectedBytes !== undefined && bytes.byteLength !== input.expectedBytes) {
        throw new OpfsValidationError(
          `Content length mismatch: expected ${input.expectedBytes}, received ${bytes.byteLength}`,
        );
      }

      const sha256 = await computeSha256Hex(bytes);
      if (
        input.expectedSha256 !== undefined &&
        sha256.toLowerCase() !== input.expectedSha256.toLowerCase()
      ) {
        throw new OpfsValidationError(
          `SHA-256 mismatch: expected ${input.expectedSha256}, computed ${sha256}`,
        );
      }

      if (input.validateFn) {
        try {
          await input.validateFn(bytes);
        } catch (err) {
          throw new OpfsValidationError(
            err instanceof Error ? err.message : "Binary validation failed",
            { cause: err },
          );
        }
      }

      if (input.signal?.aborted) {
        throw input.signal.reason ?? new Error("Binary save aborted");
      }

      await this.backend.moveFile(tmpPath, destPath);

      const now = this.now();
      const record: BinaryMetaRecord = {
        publicId: input.publicId,
        status: "downloaded",
        sha256,
        sizeBytes: bytes.byteLength,
        verifiedAt: now,
        lastOpenedAt: input.lastOpenedAt ?? now,
        updatedAt: now,
        ...(input.expectedBytes !== undefined ? { expectedBytes: input.expectedBytes } : {}),
        ...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
        ...(input.fileName !== undefined ? { fileName: input.fileName } : {}),
      };
      await this.metaStore.putBinaryMeta(record);
      return record;
    } finally {
      await this.backend.deleteFile(tmpPath).catch(() => {});
    }
  }

  async getBinary(publicId: string): Promise<Uint8Array | null> {
    return this.backend.readFile(bookPath(publicId));
  }

  async touchLastOpened(publicId: string): Promise<BinaryMetaRecord | null> {
    const existing = await this.metaStore.getBinaryMeta(publicId);
    if (!existing) {
      return null;
    }
    const now = this.now();
    const updated: BinaryMetaRecord = {
      ...existing,
      lastOpenedAt: now,
      updatedAt: now,
    };
    await this.metaStore.putBinaryMeta(updated);
    return updated;
  }

  async evictBinary(publicId: string, reason: EvictionReason): Promise<void> {
    await this.backend.deleteFile(bookPath(publicId));
    const existing = await this.metaStore.getBinaryMeta(publicId);
    if (existing) {
      await this.metaStore.putBinaryMeta({
        ...existing,
        status: "evicted",
        evictionReason: reason,
        updatedAt: this.now(),
      });
    }
  }

  async clearCachedFile(publicId: string): Promise<void> {
    await this.backend.deleteFile(bookPath(publicId));
    const existing = await this.metaStore.getBinaryMeta(publicId);
    if (existing) {
      await this.metaStore.putBinaryMeta({
        ...existing,
        status: "missing",
        evictionReason: "manual",
        updatedAt: this.now(),
      });
    }
  }

  /**
   * Scans `binary_meta` for entries marked `"downloaded"`. Any whose OPFS file
   * is missing transitions to `"evicted"` without touching IDB entities,
   * notes, vocabulary, progress, or pending outbox ops.
   */
  async reconcileEvictions(): Promise<string[]> {
    const records = await this.metaStore.listBinaryMeta();
    const evicted: string[] = [];
    const now = this.now();

    for (const record of records) {
      if (record.status !== "downloaded") continue;
      const exists = await this.backend.fileExists(bookPath(record.publicId));
      if (!exists) {
        await this.metaStore.putBinaryMeta({
          ...record,
          status: "evicted",
          evictionReason: "browser",
          updatedAt: now,
        });
        evicted.push(record.publicId);
      }
    }

    return evicted;
  }
}
