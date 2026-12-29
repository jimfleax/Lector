import {
  ALL_CATALOG_SOURCES,
  ENABLED_CATALOG_FORMATS,
  type CatalogAsset,
  type CatalogDeliveryMode,
  type CatalogLicenseStatus,
  type CatalogSource,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface CatalogAssetDoc {
  assetId: string;
  format: CatalogAsset["format"];
  mimeType: string;
  downloadUrl?: string;
  estimatedSizeBytes?: number;
  deliveryMode: CatalogDeliveryMode;
  directCorsAllowed: boolean;
  requiresGeneration: boolean;
  licenseLabel: string;
  verifiedAt: string;
}

export interface CatalogEntryDoc {
  _id: Types.ObjectId;
  catalogId: string;
  source: CatalogSource;
  externalId: string;
  title: string;
  normalizedTitle: string;
  authors: string[];
  languages: string[];
  subjects: string[];
  description?: string;
  publicationYear?: number;
  coverUrl?: string;
  licenseStatus: CatalogLicenseStatus;
  attributionUrl: string;
  attributionNotice?: string;
  assets: CatalogAssetDoc[];
  dedupeKey: string;
  popularityScore?: number;
  seedVersion?: string;
  verifiedAt: string;
  expiresAt?: Date | null;
}

const catalogAssetSchema = new Schema<CatalogAssetDoc>(
  {
    assetId: { type: String, required: true, maxlength: 256 },
    format: { type: String, enum: [...ENABLED_CATALOG_FORMATS], required: true },
    mimeType: { type: String, required: true, maxlength: 128 },
    downloadUrl: { type: String, maxlength: 2048 },
    estimatedSizeBytes: { type: Number, min: 0 },
    deliveryMode: { type: String, enum: ["stream", "manifest"], required: true },
    directCorsAllowed: { type: Boolean, required: true },
    requiresGeneration: { type: Boolean, required: true },
    licenseLabel: { type: String, required: true, maxlength: 256 },
    verifiedAt: { type: String, required: true, maxlength: 64 },
  },
  { _id: false },
);

export const catalogEntrySchema = new Schema<CatalogEntryDoc>(
  {
    catalogId: { type: String, required: true, maxlength: 256 },
    source: { type: String, enum: [...ALL_CATALOG_SOURCES], required: true },
    externalId: { type: String, required: true, maxlength: 256 },
    title: { type: String, required: true, maxlength: 1000 },
    normalizedTitle: { type: String, required: true, maxlength: 1000 },
    authors: { type: [String], required: true, default: [] },
    languages: { type: [String], required: true, default: [] },
    subjects: { type: [String], required: true, default: [] },
    description: { type: String, maxlength: 10000 },
    publicationYear: { type: Number },
    coverUrl: { type: String, maxlength: 2048 },
    licenseStatus: {
      type: String,
      enum: ["public_domain", "open_access"],
      required: true,
    },
    attributionUrl: { type: String, required: true, maxlength: 2048 },
    attributionNotice: { type: String, maxlength: 2000 },
    assets: { type: [catalogAssetSchema], required: true, default: [] },
    dedupeKey: { type: String, required: true, maxlength: 512 },
    popularityScore: { type: Number },
    seedVersion: { type: String, maxlength: 64 },
    verifiedAt: { type: String, required: true, maxlength: 64 },
    expiresAt: { type: Date, default: null },
  },
  {
    collection: "catalog_entries",
    timestamps: false,
  },
);

catalogEntrySchema.index(
  { source: 1, externalId: 1 },
  { unique: true, name: "uniq_catalog_entries_source_external_id" },
);
catalogEntrySchema.index(
  { catalogId: 1 },
  { unique: true, name: "uniq_catalog_entries_catalog_id" },
);
catalogEntrySchema.index(
  { languages: 1, popularityScore: -1 },
  { name: "idx_catalog_entries_lang_pop" },
);
catalogEntrySchema.index(
  { subjects: 1, popularityScore: -1 },
  { name: "idx_catalog_entries_subj_pop" },
);
catalogEntrySchema.index({ dedupeKey: 1 }, { name: "idx_catalog_entries_dedupe_key" });
catalogEntrySchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    partialFilterExpression: { expiresAt: { $type: "date" } },
    name: "ttl_catalog_entries_expires_at",
  },
);

export const CatalogEntryModel: Model<CatalogEntryDoc> =
  (mongoose.models.CatalogEntry as Model<CatalogEntryDoc> | undefined) ??
  mongoose.model<CatalogEntryDoc>("CatalogEntry", catalogEntrySchema);
