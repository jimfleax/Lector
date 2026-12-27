import type { CollectionMembershipRepository } from "@lector/application";
import type { CollectionMembershipRecord, PublicId } from "@lector/domain";
import { CollectionMembershipModel, type CollectionMembershipDoc } from "../models/index.js";
import { isDuplicateKeyError } from "./errors.js";
import { toCollectionMembershipRecord } from "./library-mappers.js";

export class MongoCollectionMembershipRepository implements CollectionMembershipRepository {
  async add(membership: CollectionMembershipRecord): Promise<CollectionMembershipRecord> {
    const filter = {
      ownerId: membership.ownerId,
      collectionId: membership.collectionId,
      bookId: membership.bookId,
    };
    const update: Record<string, unknown> = {
      $setOnInsert: {
        ownerId: membership.ownerId,
        collectionId: membership.collectionId,
        bookId: membership.bookId,
        addedAt: membership.addedAt,
      },
    };
    if (membership.order !== undefined) {
      update.$set = { order: membership.order };
    }

    try {
      const saved = await CollectionMembershipModel.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      })
        .lean<CollectionMembershipDoc>()
        .exec();
      if (saved === null) {
        throw new Error("Failed to add collection membership");
      }
      return toCollectionMembershipRecord(saved);
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      const existing = await CollectionMembershipModel.findOne(filter)
        .lean<CollectionMembershipDoc>()
        .exec();
      if (existing === null) {
        throw error;
      }
      return toCollectionMembershipRecord(existing);
    }
  }

  async remove(ownerId: PublicId, collectionId: PublicId, bookId: PublicId): Promise<boolean> {
    const result = await CollectionMembershipModel.deleteOne({
      ownerId,
      collectionId,
      bookId,
    }).exec();
    return result.deletedCount > 0;
  }

  async deleteByCollection(ownerId: PublicId, collectionId: PublicId): Promise<number> {
    const result = await CollectionMembershipModel.deleteMany({ ownerId, collectionId }).exec();
    return result.deletedCount;
  }

  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<number> {
    const result = await CollectionMembershipModel.deleteMany({ ownerId, bookId }).exec();
    return result.deletedCount;
  }

  async listBookIdsByCollection(
    ownerId: PublicId,
    collectionId: PublicId,
  ): Promise<readonly PublicId[]> {
    const docs = await CollectionMembershipModel.find({ ownerId, collectionId }, { bookId: 1 })
      .sort({ order: 1, addedAt: 1, bookId: 1 })
      .lean<Array<Pick<CollectionMembershipDoc, "bookId">>>()
      .exec();
    return docs.map((doc) => doc.bookId);
  }
}
