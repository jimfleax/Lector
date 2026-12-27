import { ConflictError } from "@lector/application";
import { ALPHA_POLICY_VERSION } from "@lector/domain";
import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { pingDatabase } from "./health.js";
import { computeMigrationChecksum } from "./migrations/checksum.js";
import { migration0001IdentityIndexes } from "./migrations/0001_identity_indexes.js";
import {
  externalIdentitySchema,
  migrationHistorySchema,
  migrationLockSchema,
  sessionSchema,
  userSchema,
} from "./models/index.js";
import { isDuplicateKeyError, translatePersistenceError } from "./repositories/errors.js";
import { toExternalIdentityRecord, toSessionRecord, toUserRecord } from "./repositories/mappers.js";

describe("Mongoose schema definitions & indexes", () => {
  it("defines required unique and compound indexes", () => {
    expect(userSchema.path("publicId").options.unique).toBe(true);
    expect(userSchema.path("email").options.unique).toBeFalsy();

    // Ensure no DOB or ID document fields exist on user eligibility
    const eligibilityPaths = Object.keys(
      (userSchema.path("eligibility") as unknown as { schema: { paths: Record<string, unknown> } })
        .schema.paths,
    );
    expect(eligibilityPaths.sort()).toEqual(["adultAttestedAt", "alphaPolicyVersion"]);

    const extIndexes = externalIdentitySchema.indexes();
    expect(extIndexes).toContainEqual([
      { provider: 1, providerSubject: 1 },
      expect.objectContaining({ unique: true }),
    ]);

    expect(sessionSchema.path("publicId").options.unique).toBe(true);
    expect(sessionSchema.path("tokenHash").options.unique).toBe(true);
    expect(sessionSchema.indexes()).toContainEqual([
      { userId: 1, expiresAt: 1 },
      expect.objectContaining({ name: "idx_sessions_user_expires" }),
    ]);

    expect(migrationHistorySchema.path("migrationId").options.unique).toBe(true);
    expect(migrationLockSchema.path("lockId").options.unique).toBe(true);
  });
});

describe("doc-to-domain mappers", () => {
  const now = new Date("2026-12-27T09:00:00.000Z");

  it("maps UserDoc without leaking _id or __v", () => {
    const doc = {
      _id: new Types.ObjectId(),
      __v: 0,
      publicId: "11111111-1111-4111-8111-111111111111",
      status: "active" as const,
      displayName: "Reader One",
      email: "reader@example.com",
      interests: ["sci-fi"],
      preferences: { theme: "dark" as const, privacy: { analytics: false } },
      eligibility: { adultAttestedAt: now, alphaPolicyVersion: ALPHA_POLICY_VERSION },
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
    };

    const mapped = toUserRecord(doc);
    expect(mapped).not.toHaveProperty("_id");
    expect(mapped).not.toHaveProperty("__v");
    expect(mapped.publicId).toBe(doc.publicId);
    expect(mapped.preferences).toEqual({ theme: "dark", privacy: { analytics: false } });
    expect(mapped.eligibility.alphaPolicyVersion).toBe(ALPHA_POLICY_VERSION);
    expect(mapped.createdAt).not.toBe(now);
    expect(mapped.createdAt.getTime()).toBe(now.getTime());
    expect("avatarUrl" in mapped).toBe(false);
  });

  it("maps ExternalIdentityDoc using user publicId, not ObjectId", () => {
    const mapped = toExternalIdentityRecord(
      {
        _id: new Types.ObjectId(),
        userId: new Types.ObjectId(),
        provider: "google",
        providerSubject: "google-sub-123",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      "22222222-2222-4222-8222-222222222222",
    );

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.userId).toBe("22222222-2222-4222-8222-222222222222");
    expect(mapped.provider).toBe("google");
    expect(mapped.providerSubject).toBe("google-sub-123");
    expect("displayName" in mapped).toBe(false);
  });

  it("maps SessionDoc using user publicId and omits unset optional fields", () => {
    const expiresAt = new Date("2027-01-26T09:00:00.000Z");
    const mapped = toSessionRecord(
      {
        _id: new Types.ObjectId(),
        publicId: "33333333-3333-4333-8333-333333333333",
        tokenHash: "hashed-token-value",
        userId: new Types.ObjectId(),
        platform: "web",
        sessionVersion: 2,
        issuedAt: now,
        lastUsedAt: now,
        expiresAt,
      },
      "44444444-4444-4444-8444-444444444444",
    );

    expect(mapped).not.toHaveProperty("_id");
    expect(mapped.userId).toBe("44444444-4444-4444-8444-444444444444");
    expect(mapped.sessionVersion).toBe(2);
    expect("deviceLabel" in mapped).toBe(false);
    expect("revokedAt" in mapped).toBe(false);
  });
});

describe("duplicate-key error translation", () => {
  it("translates MongoDB 11000 error to ConflictError", () => {
    const dupErr = Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
    expect(isDuplicateKeyError(dupErr)).toBe(true);
    expect(() => translatePersistenceError(dupErr, "Already exists")).toThrow(ConflictError);
  });

  it("rethrows non-duplicate errors unchanged", () => {
    const otherErr = new Error("network failure");
    expect(isDuplicateKeyError(otherErr)).toBe(false);
    expect(() => translatePersistenceError(otherErr, "Already exists")).toThrow(otherErr);
  });
});

describe("computeMigrationChecksum", () => {
  it("is deterministic and changes when source changes", () => {
    const first = computeMigrationChecksum(migration0001IdentityIndexes.checksumSource);
    const second = computeMigrationChecksum(migration0001IdentityIndexes.checksumSource);
    const altered = computeMigrationChecksum(`${migration0001IdentityIndexes.checksumSource}!`);

    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(altered).not.toBe(first);
  });
});

describe("pingDatabase", () => {
  it("returns unavailable when disconnected or db missing", async () => {
    expect(await pingDatabase(500, { readyState: 0, db: undefined })).toBe("unavailable");
    expect(await pingDatabase(500, { readyState: 1, db: undefined })).toBe("unavailable");
    expect(
      await pingDatabase(0, {
        readyState: 1,
        db: { command: vi.fn().mockResolvedValue({ ok: 1 }) },
      }),
    ).toBe("unavailable");
  });

  it("returns ok on healthy ping", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    expect(await pingDatabase(500, { readyState: 1, db: { command } })).toBe("ok");
    expect(command).toHaveBeenCalledWith({ ping: 1 }, { timeoutMS: 500 });
  });

  it("uses a 5000ms default timeout when timeoutMs is omitted", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    expect(await pingDatabase(undefined, { readyState: 1, db: { command } })).toBe("ok");
    expect(command).toHaveBeenCalledWith({ ping: 1 }, { timeoutMS: 5000 });
  });

  it("swallows errors without leaking sensitive details", async () => {
    const command = vi
      .fn()
      .mockRejectedValue(new Error("mongodb+srv://secret:pass@cluster.example.net"));
    expect(await pingDatabase(500, { readyState: 1, db: { command } })).toBe("unavailable");
  });

  it("returns unavailable when ping exceeds timeout", async () => {
    const command = vi.fn().mockReturnValue(new Promise(() => {}));
    expect(await pingDatabase(25, { readyState: 1, db: { command } })).toBe("unavailable");
  });
});
