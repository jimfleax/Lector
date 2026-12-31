import type { PublicId, SyncConflictResolutionChoice } from "@lector/domain";
import {
  SYNC_CONFLICT_RESOLVED_TTL_MS,
  SyncConflictModel,
  type SyncConflictDoc,
  type SyncConflictEntityType,
  type SyncConflictStatus,
} from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { decodeTimestampCursor, encodeTimestampCursor } from "./phase3-mappers.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export interface SyncConflictRecord {
  readonly conflictId: string;
  readonly ownerId: PublicId;
  readonly entityType: SyncConflictEntityType;
  readonly entityPublicId: string;
  readonly status: SyncConflictStatus;
  readonly serverSnapshot: Readonly<Record<string, unknown>>;
  readonly clientPayload: Readonly<Record<string, unknown>>;
  readonly serverRevision: number;
  readonly baseRevision?: number | null;
  readonly deviceId?: string | null;
  readonly createdAt: Date;
  readonly resolvedAt?: Date | null;
  readonly resolution?: SyncConflictResolutionChoice | null;
  readonly expiresAt?: Date | null;
  readonly schemaVersion: number;
}

export interface CreateSyncConflictInput {
  readonly conflictId: string;
  readonly ownerId: PublicId;
  readonly entityType: SyncConflictEntityType;
  readonly entityPublicId: string;
  readonly serverSnapshot: Readonly<Record<string, unknown>>;
  readonly clientPayload: Readonly<Record<string, unknown>>;
  readonly serverRevision: number;
  readonly baseRevision?: number | null;
  readonly deviceId?: string | null;
  readonly createdAt: Date;
  readonly schemaVersion?: number;
}

export interface ResolveSyncConflictInput {
  readonly resolution: SyncConflictResolutionChoice;
  readonly resolvedAt: Date;
  readonly expiresAt?: Date;
}

export interface ListSyncConflictsOptions {
  readonly status?: SyncConflictStatus;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface SyncConflictPage {
  readonly items: readonly SyncConflictRecord[];
  readonly nextCursor: string | null;
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

export function toSyncConflictRecord(
  doc: Omit<SyncConflictDoc, "_id"> & { _id?: unknown },
): SyncConflictRecord {
  const record: {
    conflictId: string;
    ownerId: PublicId;
    entityType: SyncConflictEntityType;
    entityPublicId: string;
    status: SyncConflictStatus;
    serverSnapshot: Readonly<Record<string, unknown>>;
    clientPayload: Readonly<Record<string, unknown>>;
    serverRevision: number;
    baseRevision?: number | null;
    deviceId?: string | null;
    createdAt: Date;
    resolvedAt?: Date | null;
    resolution?: SyncConflictResolutionChoice | null;
    expiresAt?: Date | null;
    schemaVersion: number;
  } = {
    conflictId: doc.conflictId,
    ownerId: doc.ownerId,
    entityType: doc.entityType,
    entityPublicId: doc.entityPublicId,
    status: doc.status,
    serverSnapshot: { ...doc.serverSnapshot },
    clientPayload: { ...doc.clientPayload },
    serverRevision: doc.serverRevision,
    createdAt: new Date(doc.createdAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.baseRevision !== undefined) {
    record.baseRevision = doc.baseRevision;
  }
  if (doc.deviceId !== undefined) {
    record.deviceId = doc.deviceId;
  }
  if (doc.resolvedAt instanceof Date) {
    record.resolvedAt = new Date(doc.resolvedAt.getTime());
  } else if (doc.resolvedAt === null) {
    record.resolvedAt = null;
  }
  if (doc.resolution !== undefined) {
    record.resolution = doc.resolution;
  }
  if (doc.expiresAt instanceof Date) {
    record.expiresAt = new Date(doc.expiresAt.getTime());
  } else if (doc.expiresAt === null) {
    record.expiresAt = null;
  }
  return record;
}

export class MongoSyncConflictRepository {
  async create(input: CreateSyncConflictInput): Promise<SyncConflictRecord> {
    const payload: Record<string, unknown> = {
      conflictId: input.conflictId,
      ownerId: input.ownerId,
      entityType: input.entityType,
      entityPublicId: input.entityPublicId,
      status: "open",
      serverSnapshot: { ...input.serverSnapshot },
      clientPayload: { ...input.clientPayload },
      serverRevision: input.serverRevision,
      baseRevision: input.baseRevision ?? null,
      deviceId: input.deviceId ?? null,
      createdAt: input.createdAt,
      resolvedAt: null,
      resolution: null,
      // Explicitly null so MongoDB TTL index never expires open conflicts.
      expiresAt: null,
      schemaVersion: input.schemaVersion ?? 1,
    };

    try {
      const created = await SyncConflictModel.create(payload);
      return toSyncConflictRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "Sync conflict with this conflictId already exists");
    }
  }

  async findByConflictId(
    ownerId: PublicId,
    conflictId: string,
  ): Promise<SyncConflictRecord | null> {
    const doc = await SyncConflictModel.findOne({ ownerId, conflictId })
      .lean<SyncConflictDoc>()
      .exec();
    return doc === null ? null : toSyncConflictRecord(doc);
  }

  async listByOwner(
    ownerId: PublicId,
    options: ListSyncConflictsOptions = {},
  ): Promise<SyncConflictPage> {
    const limit = normalizeLimit(options.limit);
    const filter: Record<string, unknown> = {
      ownerId,
      status: options.status ?? "open",
    };

    if (options.cursor !== undefined) {
      const cursor = decodeTimestampCursor(options.cursor);
      filter.$or = [
        { createdAt: { $lt: cursor.timestamp } },
        { createdAt: cursor.timestamp, conflictId: { $lt: cursor.publicId } },
      ];
    }

    const docs = await SyncConflictModel.find(filter)
      .sort({ createdAt: -1, conflictId: -1 })
      .limit(limit + 1)
      .lean<SyncConflictDoc[]>()
      .exec();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const last = pageDocs[pageDocs.length - 1];

    return {
      items: pageDocs.map(toSyncConflictRecord),
      nextCursor:
        hasMore && last !== undefined
          ? encodeTimestampCursor(last.createdAt, last.conflictId)
          : null,
    };
  }

  async countOpen(ownerId: PublicId): Promise<number> {
    return SyncConflictModel.countDocuments({ ownerId, status: "open" }).exec();
  }

  async resolve(
    ownerId: PublicId,
    conflictId: string,
    input: ResolveSyncConflictInput,
  ): Promise<SyncConflictRecord | null> {
    const expiresAt =
      input.expiresAt ?? new Date(input.resolvedAt.getTime() + SYNC_CONFLICT_RESOLVED_TTL_MS);
    const updated = await SyncConflictModel.findOneAndUpdate(
      { ownerId, conflictId, status: "open" },
      {
        $set: {
          status: "resolved",
          resolution: input.resolution,
          resolvedAt: input.resolvedAt,
          expiresAt,
        },
      },
      { returnDocument: "after", runValidators: true },
    )
      .lean<SyncConflictDoc>()
      .exec();
    return updated === null ? null : toSyncConflictRecord(updated);
  }
}
