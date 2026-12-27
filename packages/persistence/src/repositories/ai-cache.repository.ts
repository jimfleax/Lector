import type { AiCacheScope, AiTask, PublicId } from "@lector/domain";
import { AiCacheModel, type AiCacheDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";

export interface AiCacheRecord {
  readonly cacheKey: string;
  readonly scope: AiCacheScope;
  readonly ownerId?: PublicId | undefined;
  readonly task: AiTask;
  readonly sourceLanguage: string;
  readonly targetLanguage: string;
  readonly modelId: string;
  readonly providerSlug: string;
  readonly promptVersion: string;
  readonly policyVersion: string;
  readonly normalizedInputHash: string;
  readonly responseText: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export function toAiCacheRecord(
  doc: Omit<AiCacheDoc, "_id"> & { _id?: unknown; __v?: unknown },
): AiCacheRecord {
  const record: {
    cacheKey: string;
    scope: AiCacheScope;
    ownerId?: PublicId;
    task: AiTask;
    sourceLanguage: string;
    targetLanguage: string;
    modelId: string;
    providerSlug: string;
    promptVersion: string;
    policyVersion: string;
    normalizedInputHash: string;
    responseText: string;
    createdAt: Date;
    expiresAt: Date;
  } = {
    cacheKey: doc.cacheKey,
    scope: doc.scope,
    task: doc.task,
    sourceLanguage: doc.sourceLanguage,
    targetLanguage: doc.targetLanguage,
    modelId: doc.modelId,
    providerSlug: doc.providerSlug,
    promptVersion: doc.promptVersion,
    policyVersion: doc.policyVersion,
    normalizedInputHash: doc.normalizedInputHash,
    responseText: doc.responseText,
    createdAt: new Date(doc.createdAt.getTime()),
    expiresAt: new Date(doc.expiresAt.getTime()),
  };
  if (doc.ownerId !== undefined) {
    record.ownerId = doc.ownerId;
  }
  return record;
}

export class MongoAiCacheRepository {
  /**
   * Returns a non-expired cache entry matching `(cacheKey, scope)` — and
   * `ownerId` whenever `scope === "user_private"`. Fails closed (returns `null`)
   * if `user_private` is queried without an `ownerId`.
   */
  async findValid(
    cacheKey: string,
    scope: AiCacheScope,
    ownerId: PublicId | undefined,
    now: Date,
  ): Promise<AiCacheRecord | null> {
    if (scope === "user_private" && (ownerId === undefined || ownerId.trim().length === 0)) {
      return null;
    }

    const filter: Record<string, unknown> = {
      cacheKey,
      scope,
      expiresAt: { $gt: now },
    };
    if (scope === "user_private") {
      filter.ownerId = ownerId;
    }

    const doc = await AiCacheModel.findOne(filter).lean<AiCacheDoc>().exec();
    return doc === null ? null : toAiCacheRecord(doc);
  }

  async upsert(entry: AiCacheRecord): Promise<AiCacheRecord> {
    if (
      entry.scope === "user_private" &&
      (entry.ownerId === undefined || entry.ownerId.trim().length === 0)
    ) {
      throw new Error("ownerId is required for user_private AI cache entries");
    }

    const filter: Record<string, unknown> = {
      cacheKey: entry.cacheKey,
      scope: entry.scope,
    };
    if (entry.scope === "user_private") {
      filter.ownerId = entry.ownerId;
    }

    const setFields: Record<string, unknown> = {
      cacheKey: entry.cacheKey,
      scope: entry.scope,
      task: entry.task,
      sourceLanguage: entry.sourceLanguage,
      targetLanguage: entry.targetLanguage,
      modelId: entry.modelId,
      providerSlug: entry.providerSlug,
      promptVersion: entry.promptVersion,
      policyVersion: entry.policyVersion,
      normalizedInputHash: entry.normalizedInputHash,
      responseText: entry.responseText,
      createdAt: entry.createdAt,
      expiresAt: entry.expiresAt,
    };
    const update: Record<string, unknown> = { $set: setFields };
    if (entry.scope === "user_private") {
      setFields.ownerId = entry.ownerId;
    } else {
      update.$unset = { ownerId: 1 };
    }

    try {
      const updated = await AiCacheModel.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      })
        .lean<AiCacheDoc>()
        .exec();
      if (updated === null) {
        throw new Error("Failed to upsert AI cache entry");
      }
      return toAiCacheRecord(updated);
    } catch (error) {
      translatePersistenceError(error, "AI cache key already exists with a different scope/owner");
    }
  }
}
