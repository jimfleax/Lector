import type { CatalogSource } from "@lector/domain";
import {
  CatalogProviderStateModel,
  type CatalogCircuitState,
  type CatalogProviderStateDoc,
} from "../models/index.js";
import { isDuplicateKeyError } from "./errors.js";

export interface RateLimitConsumeResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly resetAt: Date;
}

export interface CircuitStateSnapshot {
  readonly circuitState: CatalogCircuitState;
  readonly openUntil: Date | null;
  readonly consecutiveFailures: number;
}

export class MongoCatalogProviderStateRepository {
  async consumeRateLimit(
    provider: CatalogSource,
    windowMs: number,
    limit: number,
    now: Date,
  ): Promise<RateLimitConsumeResult> {
    if (limit <= 0 || windowMs <= 0) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: new Date(now.getTime() + Math.max(windowMs, 0)),
      };
    }

    const windowCutoff = new Date(now.getTime() - windowMs);

    const runAtomic = async (): Promise<RateLimitConsumeResult> => {
      // Case 1: window expired -> reset windowStart = now, requestCount = 1.
      const rolled = await CatalogProviderStateModel.findOneAndUpdate(
        { provider, windowStart: { $lte: windowCutoff } },
        {
          $set: { windowStart: now, requestCount: 1 },
        },
        { returnDocument: "after" },
      )
        .lean<CatalogProviderStateDoc>()
        .exec();

      if (rolled !== null) {
        return {
          allowed: true,
          remaining: Math.max(limit - 1, 0),
          resetAt: new Date(rolled.windowStart.getTime() + windowMs),
        };
      }

      // Case 2: active window still has capacity -> atomic $inc.
      const incremented = await CatalogProviderStateModel.findOneAndUpdate(
        { provider, windowStart: { $gt: windowCutoff }, requestCount: { $lt: limit } },
        { $inc: { requestCount: 1 } },
        { returnDocument: "after" },
      )
        .lean<CatalogProviderStateDoc>()
        .exec();

      if (incremented !== null) {
        return {
          allowed: true,
          remaining: Math.max(limit - incremented.requestCount, 0),
          resetAt: new Date(incremented.windowStart.getTime() + windowMs),
        };
      }

      // Case 3: doc might not exist yet -> insert atomically via create() so only one cold-start
      // racer initializes requestCount = 1; concurrent callers receive E11000 and retry through
      // Case 1/2 where the counter is updated atomically.
      const existing = await CatalogProviderStateModel.findOne({ provider })
        .lean<CatalogProviderStateDoc>()
        .exec();

      if (existing === null) {
        const created = await CatalogProviderStateModel.create({
          provider,
          windowStart: now,
          requestCount: 1,
          consecutiveFailures: 0,
          circuitState: "closed",
          openUntil: null,
        });

        return {
          allowed: true,
          remaining: Math.max(limit - 1, 0),
          resetAt: new Date(created.windowStart.getTime() + windowMs),
        };
      }

      // Active window is already at or above limit.
      return {
        allowed: false,
        remaining: 0,
        resetAt: new Date(existing.windowStart.getTime() + windowMs),
      };
    };

    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        return await runAtomic();
      } catch (error) {
        if (isDuplicateKeyError(error) && attempt + 1 < maxAttempts) {
          continue;
        }
        throw error;
      }
    }

    throw new Error("Failed to consume catalog provider rate limit after concurrent retries");
  }

  async getCircuitState(provider: CatalogSource, now: Date): Promise<CircuitStateSnapshot> {
    const doc = await CatalogProviderStateModel.findOne({ provider })
      .lean<CatalogProviderStateDoc>()
      .exec();

    if (doc === null) {
      return {
        circuitState: "closed",
        openUntil: null,
        consecutiveFailures: 0,
      };
    }

    if (doc.circuitState === "open" && doc.openUntil instanceof Date && doc.openUntil <= now) {
      await CatalogProviderStateModel.updateOne(
        { provider, circuitState: "open", openUntil: { $lte: now } },
        { $set: { circuitState: "half_open" } },
      ).exec();
      return {
        circuitState: "half_open",
        openUntil: new Date(doc.openUntil.getTime()),
        consecutiveFailures: doc.consecutiveFailures,
      };
    }

    return {
      circuitState: doc.circuitState,
      openUntil: doc.openUntil instanceof Date ? new Date(doc.openUntil.getTime()) : null,
      consecutiveFailures: doc.consecutiveFailures,
    };
  }

  async recordSuccess(provider: CatalogSource, now: Date): Promise<void> {
    await CatalogProviderStateModel.findOneAndUpdate(
      { provider },
      {
        $set: {
          consecutiveFailures: 0,
          circuitState: "closed",
          openUntil: null,
        },
        $setOnInsert: {
          provider,
          windowStart: now,
          requestCount: 0,
        },
      },
      { upsert: true },
    ).exec();
  }

  async recordFailure(
    provider: CatalogSource,
    threshold: number,
    cooldownMs: number,
    now: Date,
  ): Promise<CircuitStateSnapshot> {
    const incFailure = async (): Promise<CatalogProviderStateDoc | null> =>
      CatalogProviderStateModel.findOneAndUpdate(
        { provider },
        {
          $inc: { consecutiveFailures: 1 },
          $setOnInsert: {
            provider,
            windowStart: now,
            requestCount: 0,
            circuitState: "closed",
            openUntil: null,
          },
        },
        { upsert: true, returnDocument: "after" },
      )
        .lean<CatalogProviderStateDoc>()
        .exec();

    let updated: CatalogProviderStateDoc | null;
    try {
      updated = await incFailure();
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      updated = await incFailure();
    }

    if (updated === null) {
      throw new Error("Failed to record catalog provider failure");
    }

    const shouldOpen =
      updated.circuitState === "half_open" || updated.consecutiveFailures >= threshold;

    if (shouldOpen) {
      const openUntil = new Date(now.getTime() + cooldownMs);
      // Guard the state transition so a concurrent recordSuccess() resetting the circuit
      // between the $inc and this updateOne cannot be overwritten by a stale failure.
      const openFilter =
        updated.circuitState === "half_open"
          ? { provider, circuitState: "half_open" as const }
          : {
              provider,
              $or: [
                { circuitState: "half_open" as const },
                { consecutiveFailures: { $gte: threshold } },
              ],
            };
      const openResult = await CatalogProviderStateModel.updateOne(openFilter, {
        $set: {
          circuitState: "open",
          openUntil,
        },
      }).exec();
      const matched = openResult.matchedCount ?? openResult.modifiedCount ?? 0;
      if (matched === 0) {
        const current = await CatalogProviderStateModel.findOne({ provider })
          .lean<CatalogProviderStateDoc>()
          .exec();
        if (current !== null) {
          return {
            circuitState: current.circuitState,
            openUntil:
              current.openUntil instanceof Date ? new Date(current.openUntil.getTime()) : null,
            consecutiveFailures: current.consecutiveFailures,
          };
        }
      }
      return {
        circuitState: "open",
        openUntil,
        consecutiveFailures: updated.consecutiveFailures,
      };
    }

    return {
      circuitState: updated.circuitState,
      openUntil: updated.openUntil instanceof Date ? new Date(updated.openUntil.getTime()) : null,
      consecutiveFailures: updated.consecutiveFailures,
    };
  }
}
