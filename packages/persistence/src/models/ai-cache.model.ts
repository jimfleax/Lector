import { AI_CACHE_SCOPES, AI_TASKS, type AiCacheScope, type AiTask } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface AiCacheDoc {
  _id: Types.ObjectId;
  cacheKey: string;
  scope: AiCacheScope;
  ownerId?: string;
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
}

export const aiCacheSchema = new Schema<AiCacheDoc>(
  {
    cacheKey: { type: String, required: true, maxlength: 256 },
    scope: {
      type: String,
      enum: [...AI_CACHE_SCOPES],
      required: true,
    },
    ownerId: {
      type: String,
      maxlength: 128,
      required: function (this: AiCacheDoc): boolean {
        return this.scope === "user_private";
      },
    },
    task: {
      type: String,
      enum: [...AI_TASKS],
      required: true,
    },
    sourceLanguage: { type: String, required: true, maxlength: 16 },
    targetLanguage: { type: String, required: true, maxlength: 16 },
    modelId: { type: String, required: true, maxlength: 128 },
    providerSlug: { type: String, required: true, maxlength: 64 },
    promptVersion: { type: String, required: true, maxlength: 64 },
    policyVersion: { type: String, required: true, maxlength: 64 },
    normalizedInputHash: { type: String, required: true, maxlength: 128 },
    responseText: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: "ai_cache",
    timestamps: false,
  },
);

aiCacheSchema.index({ cacheKey: 1 }, { unique: true, name: "uniq_ai_cache_key" });
aiCacheSchema.index(
  { scope: 1, ownerId: 1, cacheKey: 1 },
  { name: "idx_ai_cache_scope_owner_key" },
);
aiCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_ai_cache_expires_at" });

export const AiCacheModel: Model<AiCacheDoc> =
  (mongoose.models.AiCache as Model<AiCacheDoc> | undefined) ??
  mongoose.model<AiCacheDoc>("AiCache", aiCacheSchema);
