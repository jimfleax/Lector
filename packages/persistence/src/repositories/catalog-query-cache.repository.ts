import { CatalogQueryCacheModel, type CatalogQueryCacheDoc } from "../models/index.js";

export class MongoCatalogQueryCacheRepository {
  async get<T = unknown>(cacheKey: string, now: Date): Promise<T | null> {
    const doc = await CatalogQueryCacheModel.findOne({
      cacheKey,
      expiresAt: { $gt: now },
    })
      .lean<CatalogQueryCacheDoc>()
      .exec();
    return doc === null ? null : (doc.payload as T);
  }

  async set<T = unknown>(
    cacheKey: string,
    payload: T,
    expiresAt: Date,
    now: Date = new Date(),
  ): Promise<void> {
    await CatalogQueryCacheModel.findOneAndUpdate(
      { cacheKey },
      {
        $set: {
          cacheKey,
          payload,
          createdAt: now,
          expiresAt,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      },
    ).exec();
  }
}
