import type {
  CollectionRepository,
  CollectionUpdatePatch,
  CursorPage,
  ListCollectionsOptions,
} from "@lector/application";
import type { CollectionRecord, PublicId } from "@lector/domain";
import { CollectionMembershipModel, CollectionModel, type CollectionDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { decodeCursor, encodeCursor, toCollectionRecord } from "./library-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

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
      { ownerId, publicId: collectionId },
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<CollectionDoc>()
      .exec();
    return updated === null ? null : toCollectionRecord(updated);
  }

  async delete(ownerId: PublicId, collectionId: PublicId): Promise<boolean> {
    const result = await CollectionModel.deleteOne({ ownerId, publicId: collectionId }).exec();
    if (result.deletedCount === 0) {
      return false;
    }
    await CollectionMembershipModel.deleteMany({ ownerId, collectionId }).exec();
    return true;
  }
}
