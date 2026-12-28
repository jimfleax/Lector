import { ALL_CATALOG_SOURCES, type CatalogSource } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export const CATALOG_CIRCUIT_STATES = ["closed", "open", "half_open"] as const;
export type CatalogCircuitState = (typeof CATALOG_CIRCUIT_STATES)[number];

export interface CatalogProviderStateDoc {
  _id: Types.ObjectId;
  provider: CatalogSource;
  windowStart: Date;
  requestCount: number;
  consecutiveFailures: number;
  circuitState: CatalogCircuitState;
  openUntil?: Date | null;
  lastDumpChecksum?: string;
  lastSyncedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export const catalogProviderStateSchema = new Schema<CatalogProviderStateDoc>(
  {
    provider: { type: String, enum: [...ALL_CATALOG_SOURCES], required: true },
    windowStart: { type: Date, required: true },
    requestCount: { type: Number, required: true, min: 0, default: 0 },
    consecutiveFailures: { type: Number, required: true, min: 0, default: 0 },
    circuitState: {
      type: String,
      enum: [...CATALOG_CIRCUIT_STATES],
      required: true,
      default: "closed",
    },
    openUntil: { type: Date, default: null },
    lastDumpChecksum: { type: String, maxlength: 128 },
    lastSyncedAt: { type: Date, default: null },
  },
  {
    collection: "catalog_provider_state",
    timestamps: true,
  },
);

catalogProviderStateSchema.index(
  { provider: 1 },
  { unique: true, name: "uniq_catalog_provider_state_provider" },
);

export const CatalogProviderStateModel: Model<CatalogProviderStateDoc> =
  (mongoose.models.CatalogProviderState as Model<CatalogProviderStateDoc> | undefined) ??
  mongoose.model<CatalogProviderStateDoc>("CatalogProviderState", catalogProviderStateSchema);
