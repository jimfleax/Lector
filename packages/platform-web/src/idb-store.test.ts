import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { deleteAccountDatabase, getAccountDatabaseName, openIdbStore } from "./idb-store.js";

function createTestFactory(): IDBFactory {
  return new IDBFactory();
}

describe("IdbStore (per-account IndexedDB + atomic entity/outbox tx)", () => {
  it("scopes database names strictly per account", () => {
    expect(getAccountDatabaseName("acct-a")).toBe("lector_v1_acct-a");
    expect(getAccountDatabaseName("acct/b@example.com")).toBe(
      `lector_v1_${encodeURIComponent("acct/b@example.com")}`,
    );
    expect(() => getAccountDatabaseName("")).toThrow();
    expect(() => getAccountDatabaseName("   ")).toThrow();
  });

  it("commits entity write, outbox insert, and monotonic sequence bump atomically", async () => {
    const factory = createTestFactory();
    const store = await openIdbStore({
      accountId: "user-1",
      indexedDB: factory,
      deviceIdFactory: () => "dev-1",
    });

    const first = await store.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: "note-1",
        payload: { text: "First note", bookId: "book-1" },
        updatedAt: "2026-01-01T00:00:00.000Z",
        revision: 1,
      },
      {
        operationId: "op-1",
        entityType: "annotation",
        entityPublicId: "note-1",
        operationType: "create",
        payload: { text: "First note", bookId: "book-1" },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    );

    expect(first.sequence).toBe(1);
    expect(first.operation.deviceId).toBe("dev-1");
    expect(first.operation.status).toBe("pending");
    expect(first.operation.retryCount).toBe(0);

    const second = await store.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: "note-2",
        payload: { text: "Second note", bookId: "book-1" },
        updatedAt: "2026-01-01T00:01:00.000Z",
        revision: 1,
      },
      {
        operationId: "op-2",
        entityType: "annotation",
        entityPublicId: "note-2",
        operationType: "create",
        payload: { text: "Second note", bookId: "book-1" },
        createdAt: "2026-01-01T00:01:00.000Z",
      },
    );

    expect(second.sequence).toBe(2);
    const meta = await store.getSyncMeta();
    expect(meta.lastSequence).toBe(2);
    expect(meta.deviceId).toBe("dev-1");
    expect(await store.countPendingOutbox()).toBe(2);

    store.close();
  });

  it("rolls back entity, outbox, and sequence bump when transaction fails", async () => {
    const factory = createTestFactory();
    const store = await openIdbStore({
      accountId: "user-rollback",
      indexedDB: factory,
      deviceIdFactory: () => "dev-rb",
    });

    await store.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: "note-ok",
        payload: { text: "initial" },
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        operationId: "op-duplicate",
        entityType: "annotation",
        entityPublicId: "note-ok",
        operationType: "create",
        payload: { text: "initial" },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    );

    // Force an outbox ConstraintError by reusing operationId = "op-duplicate"
    // while writing a brand-new entity "note-should-rollback".
    await expect(
      store.writeEntityAndEnqueue(
        {
          entityType: "annotation",
          entityPublicId: "note-should-rollback",
          payload: { text: "must not exist" },
          updatedAt: "2026-01-01T00:02:00.000Z",
        },
        {
          operationId: "op-duplicate",
          entityType: "annotation",
          entityPublicId: "note-should-rollback",
          operationType: "create",
          payload: { text: "must not exist" },
          createdAt: "2026-01-01T00:02:00.000Z",
        },
      ),
    ).rejects.toThrow();

    expect(await store.getEntity("annotation", "note-should-rollback")).toBeNull();
    const meta = await store.getSyncMeta();
    expect(meta.lastSequence).toBe(1);
    const outbox = await store.listOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.entityPublicId).toBe("note-ok");

    store.close();
  });

  it("persists offline notes, outbox ops, and pull cursor across forced close and reopen", async () => {
    const factory = createTestFactory();
    const store1 = await openIdbStore({
      accountId: "user-persist",
      indexedDB: factory,
      deviceIdFactory: () => "dev-p",
    });

    await store1.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: "hl-99",
        payload: { quote: "Offline survival" },
        updatedAt: "2026-01-02T00:00:00.000Z",
        revision: 1,
      },
      {
        operationId: "op-99",
        entityType: "annotation",
        entityPublicId: "hl-99",
        operationType: "create",
        payload: { quote: "Offline survival" },
        createdAt: "2026-01-02T00:00:00.000Z",
      },
    );
    await store1.setCursor("cursor-abc", "2026-01-02T00:05:00.000Z");
    store1.close();

    // Reopen fresh handle simulating browser restart
    const store2 = await openIdbStore({
      accountId: "user-persist",
      indexedDB: factory,
      deviceIdFactory: () => "dev-should-not-override",
    });

    const entity = await store2.getEntity<{ quote: string }>("annotation", "hl-99");
    expect(entity?.payload.quote).toBe("Offline survival");

    const ops = await store2.listOutbox("pending");
    expect(ops).toHaveLength(1);
    expect(ops[0]?.operationId).toBe("op-99");
    expect(ops[0]?.sequence).toBe(1);

    const meta = await store2.getSyncMeta();
    expect(meta.deviceId).toBe("dev-p");
    expect(meta.cursor).toBe("cursor-abc");
    expect(meta.lastSequence).toBe(1);
    expect(meta.lastSyncAt).toBe("2026-01-02T00:05:00.000Z");

    store2.close();
  });

  it("isolates Account A and Account B completely", async () => {
    const factory = createTestFactory();
    const storeA = await openIdbStore({
      accountId: "account-A",
      indexedDB: factory,
      deviceIdFactory: () => "dev-A",
    });
    await storeA.writeEntityAndEnqueue(
      {
        entityType: "annotation",
        entityPublicId: "secret-note-a",
        payload: { text: "Private A" },
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
      {
        operationId: "op-a-1",
        entityType: "annotation",
        entityPublicId: "secret-note-a",
        operationType: "create",
        payload: { text: "Private A" },
        createdAt: "2026-01-03T00:00:00.000Z",
      },
    );
    storeA.close();

    const storeB = await openIdbStore({
      accountId: "account-B",
      indexedDB: factory,
      deviceIdFactory: () => "dev-B",
    });
    expect(await storeB.listOutbox()).toHaveLength(0);
    expect(await storeB.getEntity("annotation", "secret-note-a")).toBeNull();
    expect((await storeB.getSyncMeta()).lastSequence).toBe(0);
    storeB.close();

    // Reopening Account A still has its pending op intact
    const storeA2 = await openIdbStore({
      accountId: "account-A",
      indexedDB: factory,
    });
    expect(await storeA2.countPendingOutbox()).toBe(1);
    storeA2.close();

    // Deleting Account B does not affect Account A
    await deleteAccountDatabase("account-B", factory);
    const storeA3 = await openIdbStore({
      accountId: "account-A",
      indexedDB: factory,
    });
    expect(await storeA3.getEntity("annotation", "secret-note-a")).not.toBeNull();
    storeA3.close();
  });

  it("updates outbox status and manages binary_meta without raw local paths", async () => {
    const factory = createTestFactory();
    const store = await openIdbStore({
      accountId: "user-meta",
      indexedDB: factory,
    });

    await store.writeEntityAndEnqueue(
      {
        entityType: "reading_progress",
        entityPublicId: "book-1",
        payload: { fraction: 0.4 },
        updatedAt: "2026-01-04T00:00:00.000Z",
      },
      {
        operationId: "op-prog-1",
        entityType: "reading_progress",
        entityPublicId: "book-1",
        operationType: "update",
        payload: { fraction: 0.4 },
        createdAt: "2026-01-04T00:00:00.000Z",
      },
    );

    const updated = await store.updateOutboxOp("op-prog-1", {
      status: "in_flight",
      lastAttemptAt: "2026-01-04T00:01:00.000Z",
    });
    expect(updated.status).toBe("in_flight");
    expect(await store.listOutbox("pending")).toHaveLength(0);
    expect(await store.listOutbox("in_flight")).toHaveLength(1);

    await store.putBinaryMeta({
      publicId: "book-1",
      status: "downloaded",
      sha256: "abc123",
      sizeBytes: 42,
      updatedAt: "2026-01-04T00:02:00.000Z",
    });
    const bm = await store.getBinaryMeta("book-1");
    expect(bm?.status).toBe("downloaded");
    expect(bm?.sha256).toBe("abc123");

    store.close();
  });
});
