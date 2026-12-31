import {
  ConflictError,
  type ReadingGoalOptionalField,
  type ReadingGoalRepository,
  type ReadingGoalUpsertOptions,
} from "@lector/application";
import type { PublicId, ReadingGoalRecord } from "@lector/domain";
import { ReadingGoalModel, type ReadingGoalDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { toReadingGoalRecord } from "./phase3-mappers.js";

export type { ReadingGoalOptionalField, ReadingGoalUpsertOptions };

const OPTIONAL_FIELDS: readonly ReadingGoalOptionalField[] = [
  "dailyTargetMinutes",
  "weeklyTargetMinutes",
  "dailyTargetPages",
  "weeklyTargetPages",
  "timezone",
];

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
    const clearFieldSet = new Set<ReadingGoalOptionalField>(options?.clearFields ?? []);
    const unsetFields: Record<string, 1> = {};

    for (const key of OPTIONAL_FIELDS) {
      if (clearFieldSet.has(key)) {
        unsetFields[key] = 1;
      } else if (goal[key] !== undefined) {
        setFields[key] = goal[key];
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
