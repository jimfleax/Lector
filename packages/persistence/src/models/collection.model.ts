import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface CollectionDoc {
  _id: Types.ObjectId;
  publicId: string;
  ownerId: string;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  revision?: number;
  schemaVersion: number;
}

export const collectionSchema = new Schema<CollectionDoc>(
  {
    publicId: { type: String, required: true, maxlength: 128 },
    ownerId: { type: String, required: true, maxlength: 128 },
    name: { type: String, required: true, maxlength: 200 },
    description: { type: String, maxlength: 2000 },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    deletedAt: { type: Date, default: null },
    revision: { type: Number, min: 0, default: 1 },
    schemaVersion: { type: Number, required: true, default: 1 },
  },
  {
    collection: "collections",
    timestamps: false,
  },
);

collectionSchema.index({ ownerId: 1, updatedAt: -1 }, { name: "idx_collections_owner_updated" });
collectionSchema.index(
  { ownerId: 1, updatedAt: 1, publicId: 1 },
  { name: "idx_collections_owner_updated_public_asc" },
);
collectionSchema.index(
  { ownerId: 1, publicId: 1 },
  { unique: true, name: "uniq_collections_owner_public_id" },
);
collectionSchema.index(
  { deletedAt: 1 },
  {
    name: "idx_collections_deleted_at_partial",
    partialFilterExpression: { deletedAt: { $type: "date" } },
  },
);

export const CollectionModel: Model<CollectionDoc> =
  (mongoose.models.Collection as Model<CollectionDoc> | undefined) ??
  mongoose.model<CollectionDoc>("Collection", collectionSchema);
