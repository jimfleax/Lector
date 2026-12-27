import type { ReadingGoalRepository } from "@lector/application";
import type { PublicId, ReadingGoalRecord } from "@lector/domain";
import { ReadingGoalModel, type ReadingGoalDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { toReadingGoalRecord } from "./phase3-mappers.js";

export class MongoReadingGoalRepository implements ReadingGoalRepository {
  async findByOwner(ownerId: PublicId): Promise<ReadingGoalRecord | null> {
    const doc = await ReadingGoalModel.findOne({ ownerId }).lean<ReadingGoalDoc>().exec();
    return doc === null ? null : toReadingGoalRecord(doc);
  }

  async upsert(goal: ReadingGoalRecord): Promise<ReadingGoalRecord> {
    const setFields: Record<string, unknown> = {
      ownerId: goal.ownerId,
      updatedAt: goal.updatedAt,
      revision: goal.revision,
      schemaVersion: goal.schemaVersion,
    };
    if (goal.dailyTargetMinutes !== undefined) {
      setFields.dailyTargetMinutes = goal.dailyTargetMinutes;
    }
    if (goal.weeklyTargetMinutes !== undefined) {
      setFields.weeklyTargetMinutes = goal.weeklyTargetMinutes;
    }
    if (goal.dailyTargetPages !== undefined) {
      setFields.dailyTargetPages = goal.dailyTargetPages;
    }
    if (goal.weeklyTargetPages !== undefined) {
      setFields.weeklyTargetPages = goal.weeklyTargetPages;
    }
    if (goal.timezone !== undefined) {
      setFields.timezone = goal.timezone;
    }

    try {
      const updated = await ReadingGoalModel.findOneAndUpdate(
        { ownerId: goal.ownerId },
        { $set: setFields },
        { upsert: true, returnDocument: "after", runValidators: true },
      )
        .lean<ReadingGoalDoc>()
        .exec();
      if (updated === null) {
        throw new Error("Failed to upsert reading goal");
      }
      return toReadingGoalRecord(updated);
    } catch (error) {
      translatePersistenceError(error, "Reading goal already exists for owner");
    }
  }
}
