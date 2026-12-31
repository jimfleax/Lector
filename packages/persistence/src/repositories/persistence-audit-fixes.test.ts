import { DRIVE_PROVIDER_GOOGLE } from "@lector/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migration0011DesktopAuthHandoffIndexes } from "../migrations/0011_desktop_auth_handoff_indexes.js";
import type { MongoDb } from "../migrations/types.js";
import {
  AiUsageModel,
  BookModel,
  CatalogImportReceiptModel,
  catalogImportReceiptSchema,
  DeletionJobModel,
  DriveCredentialModel,
  UserModel,
} from "../models/index.js";
import { MongoAiUsageRepository } from "./ai-usage.repository.js";
import { MongoBookRepository } from "./book.repository.js";
import { MongoDeletionJobRepository } from "./deletion-job.repository.js";
import { MongoDriveCredentialRepository } from "./drive-credential.repository.js";
import { MongoUserRepository } from "./user.repository.js";

describe("persistence audit fixes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retries tryReserveQuota once without upsert after E11000 first-write race", async () => {
    const expiresAt = new Date("2027-01-02T00:00:00.000Z");
    const created = {
      bucketKey: "user:u1:day:2026-12-31:task:define",
      requestCount: 2,
      tokenCount: 0,
      cacheHitCount: 0,
      expiresAt,
    };
    const findOneAndUpdate = vi
      .spyOn(AiUsageModel, "findOneAndUpdate")
      .mockReturnValueOnce({
        lean: () => ({ exec: () => Promise.reject({ code: 11000 }) }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({ exec: () => Promise.resolve(created) }),
      } as never);

    const repo = new MongoAiUsageRepository();
    const res = await repo.tryReserveQuota({
      bucketKey: created.bucketKey,
      maxRequests: 10,
      expiresAt,
    });

    expect(res?.requestCount).toBe(2);
    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(findOneAndUpdate.mock.calls[0]?.[2]).toMatchObject({ upsert: true });
    expect(findOneAndUpdate.mock.calls[1]?.[2]).toMatchObject({ upsert: false });
  });

  it("returns null from tryReserveQuota when retry finds bucket at cap", async () => {
    const expiresAt = new Date("2027-01-02T00:00:00.000Z");
    vi.spyOn(AiUsageModel, "findOneAndUpdate")
      .mockReturnValueOnce({
        lean: () => ({ exec: () => Promise.reject({ code: 11000 }) }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({ exec: () => Promise.resolve(null) }),
      } as never);

    const repo = new MongoAiUsageRepository();
    const res = await repo.tryReserveQuota({
      bucketKey: "user:u1:day:2026-12-31:task:define",
      maxRequests: 1,
      expiresAt,
    });
    expect(res).toBeNull();
  });

  it("updates Drive credential folders, lastUsedAt, and revocationAttempts atomically without clobbering status", async () => {
    const now = new Date("2026-12-31T00:00:00.000Z");
    const mockDoc = {
      userId: "u1",
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: null,
      grantedScopes: [],
      status: "revocation_pending",
      revocationAttempts: 2,
      updatedAt: now,
      schemaVersion: 1,
    };
    const findOneAndUpdate = vi.spyOn(DriveCredentialModel, "findOneAndUpdate").mockReturnValue({
      lean: () => ({ exec: () => Promise.resolve(mockDoc) }),
    } as never);
    const updateOne = vi
      .spyOn(DriveCredentialModel, "updateOne")
      .mockReturnValue({ exec: () => Promise.resolve({ modifiedCount: 1 }) } as never);

    const repo = new MongoDriveCredentialRepository();

    await repo.updateFolders("u1", DRIVE_PROVIDER_GOOGLE, {
      lectorFolderId: "root-id",
      lectorBooksFolderId: "books-id",
      updatedAt: now,
    });
    expect(findOneAndUpdate.mock.calls[0]?.[0]).toEqual({
      userId: "u1",
      provider: DRIVE_PROVIDER_GOOGLE,
      status: "connected",
    });
    expect(findOneAndUpdate.mock.calls[0]?.[1]).toEqual({
      $set: {
        lectorFolderId: "root-id",
        lectorBooksFolderId: "books-id",
        updatedAt: now,
      },
    });

    await repo.touchLastUsed("u1", DRIVE_PROVIDER_GOOGLE, now);
    expect(updateOne).toHaveBeenCalledWith(
      { userId: "u1", provider: DRIVE_PROVIDER_GOOGLE },
      { $set: { lastUsedAt: now, updatedAt: now } },
    );

    const inc = await repo.incrementRevocationAttempt("u1", DRIVE_PROVIDER_GOOGLE, now, "NET_ERR");
    expect(inc?.revocationAttempts).toBe(2);
    expect(findOneAndUpdate.mock.calls[1]?.[0]).toEqual({
      userId: "u1",
      provider: DRIVE_PROVIDER_GOOGLE,
      status: "revocation_pending",
    });
    expect(findOneAndUpdate.mock.calls[1]?.[1]).toEqual({
      $inc: { revocationAttempts: 1 },
      $set: {
        lastRevocationErrorCode: "NET_ERR",
        updatedAt: now,
      },
    });
  });

  it("excludes soft-deleted books in MongoBookRepository.update", async () => {
    const spy = vi.spyOn(BookModel, "findOneAndUpdate").mockReturnValue({
      lean: () => ({ exec: () => Promise.resolve(null) }),
    } as never);

    const repo = new MongoBookRepository();
    await repo.update("u1", "b1", { title: "New", updatedAt: new Date() });

    expect(spy.mock.calls[0]?.[0]).toEqual({
      ownerId: "u1",
      publicId: "b1",
      $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
    });
  });

  it("creates and verifies desktop_auth_handoffs indexes in migration 0011", async () => {
    const created: Array<{ key: Record<string, unknown>; opts: Record<string, unknown> }> = [];
    const db = {
      collection: () => ({
        createIndex: async (key: Record<string, unknown>, opts: Record<string, unknown>) => {
          created.push({ key, opts });
          return opts.name;
        },
        indexes: async () => created.map((c) => ({ key: c.key, ...c.opts })),
      }),
    } as unknown as MongoDb;

    await expect(migration0011DesktopAuthHandoffIndexes.verify(db)).rejects.toThrow(/codeHash_1/);
    await migration0011DesktopAuthHandoffIndexes.up(db);
    await expect(migration0011DesktopAuthHandoffIndexes.verify(db)).resolves.toBeUndefined();
    expect(created).toHaveLength(3);
  });

  it("defines catalog_import_receipts schema with no TTL, unique owner+operationId, and 200+ char catalogId", () => {
    expect(catalogImportReceiptSchema.get("collection")).toBe("catalog_import_receipts");
    expect(catalogImportReceiptSchema.get("timestamps")).toBe(true);

    const indexes = catalogImportReceiptSchema.indexes();
    expect(indexes).toContainEqual([
      { ownerId: 1, operationId: 1 },
      expect.objectContaining({
        unique: true,
        name: "uniq_catalog_import_receipts_owner_operation_id",
      }),
    ]);
    // No TTL index allowed on catalog_import_receipts (idempotency must not expire).
    expect(indexes.some(([, opts]) => "expireAfterSeconds" in (opts ?? {}))).toBe(false);

    const longCatalogId = `gutenberg:${"a".repeat(190)}`;
    expect(longCatalogId.length).toBe(200);
    const valid = new CatalogImportReceiptModel({
      ownerId: "user-1",
      operationId: "op-1",
      catalogId: longCatalogId,
      sha256: "deadbeef",
      bookPublicId: "book-1",
      status: "applied",
    });
    expect(valid.validateSync()).toBeUndefined();

    const missingSha = new CatalogImportReceiptModel({
      ownerId: "user-1",
      operationId: "op-2",
      bookPublicId: "book-1",
    });
    expect(missingSha.validateSync()?.errors.sha256).toBeDefined();
  });

  it("reserves AI tokens atomically with E11000 retry and releases quota safely without going negative", async () => {
    const expiresAt = new Date("2027-01-02T00:00:00.000Z");
    const updatedTokens = {
      bucketKey: "user:u1:day:2026-12-31:tokens",
      requestCount: 0,
      tokenCount: 500,
      cacheHitCount: 0,
      expiresAt,
    };
    const findOneAndUpdate = vi
      .spyOn(AiUsageModel, "findOneAndUpdate")
      .mockReturnValueOnce({
        lean: () => ({ exec: () => Promise.reject({ code: 11000 }) }),
      } as never)
      .mockReturnValueOnce({
        lean: () => ({ exec: () => Promise.resolve(updatedTokens) }),
      } as never);

    const repo = new MongoAiUsageRepository();
    const res = await repo.tryReserveTokens({
      bucketKey: updatedTokens.bucketKey,
      tokenIncrement: 500,
      maxTokens: 1000,
      expiresAt,
    });
    expect(res?.tokenCount).toBe(500);
    expect(findOneAndUpdate.mock.calls[0]?.[0]).toEqual({
      bucketKey: updatedTokens.bucketKey,
      tokenCount: { $lte: 500 },
    });
    expect(findOneAndUpdate.mock.calls[0]?.[2]).toMatchObject({ upsert: true });
    expect(findOneAndUpdate.mock.calls[1]?.[2]).toMatchObject({ upsert: false });

    // Oversized increment short-circuits without hitting Mongo.
    expect(
      await repo.tryReserveTokens({
        bucketKey: updatedTokens.bucketKey,
        tokenIncrement: 2000,
        maxTokens: 1000,
        expiresAt,
      }),
    ).toBeNull();
    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);

    findOneAndUpdate.mockReturnValueOnce({
      lean: () => ({ exec: () => Promise.resolve({ ...updatedTokens, tokenCount: 300 }) }),
    } as never);
    const released = await repo.releaseQuota({
      bucketKey: updatedTokens.bucketKey,
      tokenDelta: 200,
    });
    expect(released?.tokenCount).toBe(300);
    expect(findOneAndUpdate.mock.calls[2]?.[0]).toEqual({
      bucketKey: updatedTokens.bucketKey,
      tokenCount: { $gte: 200 },
    });
    expect(findOneAndUpdate.mock.calls[2]?.[1]).toEqual({
      $inc: { tokenCount: -200 },
    });
    expect(findOneAndUpdate.mock.calls[2]?.[2]).toMatchObject({ upsert: false });
  });

  it("claims deletion steps atomically with $elemMatch in MongoDeletionJobRepository.claimStep", async () => {
    const now = new Date("2026-12-31T00:00:00.000Z");
    const returnedDoc = {
      publicId: "del-1",
      accountId: "u1",
      state: "in_progress" as const,
      confirmDeleteManagedDriveFiles: false,
      steps: [{ name: "sessions" as const, status: "in_progress" as const, attempts: 1 }],
      createdAt: now,
      updatedAt: now,
    };
    const spy = vi.spyOn(DeletionJobModel, "findOneAndUpdate").mockReturnValue({
      lean: () => ({ exec: () => Promise.resolve(returnedDoc) }),
    } as never);

    const repo = new MongoDeletionJobRepository();
    const empty = await repo.claimStep("del-1", "sessions", [], now);
    expect(empty).toBeNull();
    expect(spy).not.toHaveBeenCalled();

    const claimed = await repo.claimStep("del-1", "sessions", ["pending", "failed"], now);
    expect(claimed?.steps[0]?.status).toBe("in_progress");
    expect(claimed?.steps[0]?.attempts).toBe(1);
    expect(spy.mock.calls[0]?.[0]).toEqual({
      publicId: "del-1",
      steps: { $elemMatch: { name: "sessions", status: { $in: ["pending", "failed"] } } },
    });
    expect(spy.mock.calls[0]?.[1]).toEqual({
      $set: {
        "steps.$.status": "in_progress",
        state: "in_progress",
        updatedAt: now,
      },
      $inc: { "steps.$.attempts": 1 },
      $unset: { "steps.$.lastErrorCode": 1 },
    });
  });

  it("uses dot-notation $set for individual preferences.privacy keys and supports delete in MongoUserRepository", async () => {
    const now = new Date("2026-12-31T00:00:00.000Z");
    const findSpy = vi.spyOn(UserModel, "findOneAndUpdate").mockReturnValue({
      lean: () => ({ exec: () => Promise.resolve(null) }),
    } as never);
    const deleteSpy = vi.spyOn(UserModel, "deleteOne").mockReturnValue({
      exec: () => Promise.resolve({ deletedCount: 1 }),
    } as never);

    const repo = new MongoUserRepository();
    await repo.update("u1", {
      preferences: {
        theme: "dark",
        privacy: {
          includeAiHistoryInExport: true,
          "bad.key": true,
          $invalid: true,
        },
      },
      updatedAt: now,
    });

    expect(findSpy.mock.calls[0]?.[1]).toEqual({
      $set: {
        updatedAt: now,
        "preferences.theme": "dark",
        "preferences.privacy.includeAiHistoryInExport": true,
      },
    });

    await expect(repo.delete("u1")).resolves.toBe(true);
    expect(deleteSpy).toHaveBeenCalledWith({ publicId: "u1" });
  });
});
