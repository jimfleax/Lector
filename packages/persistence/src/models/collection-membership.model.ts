import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface CollectionMembershipDoc {
  _id: Types.ObjectId;
  ownerId: string;
  collectionId: string;
  bookId: string;
  order?: number;
  addedAt: Date;
}

export const collectionMembershipSchema = new Schema<CollectionMembershipDoc>(
  {
    ownerId: { type: String, required: true, maxlength: 128 },
    collectionId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, required: true, maxlength: 128 },
    order: { type: Number },
    addedAt: { type: Date, required: true },
  },
  {
    collection: "collection_memberships",
    timestamps: false,
  },
);

collectionMembershipSchema.index(
  { ownerId: 1, collectionId: 1, bookId: 1 },
  { unique: true, name: "uniq_memberships_owner_collection_book" },
);
collectionMembershipSchema.index({ ownerId: 1, bookId: 1 }, { name: "idx_memberships_owner_book" });
collectionMembershipSchema.index(
  { ownerId: 1, addedAt: 1 },
  { name: "idx_memberships_owner_added" },
);

export const CollectionMembershipModel: Model<CollectionMembershipDoc> =
  (mongoose.models.CollectionMembership as Model<CollectionMembershipDoc> | undefined) ??
  mongoose.model<CollectionMembershipDoc>("CollectionMembership", collectionMembershipSchema);
