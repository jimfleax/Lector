import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface AiUsageDoc {
  _id: Types.ObjectId;
  bucketKey: string;
  requestCount: number;
  tokenCount: number;
  cacheHitCount: number;
  expiresAt: Date;
}

export const aiUsageSchema = new Schema<AiUsageDoc>(
  {
    bucketKey: { type: String, required: true, maxlength: 256 },
    requestCount: { type: Number, required: true, default: 0, min: 0 },
    tokenCount: { type: Number, required: true, default: 0, min: 0 },
    cacheHitCount: { type: Number, required: true, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: "ai_usage",
    timestamps: false,
  },
);

aiUsageSchema.index({ bucketKey: 1 }, { unique: true, name: "uniq_ai_usage_bucket_key" });
aiUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_ai_usage_expires_at" });

export const AiUsageModel: Model<AiUsageDoc> =
  (mongoose.models.AiUsage as Model<AiUsageDoc> | undefined) ??
  mongoose.model<AiUsageDoc>("AiUsage", aiUsageSchema);
