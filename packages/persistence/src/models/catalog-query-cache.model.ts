import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface CatalogQueryCacheDoc {
  _id: Types.ObjectId;
  cacheKey: string;
  payload: unknown;
  createdAt: Date;
  expiresAt: Date;
}

export const catalogQueryCacheSchema = new Schema<CatalogQueryCacheDoc>(
  {
    cacheKey: { type: String, required: true, maxlength: 128 },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: "catalog_query_cache",
    timestamps: false,
  },
);

catalogQueryCacheSchema.index(
  { cacheKey: 1 },
  { unique: true, name: "uniq_catalog_query_cache_key" },
);
catalogQueryCacheSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "ttl_catalog_query_cache_expires_at" },
);

export const CatalogQueryCacheModel: Model<CatalogQueryCacheDoc> =
  (mongoose.models.CatalogQueryCache as Model<CatalogQueryCacheDoc> | undefined) ??
  mongoose.model<CatalogQueryCacheDoc>("CatalogQueryCache", catalogQueryCacheSchema);
