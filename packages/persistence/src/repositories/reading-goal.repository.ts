import { ConflictError, type ReadingGoalRepository } from "@lector/application";
import type { PublicId, ReadingGoalRecord } from "@lector/domain";
import { ReadingGoalModel, type ReadingGoalDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { toReadingGoalRecord } from "./phase3-mappers.js";

export interface ReadingGoalUpsertOptions {
  readonly expectedRevision?: number | undefined;
}

export class MongoReadingGoalRepository implements ReadingGoalRepository {
  async findByOwner(ownerId: PublicId): Promise<ReadingGoalRecord | null> {
    const doc = await ReadingGoalModel.findOne({ ownerId }).lean<ReadingGoalDoc>().exec();
    return doc === null ? null : toReadingGoalRecord(doc);
  }

  async upsert(
    goal: ReadingGoalRecord,
    options?: ReadingGoalUpsertOptions,
  ): Promise<ReadingGoalRecord> {
    const setFields: Record<string, unknown> = {
      ownerId: goal.ownerId,
      updatedAt: goal.updatedAt,
      revision: goal.revision,
      schemaVersion: goal.schemaVersion,
    };
    const unsetFields: Record<string, 1> = {};

    const optionalFields = [
      ["dailyTargetMinutes", goal.dailyTargetMinutes],
      ["weeklyTargetMinutes", goal.weeklyTargetMinutes],
      ["dailyTargetPages", goal.dailyTargetPages],
      ["weeklyTargetPages", goal.weeklyTargetPages],
      ["timezone", goal.timezone],
    ] as const;

    for (const [key, value] of optionalFields) {
      if (value !== undefined) {
        setFields[key] = value;
      } else {
        unsetFields[key] = 1;
      }
    }

    const updateDoc: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }

    const expectedRevision = options?.expectedRevision;
    const filter: Record<string, unknown> = { ownerId: goal.ownerId };
    let shouldUpsert = true;
    if (expectedRevision !== undefined) {
      if (expectedRevision === 0) {
        filter.revision = { $exists: false };
      } else {
        filter.revision = expectedRevision;
        shouldUpsert = false;
      }
    }

    try {
      const updated = await ReadingGoalModel.findOneAndUpdate(filter, updateDoc, {
        upsert: shouldUpsert,
        returnDocument: "after",
        runValidators: true,
      })
        .lean<ReadingGoalDoc>()
        .exec();
      if (updated === null) {
        if (expectedRevision !== undefined) {
          throw new ConflictError("Reading goals were updated elsewhere. Please reload and try again.");
        }
        throw new Error("Failed to upsert reading goal");
      }
      return toReadingGoalRecord(updated);
    } catch (error) {
      translatePersistenceError(error, "Reading goal conflict for owner");
    }
  }
}
