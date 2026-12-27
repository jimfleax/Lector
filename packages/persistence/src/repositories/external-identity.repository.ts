import {
  NotFoundError,
  type ExternalIdentityMetadataPatch,
  type ExternalIdentityRepository,
} from "@lector/application";
import type { ExternalIdentityProvider, ExternalIdentityRecord } from "@lector/domain";
import {
  ExternalIdentityModel,
  UserModel,
  type ExternalIdentityDoc,
  type UserDoc,
} from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { toExternalIdentityRecord } from "./mappers.js";

export class MongoExternalIdentityRepository implements ExternalIdentityRepository {
  async findByProviderSubject(
    provider: ExternalIdentityProvider,
    providerSubject: string,
  ): Promise<ExternalIdentityRecord | null> {
    const doc = await ExternalIdentityModel.findOne({ provider, providerSubject })
      .lean<ExternalIdentityDoc>()
      .exec();
    if (doc === null) {
      return null;
    }
    const userDoc = await UserModel.findById(doc.userId, { publicId: 1 })
      .lean<Pick<UserDoc, "publicId">>()
      .exec();
    if (userDoc === null) {
      return null;
    }
    return toExternalIdentityRecord(doc, userDoc.publicId);
  }

  async create(identity: ExternalIdentityRecord): Promise<ExternalIdentityRecord> {
    const userDoc = await UserModel.findOne({ publicId: identity.userId }, { _id: 1, publicId: 1 })
      .lean<Pick<UserDoc, "_id" | "publicId">>()
      .exec();
    if (userDoc === null) {
      throw new NotFoundError("Referenced user not found");
    }

    const payload: Record<string, unknown> = {
      userId: userDoc._id,
      provider: identity.provider,
      providerSubject: identity.providerSubject,
      createdAt: identity.createdAt,
      updatedAt: identity.updatedAt,
    };
    if (identity.email !== undefined) {
      payload.email = identity.email;
    }
    if (identity.emailVerified !== undefined) {
      payload.emailVerified = identity.emailVerified;
    }
    if (identity.displayName !== undefined) {
      payload.displayName = identity.displayName;
    }
    if (identity.avatarUrl !== undefined) {
      payload.avatarUrl = identity.avatarUrl;
    }

    try {
      const created = await ExternalIdentityModel.create(payload);
      return toExternalIdentityRecord(created.toObject(), userDoc.publicId);
    } catch (error) {
      translatePersistenceError(error, "External identity already linked");
    }
  }

  async updateMetadata(
    provider: ExternalIdentityProvider,
    providerSubject: string,
    patch: ExternalIdentityMetadataPatch,
  ): Promise<ExternalIdentityRecord | null> {
    const setFields: Record<string, unknown> = {
      updatedAt: patch.updatedAt,
    };
    if (patch.email !== undefined) {
      setFields.email = patch.email;
    }
    if (patch.emailVerified !== undefined) {
      setFields.emailVerified = patch.emailVerified;
    }
    if (patch.displayName !== undefined) {
      setFields.displayName = patch.displayName;
    }
    if (patch.avatarUrl !== undefined) {
      setFields.avatarUrl = patch.avatarUrl;
    }

    const updated = await ExternalIdentityModel.findOneAndUpdate(
      { provider, providerSubject },
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<ExternalIdentityDoc>()
      .exec();
    if (updated === null) {
      return null;
    }
    const userDoc = await UserModel.findById(updated.userId, { publicId: 1 })
      .lean<Pick<UserDoc, "publicId">>()
      .exec();
    if (userDoc === null) {
      return null;
    }
    return toExternalIdentityRecord(updated, userDoc.publicId);
  }
}
