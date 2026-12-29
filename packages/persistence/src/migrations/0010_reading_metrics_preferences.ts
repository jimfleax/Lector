import {
  DEFAULT_PROGRESS_DISPLAY_METRIC,
  MAX_READING_SPEED_WPM,
  MIN_READING_SPEED_WPM,
  PROGRESS_DISPLAY_METRICS,
} from "@lector/domain";
import type { MigrationDefinition, MongoDb } from "./types.js";

const VALID_METRICS = [...PROGRESS_DISPLAY_METRICS];

const INVALID_PROGRESS_METRIC_FILTER: Record<string, unknown> = {
  "preferences.progressMetric": { $nin: VALID_METRICS },
};

const INVALID_READING_SPEED_WPM_FILTER: Record<string, unknown> = {
  $and: [
    { "preferences.readingSpeedWpm": { $exists: true } },
    {
      $or: [
        { "preferences.readingSpeedWpm": { $not: { $type: "number" } } },
        { "preferences.readingSpeedWpm": { $lt: MIN_READING_SPEED_WPM } },
        { "preferences.readingSpeedWpm": { $gt: MAX_READING_SPEED_WPM } },
      ],
    },
  ],
};

const INVALID_BOOK_READING_SPEED_FILTER: Record<string, unknown> = {
  readingSpeed: { $exists: true },
  $or: [
    { readingSpeed: null },
    { readingSpeed: { $not: { $type: "object" } } },
    { "readingSpeed.updatedAt": { $exists: false } },
    { "readingSpeed.sampleCount": { $not: { $type: "number" } } },
    { "readingSpeed.sampleCount": { $lt: 0 } },
    {
      $and: [
        { "readingSpeed.emaWpm": { $ne: null } },
        { "readingSpeed.emaWpm": { $exists: true } },
        {
          $or: [
            { "readingSpeed.emaWpm": { $not: { $type: "number" } } },
            { "readingSpeed.emaWpm": { $lt: MIN_READING_SPEED_WPM } },
            { "readingSpeed.emaWpm": { $gt: MAX_READING_SPEED_WPM } },
          ],
        },
      ],
    },
    {
      $and: [
        { "readingSpeed.globalBaselineWpm": { $ne: null } },
        { "readingSpeed.globalBaselineWpm": { $exists: true } },
        {
          $or: [
            { "readingSpeed.globalBaselineWpm": { $not: { $type: "number" } } },
            { "readingSpeed.globalBaselineWpm": { $lt: MIN_READING_SPEED_WPM } },
            { "readingSpeed.globalBaselineWpm": { $gt: MAX_READING_SPEED_WPM } },
          ],
        },
      ],
    },
  ],
};

/**
 * Migration 0010: Backfill & sanitize synced reading metric and reading speed
 * preferences across `users` and `book_preferences`.
 *
 * - Ensures every user document has an object `preferences` field.
 * - Sets missing or invalid `preferences.progressMetric` to `"percentage"`.
 * - Removes out-of-range or non-numeric `preferences.readingSpeedWpm`.
 * - Removes malformed `book_preferences.readingSpeed` subdocuments so valid
 *   cross-device calibration always passes strict contract validation.
 */
export const migration0010ReadingMetricsPreferences: MigrationDefinition = {
  id: "0010_reading_metrics_preferences",
  checksumSource: JSON.stringify({
    version: 1,
    id: "0010_reading_metrics_preferences",
    users: {
      defaultProgressMetric: DEFAULT_PROGRESS_DISPLAY_METRIC,
      validMetrics: VALID_METRICS,
      minWpm: MIN_READING_SPEED_WPM,
      maxWpm: MAX_READING_SPEED_WPM,
    },
    bookPreferences: {
      sanitizeField: "readingSpeed",
      minWpm: MIN_READING_SPEED_WPM,
      maxWpm: MAX_READING_SPEED_WPM,
    },
  }),

  async up(db: MongoDb): Promise<void> {
    const users = db.collection("users");
    // Step 1: Normalize missing/null/non-object preferences container first so
    // dot-notation $set never fails on legacy documents.
    await users.updateMany(
      {
        $or: [
          { preferences: { $exists: false } },
          { preferences: null },
          { preferences: { $not: { $type: "object" } } },
        ],
      },
      { $set: { preferences: {} } },
    );

    // Step 2: Backfill default progressMetric on users missing or having an invalid value.
    await users.updateMany(INVALID_PROGRESS_METRIC_FILTER, {
      $set: { "preferences.progressMetric": DEFAULT_PROGRESS_DISPLAY_METRIC },
    });

    // Step 3: Remove invalid/out-of-bounds readingSpeedWpm values.
    await users.updateMany(INVALID_READING_SPEED_WPM_FILTER, {
      $unset: { "preferences.readingSpeedWpm": "" },
    });

    // Step 4: Remove malformed readingSpeed subdocuments from book_preferences.
    const bookPrefs = db.collection("book_preferences");
    await bookPrefs.updateMany(INVALID_BOOK_READING_SPEED_FILTER, {
      $unset: { readingSpeed: "" },
    });
  },

  async verify(db: MongoDb): Promise<void> {
    const users = db.collection("users");
    const missingContainer = await users.countDocuments({
      $or: [
        { preferences: { $exists: false } },
        { preferences: null },
        { preferences: { $not: { $type: "object" } } },
      ],
    });
    if (missingContainer > 0) {
      throw new Error(
        `Migration 0010 verify failed: ${missingContainer} user document(s) missing preferences object`,
      );
    }

    const invalidMetricCount = await users.countDocuments(INVALID_PROGRESS_METRIC_FILTER);
    if (invalidMetricCount > 0) {
      throw new Error(
        `Migration 0010 verify failed: ${invalidMetricCount} user document(s) have missing/invalid preferences.progressMetric`,
      );
    }

    const invalidUserWpmCount = await users.countDocuments(INVALID_READING_SPEED_WPM_FILTER);
    if (invalidUserWpmCount > 0) {
      throw new Error(
        `Migration 0010 verify failed: ${invalidUserWpmCount} user document(s) have invalid preferences.readingSpeedWpm`,
      );
    }

    const bookPrefs = db.collection("book_preferences");
    const invalidBookSpeedCount = await bookPrefs.countDocuments(INVALID_BOOK_READING_SPEED_FILTER);
    if (invalidBookSpeedCount > 0) {
      throw new Error(
        `Migration 0010 verify failed: ${invalidBookSpeedCount} book_preferences document(s) have malformed readingSpeed`,
      );
    }
  },
};
