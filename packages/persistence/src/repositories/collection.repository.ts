import {
  type CollectionRepository,
  type CollectionUpdatePatch,
  type CursorPage,
  type ListCollectionsOptions,
  ValidationError,
} from "@lector/application";
import type { CollectionRecord, PublicId } from "@lector/domain";
import { CollectionMembershipModel, CollectionModel, type CollectionDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { decodeCursor, encodeCursor, toCollectionRecord } from "./library-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
export const DEFAULT_COLLECTION_TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const DEFAULT_PURGE_LIMIT = 100;
const MAX_PURGE_LIMIT = 500;
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

export interface PurgeExpiredDeletedCollectionsResult {
  readonly purgedCollections: number;
  readonly purgedMemberships: number;
}

function normalizePurgeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_PURGE_LIMIT;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_PURGE_LIMIT);
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

export class MongoCollectionRepository implements CollectionRepository {
  async listByOwner(
    ownerId: PublicId,
    options: ListCollectionsOptions = {},
  ): Promise<CursorPage<CollectionRecord>> {
    const limit = normalizeLimit(options.limit);
    const filter: Record<string, unknown> = { ownerId };
    const andClauses: unknown[] = [NOT_DELETED_FILTER];

    if (options.cursor !== undefined) {
      const cursor = decodeCursor(options.cursor);
      andClauses.push({
        $or: [
          { updatedAt: { $lt: cursor.updatedAt } },
          { updatedAt: cursor.updatedAt, publicId: { $lt: cursor.publicId } },
        ],
      });
    }
    filter.$and = andClauses;

    const docs = await CollectionModel.find(filter)
      .sort({ updatedAt: -1, publicId: -1 })
      .limit(limit + 1)
      .lean<CollectionDoc[]>()
      .exec();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const last = pageDocs[pageDocs.length - 1];

    return {
      items: pageDocs.map(toCollectionRecord),
      nextCursor:
        hasMore && last !== undefined ? encodeCursor(last.updatedAt, last.publicId) : null,
    };
  }

  async findByPublicId(
    ownerId: PublicId,
    collectionId: PublicId,
  ): Promise<CollectionRecord | null> {
    const doc = await CollectionModel.findOne({
      ownerId,
      publicId: collectionId,
      ...NOT_DELETED_FILTER,
    })
      .lean<CollectionDoc>()
      .exec();
    return doc === null ? null : toCollectionRecord(doc);
  }

  async create(collection: CollectionRecord): Promise<CollectionRecord> {
    const payload: Record<string, unknown> = {
      publicId: collection.publicId,
      ownerId: collection.ownerId,
      name: collection.name,
      createdAt: collection.createdAt,
      updatedAt: collection.updatedAt,
      deletedAt: collection.deletedAt ?? null,
      revision: collection.revision ?? 1,
      schemaVersion: collection.schemaVersion,
    };
    if (collection.description !== undefined) {
      payload.description = collection.description;
    }

    try {
      const created = await CollectionModel.create(payload);
      return toCollectionRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "Collection with this publicId already exists for owner");
    }
  }

  async update(
    ownerId: PublicId,
    collectionId: PublicId,
    patch: CollectionUpdatePatch,
  ): Promise<CollectionRecord | null> {
    const setFields: Record<string, unknown> = {
      updatedAt: patch.updatedAt,
    };
    if (patch.name !== undefined) {
      setFields.name = patch.name;
    }
    if (patch.description !== undefined) {
      setFields.description = patch.description;
    }

    const updated = await CollectionModel.findOneAndUpdate(
      { ownerId, publicId: collectionId, ...NOT_DELETED_FILTER },
      { $set: setFields, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true },
    )
      .lean<CollectionDoc>()
      .exec();
    return updated === null ? null : toCollectionRecord(updated);
  }

  async delete(
    ownerId: PublicId,
    collectionId: PublicId,
    options?: { readonly deletedAt?: Date | undefined },
  ): Promise<boolean> {
    const now = options?.deletedAt ?? new Date();
    const deleted = await CollectionModel.findOneAndUpdate(
      { ownerId, publicId: collectionId, ...NOT_DELETED_FILTER },
      {
        $set: { deletedAt: now, updatedAt: now },
        $inc: { revision: 1 },
      },
      { returnDocument: "after", runValidators: true },
    )
      .lean<CollectionDoc>()
      .exec();
    if (deleted === null) {
      return false;
    }
    await CollectionMembershipModel.deleteMany({ ownerId, collectionId }).exec();
    return true;
  }

  /**
   * Permanently removes soft-deleted collections with `deletedAt <= olderThan` (bounded by `limit`)
   * along with any remaining membership records for those `(ownerId, collectionId)` pairs.
   *
   * Memberships are deleted before parent tombstones so a partial failure leaves the
   * tombstones eligible for retry on the next scheduled run.
   *
   * Suggested cron/maintenance usage:
   * `await collectionRepo.purgeExpiredDeletedCollections(new Date(Date.now() - DEFAULT_COLLECTION_TOMBSTONE_RETENTION_MS), 100)`
   */
  async purgeExpiredDeletedCollections(
    olderThan: Date,
    limit: number = DEFAULT_PURGE_LIMIT,
  ): Promise<PurgeExpiredDeletedCollectionsResult> {
    if (!(olderThan instanceof Date) || !Number.isFinite(olderThan.getTime())) {
      throw new ValidationError("olderThan must be a valid Date");
    }
    const normalizedLimit = normalizePurgeLimit(limit);

    const expiredDocs = await CollectionModel.find(
      { deletedAt: { $lte: olderThan } },
      { _id: 1, ownerId: 1, publicId: 1 },
    )
      .sort({ deletedAt: 1, publicId: 1 })
      .limit(normalizedLimit)
      .lean<Array<Pick<CollectionDoc, "_id" | "ownerId" | "publicId">>>()
      .exec();

    if (expiredDocs.length === 0) {
      return { purgedCollections: 0, purgedMemberships: 0 };
    }

    const membershipRes = await CollectionMembershipModel.deleteMany({
      $or: expiredDocs.map((doc) => ({ ownerId: doc.ownerId, collectionId: doc.publicId })),
    }).exec();

    const collectionRes = await CollectionModel.deleteMany({
      _id: { $in: expiredDocs.map((doc) => doc._id) },
      deletedAt: { $lte: olderThan },
    }).exec();

    return {
      purgedCollections: collectionRes.deletedCount ?? 0,
      purgedMemberships: membershipRes.deletedCount ?? 0,
    };
  }
}
