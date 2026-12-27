import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ReadingGoalDoc {
  _id: Types.ObjectId;
  ownerId: string;
  dailyTargetMinutes?: number;
  weeklyTargetMinutes?: number;
  dailyTargetPages?: number;
  weeklyTargetPages?: number;
  timezone?: string;
  updatedAt: Date;
  revision: number;
  schemaVersion: number;
}

export const readingGoalSchema = new Schema<ReadingGoalDoc>(
  {
    ownerId: { type: String, required: true, maxlength: 128 },
    dailyTargetMinutes: { type: Number, min: 1 },
    weeklyTargetMinutes: { type: Number, min: 1 },
    dailyTargetPages: { type: Number, min: 1 },
    weeklyTargetPages: { type: Number, min: 1 },
    timezone: { type: String, maxlength: 64 },
    updatedAt: { type: Date, required: true },
    revision: { type: Number, required: true, min: 0, default: 1 },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "reading_goals",
    timestamps: false,
  },
);

readingGoalSchema.index({ ownerId: 1 }, { unique: true, name: "uniq_reading_goals_owner" });

export const ReadingGoalModel: Model<ReadingGoalDoc> =
  (mongoose.models.ReadingGoal as Model<ReadingGoalDoc> | undefined) ??
  mongoose.model<ReadingGoalDoc>("ReadingGoal", readingGoalSchema);
