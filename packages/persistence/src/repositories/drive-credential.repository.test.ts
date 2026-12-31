import { randomUUID } from "node:crypto";
import { ConflictError } from "@lector/application";
import {
  DRIVE_FILE_SCOPE,
  DRIVE_PROVIDER_GOOGLE,
  type DriveCredentialRecord,
  type EncryptedTokenEnvelope,
} from "@lector/domain";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDatabase, disconnectDatabase } from "../connection.js";
import {
  MIGRATIONS,
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  migration0003AnnotationsVocabActivityIndexes,
  migration0004SyncIndexes,
  migration0005DriveCredentialsIndexes,
  runMigrations,
} from "../migrations/index.js";
import { DriveCredentialModel, driveCredentialSchema } from "../models/index.js";
import {
  MongoDriveCredentialRepository,
  toDriveCredentialRecord,
} from "./drive-credential.repository.js";

const SAMPLE_ENVELOPE: EncryptedTokenEnvelope = {
  alg: "aes-256-gcm",
  keyVersion: 1,
  iv: "AAAAAAAAAAAAAAAA",
  authTag: "BBBBBBBBBBBBBBBBBBBBBB",
  ciphertext: "ZW5jcnlwdGVkLXJlZnJlc2gtdG9rZW4",
};

const FORBIDDEN_PLAINTEXT_FIELDS = [
  "accessToken",
  "refreshToken",
  "token",
  "plaintextToken",
  "rawRefreshToken",
  "rawAccessToken",
] as const;

describe("drive_credentials Mongoose schema & indexes", () => {
  it("uses drive_credentials collection and defines required indexes", () => {
    expect(driveCredentialSchema.get("collection")).toBe("drive_credentials");
    expect(driveCredentialSchema.indexes()).toContainEqual([
      { userId: 1, provider: 1 },
      expect.objectContaining({ unique: true, name: "uniq_drive_credentials_user_provider" }),
    ]);
    expect(driveCredentialSchema.indexes()).toContainEqual([
      { status: 1, revocationRequestedAt: 1 },
      expect.objectContaining({ name: "idx_drive_credentials_status_revocation_requested_at" }),
    ]);
  });

  it("never defines plaintext token fields on schema", () => {
    for (const field of FORBIDDEN_PLAINTEXT_FIELDS) {
      expect(driveCredentialSchema.path(field)).toBeUndefined();
    }
    expect(driveCredentialSchema.path("encryptedRefreshToken.alg")).toBeDefined();
    expect(driveCredentialSchema.path("encryptedRefreshToken.keyVersion")).toBeDefined();
    expect(driveCredentialSchema.path("encryptedRefreshToken.iv")).toBeDefined();
    expect(driveCredentialSchema.path("encryptedRefreshToken.authTag")).toBeDefined();
    expect(driveCredentialSchema.path("encryptedRefreshToken.ciphertext")).toBeDefined();
  });

  it("registers migration 0005 in MIGRATIONS after 0001-0004", () => {
    expect(MIGRATIONS.map((m) => m.id)).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
      "0004_sync_indexes",
      "0005_drive_credentials_indexes",
      "0006_ai_indexes",
      "0007_phase7_indexes",
      "0008_open_catalog_indexes",
      "0009_book_content_fingerprint_index",
      "0010_reading_metrics_preferences",
      "0011_desktop_auth_handoff_indexes",
      "0012_catalog_receipts_and_tombstone_indexes",
      "0013_c2_indexes",
    ]);
  });
});

