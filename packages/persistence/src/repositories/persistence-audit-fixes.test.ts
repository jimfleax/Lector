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
import {
  DELETION_STEP_LEASE_MS,
  MongoDeletionJobRepository,
} from "./deletion-job.repository.js";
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

  it("claims deletion steps atomically with $elemMatch and no $or in MongoDeletionJobRepository.claimStep", async () => {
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
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).not.toHaveProperty("$or");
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

  it("reclaims stale in_progress deletion steps in a second query without $or and rejects fresh/completed steps", async () => {
    const now = new Date("2026-12-31T01:00:00.000Z");
    const staleBefore = new Date(now.getTime() - DELETION_STEP_LEASE_MS);

    type StepState = {
      name: "sessions";
      status: "pending" | "failed" | "in_progress" | "completed";
      attempts: number;
    };
    type JobState = {
      publicId: string;
      accountId: string;
      state: "in_progress" | "pending";
      confirmDeleteManagedDriveFiles: boolean;
      steps: StepState[];
      createdAt: Date;
      updatedAt: Date;
    };

    const evaluateFilter = (doc: JobState, filter: Record<string, unknown>): boolean => {
      // MongoDB rejects positional `$` updates combined with top-level `$or`.
      if ("$or" in filter) {
        throw new Error("Unexpected $or in claimStep filter");
      }
      if (doc.publicId !== filter.publicId) return false;
      if (filter.updatedAt !== undefined) {
        const lte = (filter.updatedAt as { $lte: Date }).$lte;
        if (doc.updatedAt.getTime() > lte.getTime()) return false;
      }
      const elemMatch = (filter.steps as { $elemMatch: { name: string; status: unknown } })
        .$elemMatch;
      return doc.steps.some((step) => {
        if (step.name !== elemMatch.name) return false;
        if (typeof elemMatch.status === "string") {
          return step.status === elemMatch.status;
        }
        const inList = (elemMatch.status as { $in: string[] }).$in;
        return inList.includes(step.status);
      });
    };

    const makeJob = (status: StepState["status"], updatedAt: Date): JobState => ({
      publicId: "del-1",
      accountId: "u1",
      state: status === "in_progress" ? "in_progress" : "pending",
      confirmDeleteManagedDriveFiles: false,
      steps: [{ name: "sessions", status, attempts: status === "pending" ? 0 : 1 }],
      createdAt: new Date(now.getTime() - 60 * 60 * 1000),
      updatedAt,
    });

    let storedJob = makeJob("in_progress", new Date(staleBefore.getTime() - 1000));
    const spy = vi.spyOn(DeletionJobModel, "findOneAndUpdate").mockImplementation(((
      filter: Record<string, unknown>,
      update: { $set: { updatedAt: Date }; $inc: { "steps.$.attempts": number } },
    ) => ({
      lean: () => ({
        exec: async () => {
          if (!evaluateFilter(storedJob, filter)) return null;
          storedJob = {
            ...storedJob,
            state: "in_progress",
            updatedAt: update.$set.updatedAt,
            steps: storedJob.steps.map((s) => ({
              ...s,
              status: "in_progress",
              attempts: s.attempts + update.$inc["steps.$.attempts"],
            })),
          };
          return storedJob;
        },
      }),
    })) as never);

    const repo = new MongoDeletionJobRepository();

    // Crashed in_progress step older than lease expiry: 1st query misses, 2nd query reclaims.
    const reclaimed = await repo.claimStep("del-1", "sessions", ["pending", "failed"], now);
    expect(reclaimed?.steps[0]?.status).toBe("in_progress");
    expect(reclaimed?.steps[0]?.attempts).toBe(2);
    expect(reclaimed?.updatedAt).toEqual(now);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0]?.[0]).not.toHaveProperty("$or");
    expect(spy.mock.calls[1]?.[0]).not.toHaveProperty("$or");
    expect(spy.mock.calls[1]?.[0]).toEqual({
      publicId: "del-1",
      updatedAt: { $lte: staleBefore },
      steps: { $elemMatch: { name: "sessions", status: "in_progress" } },
    });
    expect(spy.mock.calls[1]?.[1]).toEqual(spy.mock.calls[0]?.[1]);

    // Fresh in_progress step (updatedAt > staleBefore) returns null after 2 calls.
    spy.mockClear();
    storedJob = makeJob("in_progress", new Date(staleBefore.getTime() + 1000));
    const rejectedFresh = await repo.claimStep("del-1", "sessions", ["pending", "failed"], now);
    expect(rejectedFresh).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(storedJob.steps[0]?.attempts).toBe(1);

    // Explicit staleBefore cutoff allows reclaiming at exact boundary (updatedAt <= staleBefore).
    spy.mockClear();
    const customCutoff = new Date(now.getTime() - 60_000);
    storedJob = makeJob("in_progress", customCutoff);
    const reclaimedCustom = await repo.claimStep(
      "del-1",
      "sessions",
      ["pending", "failed"],
      now,
      customCutoff,
    );
    expect(reclaimedCustom?.steps[0]?.attempts).toBe(2);
    expect(reclaimedCustom?.updatedAt).toEqual(now);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]?.[0]).toEqual({
      publicId: "del-1",
      updatedAt: { $lte: customCutoff },
      steps: { $elemMatch: { name: "sessions", status: "in_progress" } },
    });

    // Completed step is never reclaimed even when stale.
    spy.mockClear();
    storedJob = makeJob("completed", new Date(staleBefore.getTime() - 60_000));
    expect(await repo.claimStep("del-1", "sessions", ["pending", "failed"], now)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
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
