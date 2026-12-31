import {
  ALL_CATALOG_SOURCES,
  type BookFormat,
  type BookSourceKind,
  type BookSourceType,
  type CatalogLicenseStatus,
  type CatalogSource,
  type ReadingStatus,
} from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface BookSourceDoc {
  kind: BookSourceKind;
  deviceId?: string;
  driveFileId?: string;
  driveRevisionId?: string;
  isLectorManaged?: boolean;
  importedAt: Date;
}

export interface BookCoverDoc {
  source: string;
  driveFileId?: string;
}

export interface BookCatalogProvenanceDoc {
  catalogId: string;
  source: CatalogSource;
  externalId: string;
  assetId: string;
  licenseStatus: CatalogLicenseStatus;
  attributionUrl: string;
  originalFilename: string;
  sha256: string;
  importedAt: string;
}

export interface BookDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  title: string;
  authors: string[];
  description?: string;
  language?: string;
  format: BookFormat;
  originalFileName?: string;
  fileSizeBytes?: number;
  contentFingerprint?: string;
  cover?: BookCoverDoc;
  sources: BookSourceDoc[];
  sourceType?: BookSourceType;
  catalogProvenance?: BookCatalogProvenanceDoc;
  status: ReadingStatus;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  revision?: number;
  schemaVersion: number;
}

const bookSourceSchema = new Schema<BookSourceDoc>(
  {
    kind: {
      type: String,
      enum: ["google_drive", "desktop_local", "web_upload"],
      required: true,
    },
    deviceId: { type: String, maxlength: 128 },
    driveFileId: { type: String, maxlength: 256 },
    driveRevisionId: { type: String, maxlength: 256 },
    isLectorManaged: { type: Boolean },
    importedAt: { type: Date, required: true },
  },
  { _id: false },
);

const bookCoverSchema = new Schema<BookCoverDoc>(
  {
    source: { type: String, required: true, maxlength: 2048 },
    driveFileId: { type: String, maxlength: 256 },
  },
  { _id: false },
);

const bookCatalogProvenanceSchema = new Schema<BookCatalogProvenanceDoc>(
  {
    catalogId: { type: String, required: true, maxlength: 256 },
    source: { type: String, enum: [...ALL_CATALOG_SOURCES], required: true },
    externalId: { type: String, required: true, maxlength: 256 },
    assetId: { type: String, required: true, maxlength: 256 },
    licenseStatus: { type: String, enum: ["public_domain", "open_access"], required: true },
    attributionUrl: { type: String, required: true, maxlength: 2048 },
    originalFilename: { type: String, required: true, maxlength: 255 },
    sha256: { type: String, required: true, maxlength: 128 },
    importedAt: { type: String, required: true, maxlength: 64 },
  },
  { _id: false },
);

export const bookSchema = new Schema<BookDoc>(
  {
    publicId: { type: String, required: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    title: { type: String, required: true, maxlength: 500 },
    authors: { type: [String], required: true, default: [] },
    description: { type: String, maxlength: 10000 },
    language: { type: String, maxlength: 32 },
    format: { type: String, enum: ["epub", "pdf", "txt", "html"], required: true },
    originalFileName: { type: String, maxlength: 255 },
    fileSizeBytes: { type: Number, min: 0 },
    contentFingerprint: { type: String, maxlength: 256 },
    cover: { type: bookCoverSchema },
    sources: { type: [bookSourceSchema], required: true, default: [] },
    sourceType: { type: String, enum: ["upload", "drive_picker", "open_catalog"] },
    catalogProvenance: { type: bookCatalogProvenanceSchema },
    status: {
      type: String,
      enum: ["want_to_read", "reading", "finished", "archived"],
      required: true,
      default: "want_to_read",
    },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    deletedAt: { type: Date, default: null },
    revision: { type: Number, min: 0, default: 1 },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "books",
    timestamps: false,
  },
);

bookSchema.index({ ownerId: 1, updatedAt: -1 }, { name: "idx_books_owner_updated" });
bookSchema.index(
  { ownerId: 1, updatedAt: 1, publicId: 1 },
  { name: "idx_books_owner_updated_public_asc" },
);
bookSchema.index({ ownerId: 1, publicId: 1 }, { unique: true, name: "uniq_books_owner_public_id" });
bookSchema.index(
  { ownerId: 1, contentFingerprint: 1 },
  {
    unique: true,
    name: "uniq_books_owner_content_fingerprint",
    partialFilterExpression: {
      contentFingerprint: { $type: "string" },
      deletedAt: null,
    },
  },
);
bookSchema.index(
  { ownerId: 1, "catalogProvenance.catalogId": 1 },
  { sparse: true, name: "idx_books_owner_catalog_id" },
);
bookSchema.index(
  { deletedAt: 1 },
  {
    name: "idx_books_deleted_at_partial",
    partialFilterExpression: { deletedAt: { $type: "date" } },
  },
);

export const BookModel: Model<BookDoc> =
  (mongoose.models.Book as Model<BookDoc> | undefined) ??
  mongoose.model<BookDoc>("Book", bookSchema);
