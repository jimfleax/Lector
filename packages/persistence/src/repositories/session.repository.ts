import { NotFoundError, type SessionRepository } from "@lector/application";
import type { PublicId, SessionRecord } from "@lector/domain";
import type { Types } from "mongoose";
import { SessionModel, UserModel, type SessionDoc, type UserDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { toSessionRecord } from "./mappers.js";

async function resolveUserObjectId(ownerId: PublicId): Promise<Types.ObjectId | null> {
  const userDoc = await UserModel.findOne({ publicId: ownerId }, { _id: 1 })
    .lean<Pick<UserDoc, "_id">>()
    .exec();
  return userDoc === null ? null : userDoc._id;
}

export class MongoSessionRepository implements SessionRepository {
  async create(session: SessionRecord): Promise<SessionRecord> {
    const userDoc = await UserModel.findOne({ publicId: session.userId }, { _id: 1, publicId: 1 })
      .lean<Pick<UserDoc, "_id" | "publicId">>()
      .exec();
    if (userDoc === null) {
      throw new NotFoundError("Referenced user not found");
    }

    const payload: Record<string, unknown> = {
      publicId: session.publicId,
      tokenHash: session.tokenHash,
      userId: userDoc._id,
      platform: session.platform,
      sessionVersion: session.sessionVersion,
      issuedAt: session.issuedAt,
      lastUsedAt: session.lastUsedAt,
      expiresAt: session.expiresAt,
    };
    if (session.deviceLabel !== undefined) {
      payload.deviceLabel = session.deviceLabel;
    }
    if (session.revokedAt !== undefined) {
      payload.revokedAt = session.revokedAt;
    }

    try {
      const created = await SessionModel.create(payload);
      return toSessionRecord(created.toObject(), userDoc.publicId);
    } catch (error) {
      translatePersistenceError(error, "Session with this identifier or tokenHash already exists");
    }
  }

  async findByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const doc = await SessionModel.findOne({ tokenHash }).lean<SessionDoc>().exec();
    if (doc === null) {
      return null;
    }
    const userDoc = await UserModel.findById(doc.userId, { publicId: 1 })
      .lean<Pick<UserDoc, "publicId">>()
      .exec();
    if (userDoc === null) {
      return null;
    }
    return toSessionRecord(doc, userDoc.publicId);
  }

  async findByPublicId(ownerId: PublicId, sessionId: PublicId): Promise<SessionRecord | null> {
    const userObjectId = await resolveUserObjectId(ownerId);
    if (userObjectId === null) {
      return null;
    }
    const doc = await SessionModel.findOne({ userId: userObjectId, publicId: sessionId })
      .lean<SessionDoc>()
      .exec();
    return doc === null ? null : toSessionRecord(doc, ownerId);
  }

  async touchLastUsed(ownerId: PublicId, sessionId: PublicId, lastUsedAt: Date): Promise<void> {
    const userObjectId = await resolveUserObjectId(ownerId);
    if (userObjectId === null) {
      return;
    }
    await SessionModel.updateOne(
      { userId: userObjectId, publicId: sessionId, revokedAt: { $exists: false } },
      { $set: { lastUsedAt } },
    ).exec();
  }

  async revoke(ownerId: PublicId, sessionId: PublicId, revokedAt: Date): Promise<boolean> {
    const userObjectId = await resolveUserObjectId(ownerId);
    if (userObjectId === null) {
      return false;
    }
    const result = await SessionModel.updateOne(
      { userId: userObjectId, publicId: sessionId, revokedAt: { $exists: false } },
      { $set: { revokedAt } },
    ).exec();
    return result.modifiedCount > 0;
  }

  async revokeAllForUser(ownerId: PublicId, revokedAt: Date): Promise<number> {
    const userObjectId = await resolveUserObjectId(ownerId);
    if (userObjectId === null) {
      return 0;
    }
    const result = await SessionModel.updateMany(
      { userId: userObjectId, revokedAt: { $exists: false } },
      { $set: { revokedAt } },
    ).exec();
    return result.modifiedCount;
  }
}
