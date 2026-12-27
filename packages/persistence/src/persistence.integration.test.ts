import { randomUUID } from "node:crypto";
import { ConflictError } from "@lector/application";
import { ALPHA_POLICY_VERSION, type UserRecord } from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDatabase, disconnectDatabase } from "./connection.js";
import { pingDatabase } from "./health.js";
import {
  MigrationChecksumMismatchError,
  MigrationLockError,
  migration0001IdentityIndexes,
  runMigrations,
  type MigrationDefinition,
} from "./migrations/index.js";
import {
  MongoExternalIdentityRepository,
  MongoSessionRepository,
  MongoUserRepository,
} from "./repositories/index.js";

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("persistence integration (real MongoDB)", () => {
  const userRepo = new MongoUserRepository();
  const identityRepo = new MongoExternalIdentityRepository();
  const sessionRepo = new MongoSessionRepository();

  function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
    const now = new Date("2026-12-27T09:00:00.000Z");
    return {
      publicId: randomUUID(),
      status: "active",
      displayName: "Test User",
      email: "user@example.com",
      interests: ["fiction"],
      preferences: { theme: "light" },
      eligibility: { adultAttestedAt: now, alphaPolicyVersion: ALPHA_POLICY_VERSION },
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  beforeAll(async () => {
    await connectDatabase(mongoUri as string);
    await runMigrations({ operatorRef: "integration-test-setup" });
  });

  beforeEach(async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable in test setup");
    }
    for (const name of [
      "users",
      "external_identities",
      "sessions",
      "migration_history",
      "migration_locks",
    ]) {
      await db.collection(name).deleteMany({});
    }
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("pings live MongoDB as ok", async () => {
    expect(await pingDatabase(2000)).toBe("ok");
  });

  it("enforces unique (provider, providerSubject) and maps 11000 to ConflictError", async () => {
    const userA = await userRepo.create(makeUser());
    const userB = await userRepo.create(makeUser());
    const now = new Date();

    await identityRepo.create({
      userId: userA.publicId,
      provider: "google",
      providerSubject: "sub-unique-1",
      email: "a@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      identityRepo.create({
        userId: userB.publicId,
        provider: "google",
        providerSubject: "sub-unique-1",
        email: "b@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("creates separate users for same email with different providerSubject", async () => {
    const now = new Date();
    const userA = await userRepo.create(makeUser({ email: "shared@example.com" }));
    const userB = await userRepo.create(makeUser({ email: "shared@example.com" }));

    const idA = await identityRepo.create({
      userId: userA.publicId,
      provider: "google",
      providerSubject: "sub-a",
      email: "shared@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    const idB = await identityRepo.create({
      userId: userB.publicId,
      provider: "google",
      providerSubject: "sub-b",
      email: "shared@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });

    expect(idA.userId).not.toBe(idB.userId);
    expect(idA).not.toHaveProperty("_id");
    expect(userA).not.toHaveProperty("_id");
  });

  it("enforces cross-user update and session isolation", async () => {
    const now = new Date("2026-12-27T09:00:00.000Z");
    const later = new Date("2026-12-27T10:00:00.000Z");
    const expires = new Date("2027-01-27T09:00:00.000Z");

    const userA = await userRepo.create(makeUser({ displayName: "Alice" }));
    const userB = await userRepo.create(makeUser({ displayName: "Bob" }));

    const sessionB = await sessionRepo.create({
      publicId: randomUUID(),
      tokenHash: `hash-${randomUUID()}`,
      userId: userB.publicId,
      platform: "web",
      sessionVersion: 1,
      issuedAt: now,
      lastUsedAt: now,
      expiresAt: expires,
    });

    // User A cannot see or revoke User B's session
    expect(await sessionRepo.findByPublicId(userA.publicId, sessionB.publicId)).toBeNull();
    expect(await sessionRepo.revoke(userA.publicId, sessionB.publicId, later)).toBe(false);

    // Updating non-existent ownerId returns null and leaves User B untouched
    expect(await userRepo.update(randomUUID(), { displayName: "Mallory", updatedAt: later })).toBe(
      null,
    );
    expect((await userRepo.findByPublicId(userB.publicId))?.displayName).toBe("Bob");

    // User B session remains active
    const stillActive = await sessionRepo.findByPublicId(userB.publicId, sessionB.publicId);
    expect(stillActive?.revokedAt).toBeUndefined();
  });

  it("supports session rotation, touch, revocation, and revokeAllForUser", async () => {
    const now = new Date("2026-12-27T09:00:00.000Z");
    const touched = new Date("2026-12-27T09:10:00.000Z");
    const revoked = new Date("2026-12-27T09:20:00.000Z");
    const expires = new Date("2027-01-27T09:00:00.000Z");

    const user = await userRepo.create(makeUser());
    const s1 = await sessionRepo.create({
      publicId: randomUUID(),
      tokenHash: `hash-1-${randomUUID()}`,
      userId: user.publicId,
      platform: "web",
      sessionVersion: 1,
      issuedAt: now,
      lastUsedAt: now,
      expiresAt: expires,
    });
    const s2 = await sessionRepo.create({
      publicId: randomUUID(),
      tokenHash: `hash-2-${randomUUID()}`,
      userId: user.publicId,
      platform: "web",
      sessionVersion: 2,
      issuedAt: now,
      lastUsedAt: now,
      expiresAt: expires,
    });

    await sessionRepo.touchLastUsed(user.publicId, s1.publicId, touched);
    expect((await sessionRepo.findByTokenHash(s1.tokenHash))?.lastUsedAt.getTime()).toBe(
      touched.getTime(),
    );

    expect(await sessionRepo.revoke(user.publicId, s1.publicId, revoked)).toBe(true);
    expect((await sessionRepo.findByTokenHash(s1.tokenHash))?.revokedAt?.getTime()).toBe(
      revoked.getTime(),
    );
    expect(await sessionRepo.revoke(user.publicId, s1.publicId, revoked)).toBe(false);

    expect(await sessionRepo.revokeAllForUser(user.publicId, revoked)).toBe(1);
    expect((await sessionRepo.findByPublicId(user.publicId, s2.publicId))?.revokedAt).toBeDefined();
  });

  it("runs 0001_identity_indexes idempotently on empty DB", async () => {
    const first = await runMigrations({
      migrations: [migration0001IdentityIndexes],
      operatorRef: "test-empty",
    });
    const second = await runMigrations({
      migrations: [migration0001IdentityIndexes],
      operatorRef: "test-empty",
    });

    expect(first.applied).toEqual(["0001_identity_indexes"]);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(["0001_identity_indexes"]);

    const count = await mongoose.connection.db
      ?.collection("migration_history")
      .countDocuments({ migrationId: "0001_identity_indexes", status: "applied" });
    expect(count).toBe(1);
  });

  it("runs 0001_identity_indexes idempotently on seeded legacy user docs", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    const legacyPublicId = randomUUID();
    await db.collection("users").insertOne({
      publicId: legacyPublicId,
      status: "active",
      displayName: "Legacy Reader",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    });

    const first = await runMigrations({
      migrations: [migration0001IdentityIndexes],
      operatorRef: "test-seeded",
    });
    expect(first.applied).toEqual(["0001_identity_indexes"]);

    const upgraded = await db.collection("users").findOne({ publicId: legacyPublicId });
    expect(upgraded?.schemaVersion).toBe(1);
    expect(upgraded?.interests).toEqual([]);
    expect(upgraded?.preferences).toEqual({});
    expect(upgraded?.eligibility).toEqual({});
    expect(upgraded?.displayName).toBe("Legacy Reader");

    const second = await runMigrations({
      migrations: [migration0001IdentityIndexes],
      operatorRef: "test-seeded",
    });
    expect(second.skipped).toEqual(["0001_identity_indexes"]);
  });

  it("throws MigrationChecksumMismatchError when an applied migration changes", async () => {
    await runMigrations({
      migrations: [migration0001IdentityIndexes],
      operatorRef: "test-checksum",
    });

    const tampered: MigrationDefinition = {
      ...migration0001IdentityIndexes,
      checksumSource: `${migration0001IdentityIndexes.checksumSource}-mutated`,
    };

    await expect(
      runMigrations({ migrations: [tampered], operatorRef: "test-checksum" }),
    ).rejects.toBeInstanceOf(MigrationChecksumMismatchError);
  });

  it("blocks concurrent run with active lease lock and reclaims expired lease", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }

    const now = new Date("2026-12-27T09:00:00.000Z");
    await db.collection("migration_locks").insertOne({
      lockId: "schema-migrations",
      ownerId: "other-worker",
      acquiredAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    });

    await expect(
      runMigrations({
        migrations: [migration0001IdentityIndexes],
        now: () => now,
      }),
    ).rejects.toBeInstanceOf(MigrationLockError);

    // After lease expires, runner reclaims lock and completes
    const afterExpiry = new Date(now.getTime() + 120_000);
    const result = await runMigrations({
      migrations: [migration0001IdentityIndexes],
      now: () => afterExpiry,
    });
    expect(result.applied).toEqual(["0001_identity_indexes"]);
  });
});
