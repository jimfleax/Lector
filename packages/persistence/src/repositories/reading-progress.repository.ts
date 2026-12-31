import type { ReadingProgressRepository } from "@lector/application";
import { shouldAdvanceProgress, type PublicId, type ReadingProgressRecord } from "@lector/domain";
import { ReadingProgressModel, type ReadingProgressDoc } from "../models/index.js";
import { isDuplicateKeyError } from "./errors.js";
import { toReadingProgressRecord } from "./library-mappers.js";

const MAX_UPSERT_RETRIES = 5;

export class MongoReadingProgressRepository implements ReadingProgressRepository {
  async findByBook(ownerId: PublicId, bookId: PublicId): Promise<ReadingProgressRecord | null> {
    const doc = await ReadingProgressModel.findOne({ ownerId, bookId })
      .lean<ReadingProgressDoc>()
      .exec();
    return doc === null ? null : toReadingProgressRecord(doc);
  }

  async upsert(record: ReadingProgressRecord): Promise<ReadingProgressRecord> {
    const baseFilter = { ownerId: record.ownerId, bookId: record.bookId };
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

    for (let attempt = 0; attempt < MAX_UPSERT_RETRIES; attempt += 1) {
      const existing = await ReadingProgressModel.findOne(baseFilter)
        .lean<ReadingProgressDoc>()
        .exec();

      if (existing === null) {
        try {
          const inserted = await ReadingProgressModel.create({
            ...baseFilter,
            ...setFields,
          });
          return toReadingProgressRecord(inserted.toObject());
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            continue;
          }
          throw error;
        }
      }

      if (
        !shouldAdvanceProgress(
          existing,
          { revision: record.revision, lastReadAt: record.lastReadAt },
          record.updatedAt,
        )
      ) {
        return toReadingProgressRecord(existing);
      }

      const casFilter = {
        ...baseFilter,
        revision: existing.revision,
        updatedAt: existing.updatedAt,
      };
      const updated = await ReadingProgressModel.findOneAndUpdate(
        casFilter,
        { $set: setFields },
        { returnDocument: "after", runValidators: true },
      )
        .lean<ReadingProgressDoc>()
        .exec();

      if (updated !== null) {
        return toReadingProgressRecord(updated);
      }
      // Concurrent write changed revision/updatedAt (or deleted the document); re-read and retry.
    }

    throw new Error("Failed to upsert reading progress after concurrent retries");
  }

  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    const result = await ReadingProgressModel.deleteOne({ ownerId, bookId }).exec();
    return result.deletedCount > 0;
  }
}
