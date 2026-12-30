import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http.js";
import { createFakeStore } from "./__test-utils__/fake-store.js";
import {
  applyNullableField,
  createOfflineAdapter,
  isOfflineOrNetworkError,
  mergeNullableFields,
  stripNullish,
} from "./offline-adapter.js";

const ISO_NOW = "2026-12-29T10:00:00.000Z";

describe("offline-adapter core helpers", () => {
  it("classifies network errors vs HTTP ApiError, AbortError, and ZodError accurately", () => {
    expect(isOfflineOrNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isOfflineOrNetworkError(new ApiError(400, "VALIDATION_ERROR", "Bad"))).toBe(false);
    expect(isOfflineOrNetworkError(new ApiError(503, "CONFIG_UNAVAILABLE", "No DB"))).toBe(false);
    expect(isOfflineOrNetworkError(new Error("other"), () => false)).toBe(false);
    expect(isOfflineOrNetworkError(new Error("other"), () => true)).toBe(true);
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    expect(isOfflineOrNetworkError(abortErr, () => true)).toBe(false);
    const zodErr = new Error("Invalid payload");
    zodErr.name = "ZodError";
    expect(isOfflineOrNetworkError(zodErr, () => true)).toBe(false);
  });

  it("strips nullish fields and applies nullable field updates/deletions", () => {
    expect(stripNullish({ a: 1, b: null, c: undefined, d: "ok", e: false })).toEqual({
      a: 1,
      d: "ok",
      e: false,
    });

    const obj: Record<string, unknown> = { a: "keep", b: "remove" };
    applyNullableField(obj, "a", undefined);
    applyNullableField(obj, "b", null);
    applyNullableField(obj, "c", "add");
    expect(obj).toEqual({ a: "keep", c: "add" });

    expect(
      mergeNullableFields<{ a: string; b?: string; c?: string }>(
        { a: "keep", b: "remove" },
        { a: undefined, b: null, c: "add" },
      ),
    ).toEqual({ a: "keep", c: "add" });
  });
});

describe("createOfflineAdapter", () => {
  it("caches online reads and falls back to local store when offline or network fails", async () => {
    const store = createFakeStore();
    let offline = false;
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-1",
      isOffline: () => offline,
    });

    const item = { publicId: "b-1", title: "Dune", updatedAt: ISO_NOW };
    const online = await adapter.readWithFallback({
      remoteCall: async () => item,
      onOnlineResult: async (res) => {
        if (res) {
          await adapter.cacheEntities("book", [
            { publicId: res.publicId, payload: res, updatedAt: res.updatedAt },
          ]);
        }
      },
      readLocal: async () => (await adapter.getCached<typeof item>("book", "b-1"))?.payload ?? null,
    });
    expect(online).toEqual(item);

    offline = true;
    const local = await adapter.readWithFallback({
      remoteCall: async () => {
        throw new Error("should not call remote when offline");
      },
      readLocal: async () => (await adapter.getCached<typeof item>("book", "b-1"))?.payload ?? null,
    });
    expect(local).toEqual(item);
  });

  it("queues writes atomically offline, propagates ApiError, and invokes onEnqueued", async () => {
    const store = createFakeStore();
    const onEnqueued = vi.fn();
    let offline = true;
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-write-1",
      isOffline: () => offline,
    });

    const saved = await adapter.writeWithQueue({
      entityType: "collection",
      entityPublicId: "col-1",
      operationType: "create",
      remoteCall: async () => {
        throw new TypeError("offline");
      },
      buildLocal: () => ({
        payload: { publicId: "col-1", name: "Sci-Fi", updatedAt: ISO_NOW },
        updatedAt: ISO_NOW,
        revision: 1,
        opPayload: { name: "Sci-Fi" },
      }),
    });

    expect(saved).toEqual({ publicId: "col-1", name: "Sci-Fi", updatedAt: ISO_NOW });
    expect(store.outbox).toHaveLength(1);
    expect(store.outbox[0]).toMatchObject({
      operationId: "op-write-1",
      entityType: "collection",
      entityPublicId: "col-1",
      operationType: "create",
      payload: { name: "Sci-Fi" },
    });
    expect(onEnqueued).toHaveBeenCalledTimes(1);

    offline = false;
    await expect(
      adapter.writeWithQueue({
        entityType: "collection",
        entityPublicId: "col-1",
        operationType: "update",
        remoteCall: async () => {
          throw new ApiError(403, "CSRF_REJECTED", "CSRF failed");
        },
        buildLocal: () => ({
          payload: { publicId: "col-1", name: "Nope", updatedAt: ISO_NOW },
          updatedAt: ISO_NOW,
          revision: 2,
          opPayload: { name: "Nope" },
        }),
      }),
    ).rejects.toThrow("CSRF failed");
    expect(store.outbox).toHaveLength(1);
  });

  it("queues deletes atomically offline and removes cache on online delete", async () => {
    const store = createFakeStore();
    const onEnqueued = vi.fn();
    let offline = true;
    const adapter = createOfflineAdapter({
      getStore: async () => store,
      onEnqueued,
      now: () => new Date(ISO_NOW),
      generateId: () => "op-del-1",
      isOffline: () => offline,
    });

    await adapter.cacheEntities("collection", [
      { publicId: "col-1", payload: { publicId: "col-1", name: "Temp" }, updatedAt: ISO_NOW },
    ]);

    const tombstone = await adapter.deleteWithQueue({
      entityType: "collection",
      entityPublicId: "col-1",
      remoteCall: async () => ({ deleted: true }),
      buildLocal: ({ nowIso, existing }) => ({
        payload: { ...(existing?.payload as object), deletedAt: nowIso },
        updatedAt: nowIso,
        revision: 2,
        deletedAt: nowIso,
        result: { deleted: true },
      }),
    });

    expect(tombstone).toEqual({ deleted: true });
    expect(store.outbox[0]).toMatchObject({
      entityType: "collection",
      entityPublicId: "col-1",
      operationType: "delete",
      payload: {},
    });
    expect(onEnqueued).toHaveBeenCalledTimes(1);

    offline = false;
    await adapter.deleteWithQueue({
      entityType: "collection",
      entityPublicId: "col-1",
      remoteCall: async () => undefined,
      buildLocal: () => ({
        payload: {},
        updatedAt: ISO_NOW,
        deletedAt: ISO_NOW,
        result: undefined,
      }),
    });
    expect(await adapter.getCached("collection", "col-1")).toBeNull();
  });
});