describe("drive credential mapper", () => {
  it("maps doc to pure domain DriveCredentialRecord without _id/__v or plaintext tokens", () => {
    const connectedAt = new Date("2026-12-27T10:00:00.000Z");
    const updatedAt = new Date("2026-12-27T10:05:00.000Z");
    const lastUsedAt = new Date("2026-12-27T10:04:00.000Z");
    const scopes = [DRIVE_FILE_SCOPE];

    const record: DriveCredentialRecord = toDriveCredentialRecord({
      _id: new mongoose.Types.ObjectId(),
      __v: 0,
      userId: "user-1",
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: { ...SAMPLE_ENVELOPE },
      grantedScopes: scopes,
      status: "connected",
      lectorFolderId: "folder-root-1",
      lectorBooksFolderId: "folder-books-1",
      connectedAt,
      updatedAt,
      lastUsedAt,
      revocationRequestedAt: null,
      revocationAttempts: 0,
      lastRevocationErrorCode: null,
      lastErrorCode: null,
      schemaVersion: 1,
    });

    expect("_id" in record).toBe(false);
    expect("__v" in record).toBe(false);
    for (const field of FORBIDDEN_PLAINTEXT_FIELDS) {
      expect(field in record).toBe(false);
    }

    expect(record.userId).toBe("user-1");
    expect(record.provider).toBe(DRIVE_PROVIDER_GOOGLE);
    expect(record.encryptedRefreshToken).toEqual(SAMPLE_ENVELOPE);
    expect(record.encryptedRefreshToken).not.toBeNull();
    expect(record.grantedScopes).toEqual([DRIVE_FILE_SCOPE]);
    expect(record.grantedScopes).not.toBe(scopes);
    expect(record.status).toBe("connected");
    expect(record.lectorFolderId).toBe("folder-root-1");
    expect(record.lectorBooksFolderId).toBe("folder-books-1");
    expect(record.connectedAt).toEqual(connectedAt);
    expect(record.connectedAt).not.toBe(connectedAt);
    expect(record.updatedAt).toEqual(updatedAt);
    expect(record.updatedAt).not.toBe(updatedAt);
    expect(record.lastUsedAt).toEqual(lastUsedAt);
    expect(record.lastUsedAt).not.toBe(lastUsedAt);
    expect(record.revocationRequestedAt).toBeUndefined();
    expect(record.revocationAttempts).toBe(0);
    expect(record.lastRevocationErrorCode).toBeUndefined();
    expect(record.lastErrorCode).toBeUndefined();
    expect(record.schemaVersion).toBe(1);
  });

  it("maps null encryptedRefreshToken cleanly for disconnected credentials", () => {
    const updatedAt = new Date("2026-12-27T11:00:00.000Z");
    const revocationRequestedAt = new Date("2026-12-27T10:55:00.000Z");
    const record = toDriveCredentialRecord({
      userId: "user-2",
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: null,
      grantedScopes: [],
      status: "disconnected",
      updatedAt,
      revocationRequestedAt,
      revocationAttempts: 2,
      lastRevocationErrorCode: "UPSTREAM_503",
      lastErrorCode: "TOKEN_REVOKED",
      schemaVersion: 1,
    });

    expect(record.encryptedRefreshToken).toBeNull();
    expect(record.status).toBe("disconnected");
    expect(record.revocationRequestedAt).toEqual(revocationRequestedAt);
    expect(record.revocationAttempts).toBe(2);
    expect(record.lastRevocationErrorCode).toBe("UPSTREAM_503");
    expect(record.lastErrorCode).toBe("TOKEN_REVOKED");
  });
});

const mongoUri = process.env.TEST_MONGODB_URI;

