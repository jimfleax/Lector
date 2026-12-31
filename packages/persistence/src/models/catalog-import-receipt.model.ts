import mongoose, { Schema, type Model, type Types } from "mongoose";

export type CatalogImportReceiptStatus = "applied" | "duplicate" | "conflict" | "rejected";

export interface CatalogImportReceiptDoc {
  _id: Types.ObjectId;
  ownerId: string;
  operationId: string;
  catalogId?: string | null;
  sha256: string;
  bookPublicId: string;
  status: CatalogImportReceiptStatus;
  createdAt: Date;
  updatedAt: Date;
}

export const catalogImportReceiptSchema = new Schema<CatalogImportReceiptDoc>(
  {
    ownerId: { type: String, required: true, maxlength: 128 },
    operationId: { type: String, required: true, maxlength: 128 },
    catalogId: { type: String, maxlength: 256, default: null },
    sha256: { type: String, required: true, maxlength: 128 },
    bookPublicId: { type: String, required: true, maxlength: 128 },
    status: {
      type: String,
      enum: ["applied", "duplicate", "conflict", "rejected"],
      required: true,
      default: "applied",
    },
  },
  {
    collection: "catalog_import_receipts",
    timestamps: true,
  },
);

catalogImportReceiptSchema.index(
  { ownerId: 1, operationId: 1 },
  { unique: true, name: "uniq_catalog_import_receipts_owner_operation_id" },
);

export const CatalogImportReceiptModel: Model<CatalogImportReceiptDoc> =
  (mongoose.models.CatalogImportReceipt as Model<CatalogImportReceiptDoc> | undefined) ??
  mongoose.model<CatalogImportReceiptDoc>("CatalogImportReceipt", catalogImportReceiptSchema);
