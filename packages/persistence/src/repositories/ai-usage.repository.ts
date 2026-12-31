import { AiUsageModel, type AiUsageDoc } from "../models/index.js";
import { isDuplicateKeyError } from "./errors.js";

export interface AiUsageRecord {
  readonly bucketKey: string;
  readonly requestCount: number;
  readonly tokenCount: number;
  readonly cacheHitCount: number;
  readonly expiresAt: Date;
}

export interface ReserveAiUsageInput {
  readonly bucketKey: string;
  readonly maxRequests: number;
  readonly expiresAt: Date;
  readonly requestIncrement?: number | undefined;
  readonly tokenIncrement?: number | undefined;
  readonly cacheHitIncrement?: number | undefined;
}

export interface ReserveAiTokensInput {
  readonly bucketKey: string;
  readonly tokenIncrement: number;
  readonly maxTokens: number;
  readonly expiresAt: Date;
}

export interface ReleaseAiUsageInput {
  readonly bucketKey: string;
  readonly requestDelta?: number | undefined;
  readonly tokenDelta?: number | undefined;
}

export interface AdjustAiUsageInput {
  readonly bucketKey: string;
  readonly expiresAt: Date;
  readonly requestDelta?: number | undefined;
  readonly tokenDelta?: number | undefined;
  readonly cacheHitDelta?: number | undefined;
}

export function toAiUsageRecord(
  doc: Omit<AiUsageDoc, "_id"> & { _id?: unknown; __v?: unknown },
): AiUsageRecord {
  return {
    bucketKey: doc.bucketKey,
    requestCount: doc.requestCount,
    tokenCount: doc.tokenCount,
    cacheHitCount: doc.cacheHitCount,
    expiresAt: new Date(doc.expiresAt.getTime()),
  };
}

export class MongoAiUsageRepository {
  async getUsage(bucketKey: string): Promise<AiUsageRecord | null> {
    const doc = await AiUsageModel.findOne({ bucketKey }).lean<AiUsageDoc>().exec();
    return doc === null ? null : toAiUsageRecord(doc);
  }

  /**
   * Atomically reserves quota in `bucketKey` if `requestCount + requestIncrement <= maxRequests`.
   * Returns `null` when the quota cap would be exceeded.
   *
   * On first-write upsert races (two concurrent requests creating the same bucket),
   * Mongo throws E11000 for the losing upsert; retrying once without `upsert` lets
   * the loser succeed atomically if capacity remains, or return `null` if capped.
   */
  async tryReserveQuota(input: ReserveAiUsageInput): Promise<AiUsageRecord | null> {
    const requestIncrement = input.requestIncrement ?? 1;
    const tokenIncrement = input.tokenIncrement ?? 0;
    const cacheHitIncrement = input.cacheHitIncrement ?? 0;

    if (requestIncrement <= 0 || input.maxRequests <= 0 || requestIncrement > input.maxRequests) {
      return null;
    }

    const filter = {
      bucketKey: input.bucketKey,
      requestCount: { $lte: input.maxRequests - requestIncrement },
    };
    const update = {
      $inc: {
        requestCount: requestIncrement,
        tokenCount: tokenIncrement,
        cacheHitCount: cacheHitIncrement,
      },
      $setOnInsert: {
        expiresAt: input.expiresAt,
      },
    };

    try {
      const updated = await AiUsageModel.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      })
        .lean<AiUsageDoc>()
        .exec();

      return updated === null ? null : toAiUsageRecord(updated);
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      const retried = await AiUsageModel.findOneAndUpdate(
        filter,
        { $inc: update.$inc },
        {
          upsert: false,
          returnDocument: "after",
          runValidators: true,
        },
      )
        .lean<AiUsageDoc>()
        .exec();

      return retried === null ? null : toAiUsageRecord(retried);
    }
  }

  /**
   * Atomically reserves `tokenIncrement` tokens in `bucketKey` if
   * `tokenCount + tokenIncrement <= maxTokens`. Returns `null` when the budget
   * would be exceeded, preventing TOCTOU overshoot across concurrent requests.
   */
  async tryReserveTokens(input: ReserveAiTokensInput): Promise<AiUsageRecord | null> {
    if (
      input.tokenIncrement <= 0 ||
      input.maxTokens <= 0 ||
      input.tokenIncrement > input.maxTokens
    ) {
      return null;
    }

    const filter = {
      bucketKey: input.bucketKey,
      tokenCount: { $lte: input.maxTokens - input.tokenIncrement },
    };
    const update = {
      $inc: {
        tokenCount: input.tokenIncrement,
      },
      $setOnInsert: {
        requestCount: 0,
        cacheHitCount: 0,
        expiresAt: input.expiresAt,
      },
    };

    try {
      const updated = await AiUsageModel.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      })
        .lean<AiUsageDoc>()
        .exec();

      return updated === null ? null : toAiUsageRecord(updated);
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      const retried = await AiUsageModel.findOneAndUpdate(
        filter,
        { $inc: update.$inc },
        {
          upsert: false,
          returnDocument: "after",
          runValidators: true,
        },
      )
        .lean<AiUsageDoc>()
        .exec();

      return retried === null ? null : toAiUsageRecord(retried);
    }
  }

  /**
   * Safely refunds previously reserved requests and/or tokens without ever
   * creating a new bucket or driving counters below zero.
   */
  async releaseQuota(input: ReleaseAiUsageInput): Promise<AiUsageRecord | null> {
    const requestRelease = Math.max(0, input.requestDelta ?? 0);
    const tokenRelease = Math.max(0, input.tokenDelta ?? 0);
    if (requestRelease === 0 && tokenRelease === 0) {
      return null;
    }

    const filter: Record<string, unknown> = { bucketKey: input.bucketKey };
    const inc: Record<string, number> = {};
    if (requestRelease > 0) {
      filter.requestCount = { $gte: requestRelease };
      inc.requestCount = -requestRelease;
    }
    if (tokenRelease > 0) {
      filter.tokenCount = { $gte: tokenRelease };
      inc.tokenCount = -tokenRelease;
    }

    const updated = await AiUsageModel.findOneAndUpdate(
      filter,
      { $inc: inc },
      {
        upsert: false,
        returnDocument: "after",
        runValidators: true,
      },
    )
      .lean<AiUsageDoc>()
      .exec();

    return updated === null ? null : toAiUsageRecord(updated);
  }

  /**
   * Atomically adjusts counters for `bucketKey` (e.g. token reconciliation,
   * cache hit counting, or releasing a reserved slot on upstream failure).
   */
  async adjustUsage(input: AdjustAiUsageInput): Promise<AiUsageRecord> {
    const updated = await AiUsageModel.findOneAndUpdate(
      { bucketKey: input.bucketKey },
      {
        $inc: {
          requestCount: input.requestDelta ?? 0,
          tokenCount: input.tokenDelta ?? 0,
          cacheHitCount: input.cacheHitDelta ?? 0,
        },
        $setOnInsert: {
          expiresAt: input.expiresAt,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      },
    )
      .lean<AiUsageDoc>()
      .exec();

    if (updated === null) {
      throw new Error("Failed to adjust AI usage bucket");
    }
    return toAiUsageRecord(updated);
  }
}