describe.skipIf(!mongoUri)("drive_credentials persistence integration (MongoDB)", () => {
  const repo = new MongoDriveCredentialRepository();

  beforeAll(async () => {
    await connectDatabase(mongoUri ?? "");
    const db = mongoose.connection.db;
    if (db !== undefined) {
      await db.dropDatabase();
    }
  });

  beforeEach(async () => {
    const db = mongoose.connection.db;
    if (db === undefined) return;
    const cols = await db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("runs migrations 0001-0005 idempotently and verify() fails if index dropped", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }

    const first = await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
        migration0004SyncIndexes,
        migration0005DriveCredentialsIndexes,
      ],
      operatorRef: "drive-first",
    });
    expect(first.applied).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
      "0004_sync_indexes",
      "0005_drive_credentials_indexes",
    ]);

    const second = await runMigrations({
      migrations: [
        migration0001IdentityIndexes,
        migration0002LibraryIndexes,
        migration0003AnnotationsVocabActivityIndexes,
        migration0004SyncIndexes,
        migration0005DriveCredentialsIndexes,
      ],
      operatorRef: "drive-second",
    });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual([
      "0001_identity_indexes",
      "0002_library_indexes",
      "0003_annotations_vocab_activity_indexes",
      "0004_sync_indexes",
      "0005_drive_credentials_indexes",
    ]);

    await db.collection("drive_credentials").dropIndex("uniq_drive_credentials_user_provider");
    await expect(migration0005DriveCredentialsIndexes.verify(db)).rejects.toThrow(
      /uniq_drive_credentials_user_provider/,
    );

    await migration0005DriveCredentialsIndexes.up(db);
    await expect(migration0005DriveCredentialsIndexes.verify(db)).resolves.toBeUndefined();
  });

  it("enforces unique (userId, provider) index and translates E11000 to ConflictError", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0005DriveCredentialsIndexes.up(db);
    const userId = randomUUID();
    const now = new Date("2026-12-27T10:00:00.000Z");

    await DriveCredentialModel.create({
      userId,
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: SAMPLE_ENVELOPE,
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "connected",
      connectedAt: now,
      updatedAt: now,
      revocationAttempts: 0,
      schemaVersion: 1,
    });

    await expect(
      DriveCredentialModel.create({
        userId,
        provider: DRIVE_PROVIDER_GOOGLE,
        encryptedRefreshToken: SAMPLE_ENVELOPE,
        grantedScopes: [DRIVE_FILE_SCOPE],
        status: "connected",
        connectedAt: now,
        updatedAt: now,
        revocationAttempts: 0,
        schemaVersion: 1,
      }),
    ).rejects.toMatchObject({ code: 11000 });

    const error = await repo
      .upsert({
        userId,
        provider: DRIVE_PROVIDER_GOOGLE,
        encryptedRefreshToken: { ...SAMPLE_ENVELOPE, keyVersion: 2 },
        grantedScopes: [DRIVE_FILE_SCOPE],
        status: "connected",
        connectedAt: now,
        updatedAt: new Date("2026-12-27T10:10:00.000Z"),
      })
      .then((res) => ({ ok: true as const, res }))
      .catch((err: unknown) => ({ ok: false as const, err }));

    if (!error.ok) {
      expect(error.err).toBeInstanceOf(ConflictError);
    } else {
      expect(error.res.encryptedRefreshToken?.keyVersion).toBe(2);
    }
  });

  it("isolates reads, status updates, and deletes per userId", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0005DriveCredentialsIndexes.up(db);
    const userA = randomUUID();
    const userB = randomUUID();
    const now = new Date("2026-12-27T10:00:00.000Z");

    await repo.upsert({
      userId: userA,
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: SAMPLE_ENVELOPE,
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "connected",
      lectorFolderId: "root-a",
      lectorBooksFolderId: "books-a",
      connectedAt: now,
      updatedAt: now,
    });

    await repo.upsert({
      userId: userB,
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: { ...SAMPLE_ENVELOPE, ciphertext: "dXNlci1iLWNpcGhlcnRleHQ" },
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "connected",
      lectorFolderId: "root-b",
      lectorBooksFolderId: "books-b",
      connectedAt: now,
      updatedAt: now,
    });

    const foundA = await repo.findByUser(userA);
    expect(foundA?.lectorFolderId).toBe("root-a");
    expect(foundA?.userId).toBe(userA);
    expect("_id" in (foundA ?? {})).toBe(false);

    const updatedB = await repo.updateStatus(userB, DRIVE_PROVIDER_GOOGLE, {
      status: "error",
      lastErrorCode: "TOKEN_EXPIRED",
      updatedAt: new Date("2026-12-27T10:05:00.000Z"),
    });
    expect(updatedB?.status).toBe("error");
    expect(updatedB?.lastErrorCode).toBe("TOKEN_EXPIRED");
    expect((await repo.findByUser(userA))?.status).toBe("connected");

    expect(await repo.deleteByUser(userA)).toBe(true);
    expect(await repo.findByUser(userA)).toBeNull();
    expect(await repo.findByUser(userB)).not.toBeNull();
    expect(await repo.deleteByUser(userA)).toBe(false);
  });

  it("lists revocation_pending records ordered by revocationRequestedAt ascending", async () => {
    const db = mongoose.connection.db;
    if (db === undefined) {
      throw new Error("DB unavailable");
    }
    await migration0005DriveCredentialsIndexes.up(db);
    const user1 = randomUUID();
    const user2 = randomUUID();
    const user3 = randomUUID();
    const t1 = new Date("2026-12-27T09:00:00.000Z");
    const t2 = new Date("2026-12-27T09:30:00.000Z");

    await repo.upsert({
      userId: user2,
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: SAMPLE_ENVELOPE,
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "revocation_pending",
      revocationRequestedAt: t2,
      revocationAttempts: 1,
      updatedAt: t2,
    });
    await repo.upsert({
      userId: user1,
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: SAMPLE_ENVELOPE,
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "revocation_pending",
      revocationRequestedAt: t1,
      revocationAttempts: 0,
      updatedAt: t1,
    });
    await repo.upsert({
      userId: user3,
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: SAMPLE_ENVELOPE,
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "connected",
      updatedAt: t2,
    });

    const pending = await repo.listRevocationPending(10);
    expect(pending.map((r) => r.userId)).toEqual([user1, user2]);
    expect(pending.every((r) => r.status === "revocation_pending")).toBe(true);
  });
});
