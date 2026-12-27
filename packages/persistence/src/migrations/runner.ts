import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { isDuplicateKeyError } from "../repositories/errors.js";
import { computeMigrationChecksum } from "./checksum.js";
import { MIGRATIONS } from "./registry.js";
import type { MigrationRunOptions, MigrationRunResult, MongoDb } from "./types.js";

const DEFAULT_LOCK_ID = "schema-migrations";
const DEFAULT_LOCK_TTL_MS = 5 * 60 * 1000;

export class MigrationLockError extends Error {
  constructor(message = "Migration lock is currently held by another process") {
    super(message);
    this.name = "MigrationLockError";
  }
}

export class MigrationChecksumMismatchError extends Error {
  readonly migrationId: string;

  constructor(migrationId: string) {
    super(`Checksum mismatch for migration ${migrationId}`);
    this.name = "MigrationChecksumMismatchError";
    this.migrationId = migrationId;
  }
}

interface MigrationHistoryEntry {
  migrationId: string;
  checksum: string;
  status: "running" | "applied" | "failed";
}

async function acquireLock(
  db: MongoDb,
  lockId: string,
  ownerId: string,
  now: Date,
  ttlMs: number,
): Promise<void> {
  const locks = db.collection("migration_locks");
  await locks.createIndex({ lockId: 1 }, { unique: true, name: "lockId_1" });

  const expiresAt = new Date(now.getTime() + ttlMs);
  const reclaimed = await locks.findOneAndUpdate(
    { lockId, expiresAt: { $lte: now } },
    { $set: { ownerId, acquiredAt: now, expiresAt } },
    { returnDocument: "after" },
  );
  if (reclaimed !== null) {
    return;
  }

  try {
    await locks.insertOne({ lockId, ownerId, acquiredAt: now, expiresAt });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new MigrationLockError();
    }
    throw error;
  }
}

async function releaseLock(db: MongoDb, lockId: string, ownerId: string): Promise<void> {
  await db.collection("migration_locks").deleteOne({ lockId, ownerId });
}

export async function runMigrations(
  options: MigrationRunOptions = {},
): Promise<MigrationRunResult> {
  const db = options.db ?? mongoose.connection.db;
  if (db === undefined) {
    throw new Error("Database connection is not ready for migrations");
  }

  const migrations = options.migrations ?? MIGRATIONS;
  const operatorRef = options.operatorRef ?? "cli";
  const lockId = options.lockId ?? DEFAULT_LOCK_ID;
  const lockTtlMs = options.lockTtlMs ?? DEFAULT_LOCK_TTL_MS;
  const nowFn = options.now ?? (() => new Date());
  const ownerId = randomUUID();

  await acquireLock(db, lockId, ownerId, nowFn(), lockTtlMs);
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    const history = db.collection<MigrationHistoryEntry>("migration_history");
    await history.createIndex({ migrationId: 1 }, { unique: true, name: "migrationId_1" });

    for (const migration of migrations) {
      const checksum = computeMigrationChecksum(migration.checksumSource);
      const existing = await history.findOne({ migrationId: migration.id });

      if (existing !== null) {
        if (existing.checksum !== checksum) {
          throw new MigrationChecksumMismatchError(migration.id);
        }
        if (existing.status === "applied") {
          skipped.push(migration.id);
          continue;
        }
        await history.updateOne(
          { migrationId: migration.id },
          {
            $set: {
              startedAt: nowFn(),
              status: "running",
              operatorRef,
            },
            $unset: {
              finishedAt: "",
              errorCode: "",
            },
          },
        );
      } else {
        await history.insertOne({
          migrationId: migration.id,
          checksum,
          startedAt: nowFn(),
          status: "running",
          operatorRef,
        } as MigrationHistoryEntry);
      }

      try {
        await migration.up(db);
        await migration.verify(db);
        await history.updateOne(
          { migrationId: migration.id },
          {
            $set: {
              finishedAt: nowFn(),
              status: "applied",
            },
          },
        );
        applied.push(migration.id);
      } catch (error) {
        const errorCode = error instanceof Error ? error.name : "MigrationError";
        await history.updateOne(
          { migrationId: migration.id },
          {
            $set: {
              finishedAt: nowFn(),
              status: "failed",
              errorCode,
            },
          },
        );
        throw error;
      }
    }

    return { applied, skipped };
  } finally {
    await releaseLock(db, lockId, ownerId);
  }
}
