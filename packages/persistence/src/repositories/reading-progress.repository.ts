import type { ReadingProgressRepository } from "@lector/application";
import { shouldAdvanceProgress, type PublicId, type ReadingProgressRecord } from "@lector/domain";
import { ReadingProgressModel, type ReadingProgressDoc } from "../models/index.js";
import { isDuplicateKeyError } from "./errors.js";
import { toReadingProgressRecord } from "./library-mappers.js";

export class MongoReadingProgressRepository implements ReadingProgressRepository {
  async findByBook(ownerId: PublicId, bookId: PublicId): Promise<ReadingProgressRecord | null> {
    const doc = await ReadingProgressModel.findOne({ ownerId, bookId })
      .lean<ReadingProgressDoc>()
      .exec();
    return doc === null ? null : toReadingProgressRecord(doc);
  }

  async upsert(record: ReadingProgressRecord): Promise<ReadingProgressRecord> {
    const filter = { ownerId: record.ownerId, bookId: record.bookId };
    const existing = await ReadingProgressModel.findOne(filter).lean<ReadingProgressDoc>().exec();

    if (
      existing !== null &&
      !shouldAdvanceProgress(
        existing,
        { revision: record.revision, lastReadAt: record.lastReadAt },
        record.updatedAt,
      )
    ) {
      return toReadingProgressRecord(existing);
    }

    const setFields: Record<string, unknown> = {
      format: record.format,
      progress: record.progress,
      lastReadAt: record.lastReadAt,
      revision: record.revision,
      updatedAt: record.updatedAt,
      schemaVersion: record.schemaVersion,
    };
    if (record.location !== undefined) {
      setFields.location = { ...record.location };
    }
    if (record.sourceDeviceId !== undefined) {
      setFields.sourceDeviceId = record.sourceDeviceId;
    }

    try {
      const updated = await ReadingProgressModel.findOneAndUpdate(
        filter,
        {
          $set: setFields,
          $setOnInsert: { ownerId: record.ownerId, bookId: record.bookId },
        },
        { upsert: true, returnDocument: "after", runValidators: true },
      )
        .lean<ReadingProgressDoc>()
        .exec();
      if (updated === null) {
        throw new Error("Failed to upsert reading progress");
      }
      return toReadingProgressRecord(updated);
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      const raced = await ReadingProgressModel.findOne(filter).lean<ReadingProgressDoc>().exec();
      if (raced === null) {
        throw error;
      }
      if (
        !shouldAdvanceProgress(
          raced,
          { revision: record.revision, lastReadAt: record.lastReadAt },
          record.updatedAt,
        )
      ) {
        return toReadingProgressRecord(raced);
      }
      const retried = await ReadingProgressModel.findOneAndUpdate(
        filter,
        { $set: setFields },
        { returnDocument: "after", runValidators: true },
      )
        .lean<ReadingProgressDoc>()
        .exec();
      return retried === null ? toReadingProgressRecord(raced) : toReadingProgressRecord(retried);
    }
  }

  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    const result = await ReadingProgressModel.deleteOne({ ownerId, bookId }).exec();
    return result.deletedCount > 0;
  }
}
