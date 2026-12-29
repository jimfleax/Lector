import { createHash } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { openIdbStore } from "./idb-store.js";
import {
  computeSha256Hex,
  createInMemoryOpfsBackend,
  OpfsBinaryStore,
  OpfsQuotaError,
  OpfsValidationError,
} from "./opfs-binary-store.js";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("OpfsBinaryStore (temp -> validate -> promote + eviction safety)", () => {
  it("writes to tmp, validates length & SHA-256 & validateFn, promotes by publicId, and cleans tmp", async () => {
    const idb = await openIdbStore({ accountId: "opfs-1", indexedDB: new IDBFactory() });
    const backend = createInMemoryOpfsBackend();
    let uuidCount = 0;
    const store = new OpfsBinaryStore({
      metaStore: idb,
      backend,
      uuidFactory: () => `tmp-${++uuidCount}`,
    });

    const data = bytes("hello-epub-bytes");
    const expectedSha = await computeSha256Hex(data);
    let validated = false;

    const result = await store.saveBinary({
      publicId: "book_abc-123",
      data,
      expectedBytes: data.byteLength,
      expectedSha256: expectedSha,
      contentType: "application/epub+zip",
      validateFn: async (buf) => {
        validated = buf.byteLength === data.byteLength;
      },
    });

    expect(validated).toBe(true);
    expect(result.status).toBe("downloaded");
    expect(result.sha256).toBe(expectedSha);
    expect(result.sizeBytes).toBe(data.byteLength);
    expect(await backend.fileExists("books/book_abc-123.bin")).toBe(true);
    expect(await backend.listFiles("tmp")).toHaveLength(0);
    expect(await store.getBinary("book_abc-123")).toEqual(data);

    const meta = await idb.getBinaryMeta("book_abc-123");
    expect(meta?.status).toBe("downloaded");
    expect(meta?.sha256).toBe(expectedSha);
    idb.close();
  });

  it("rejects unsafe publicId values to prevent raw user filenames/paths", async () => {
    const idb = await openIdbStore({ accountId: "opfs-safe", indexedDB: new IDBFactory() });
    const backend = createInMemoryOpfsBackend();
    const store = new OpfsBinaryStore({ metaStore: idb, backend });

    await expect(
      store.saveBinary({ publicId: "../secret.epub", data: bytes("x") }),
    ).rejects.toThrow();
    await expect(store.saveBinary({ publicId: "dir/file", data: bytes("x") })).rejects.toThrow();
    idb.close();
  });

  it("preserves previous valid binary and metadata when validation fails", async () => {
    const idb = await openIdbStore({ accountId: "opfs-preserve", indexedDB: new IDBFactory() });
    const backend = createInMemoryOpfsBackend();
    const store = new OpfsBinaryStore({ metaStore: idb, backend });

    const validData = bytes("valid-v1");
    const validMeta = await store.saveBinary({
      publicId: "book-v1",
      data: validData,
      expectedBytes: validData.byteLength,
    });

    const corruptData = bytes("corrupt-v2");
    await expect(
      store.saveBinary({
        publicId: "book-v1",
        data: corruptData,
        expectedSha256: "0000000000000000000000000000000000000000000000000000000000000000",
      }),
    ).rejects.toBeInstanceOf(OpfsValidationError);

    expect(await store.getBinary("book-v1")).toEqual(validData);
    expect(await backend.listFiles("tmp")).toHaveLength(0);
    const meta = await idb.getBinaryMeta("book-v1");
    expect(meta?.status).toBe("downloaded");
    expect(meta?.sha256).toBe(validMeta.sha256);

    // Also fail via injected validateFn
    await expect(
      store.saveBinary({
        publicId: "book-v1",
        data: bytes("bad-structure"),
        validateFn: () => {
          throw new Error("corrupt archive");
        },
      }),
    ).rejects.toBeInstanceOf(OpfsValidationError);

    expect(await store.getBinary("book-v1")).toEqual(validData);
    expect(await backend.listFiles("tmp")).toHaveLength(0);
    idb.close();
  });

  it("rejects write when quota is insufficient without overwriting existing binary", async () => {
    const idb = await openIdbStore({ accountId: "opfs-quota", indexedDB: new IDBFactory() });
    const backend = createInMemoryOpfsBackend({
      quota: 6 * 1024 * 1024,
      usage: 5 * 1024 * 1024,
    });
    const store = new OpfsBinaryStore({
      metaStore: idb,
      backend,
      quotaSafetyMarginBytes: 5 * 1024 * 1024,
    });

    const quotaInfo = await store.getStorageQuota();
    expect(quotaInfo.supported).toBe(true);
    expect(quotaInfo.lowStorage).toBe(true);

    await expect(
      store.saveBinary({ publicId: "book-big", data: bytes("too-big-under-margin") }),
    ).rejects.toBeInstanceOf(OpfsQuotaError);

    expect(await backend.fileExists("books/book-big.bin")).toBe(false);
    expect(await idb.getBinaryMeta("book-big")).toBeNull();
    idb.close();
  });

  it("reconciles OPFS evictions by marking status evicted while preserving IDB metadata, notes, and progress", async () => {
    const idb = await openIdbStore({ accountId: "opfs-evict", indexedDB: new IDBFactory() });
    const backend = createInMemoryOpfsBackend();
    const store = new OpfsBinaryStore({ metaStore: idb, backend });

    await idb.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: "note-keep",
        payload: { text: "Do not lose me on eviction" },
        updatedAt: "2026-01-05T00:00:00.000Z",
      },
      {
        operationId: "op-note-keep",
        entityType: "annotation",
        entityPublicId: "note-keep",
        operationType: "create",
        payload: { text: "Do not lose me on eviction" },
        createdAt: "2026-01-05T00:00:00.000Z",
      },
    );
    await idb.putEntity({
      entityType: "reading_progress",
      entityPublicId: "book-evict",
      payload: { fraction: 0.72 },
      updatedAt: "2026-01-05T00:00:00.000Z",
    });

    await store.saveBinary({ publicId: "book-evict", data: bytes("epub-data") });
    // Simulate browser OS eviction removing the underlying OPFS file
    await backend.deleteFile("books/book-evict.bin");

    const evicted = await store.reconcileEvictions();
    expect(evicted).toEqual(["book-evict"]);

    const bm = await idb.getBinaryMeta("book-evict");
    expect(bm?.status).toBe("evicted");

    // Notes, progress, and pending outbox survive eviction untouched
    expect(await idb.getEntity("annotation", "note-keep")).not.toBeNull();
    expect(await idb.getEntity("reading_progress", "book-evict")).not.toBeNull();
    expect(await idb.countPendingOutbox()).toBe(1);

    idb.close();
  });

  it("reports persistent storage grant status", async () => {
    const idb = await openIdbStore({ accountId: "opfs-persist", indexedDB: new IDBFactory() });
    const backend = createInMemoryOpfsBackend({ persistResult: true });
    const store = new OpfsBinaryStore({ metaStore: idb, backend });

    expect(await store.requestPersistentStorage()).toBe(true);
    idb.close();
  });

  it("computes identical SHA-256 hex for full buffers and subview slices", async () => {
    const full = bytes("prefix:hello-world:suffix");
    const subview = full.subarray(7, 18); // "hello-world"
    const standalone = bytes("hello-world");

    const subHash = await computeSha256Hex(subview);
    const standaloneHash = await computeSha256Hex(standalone);
    expect(subHash).toBe(standaloneHash);
    expect(subHash).toBe(createHash("sha256").update("hello-world").digest("hex"));
  });
});
