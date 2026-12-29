import type { UserRepository, UserUpdatePatch } from "@lector/application";
import type { PublicId, UserRecord, UserStatus } from "@lector/domain";
import { UserModel, type UserDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import { toUserRecord } from "./mappers.js";

export class MongoUserRepository implements UserRepository {
  async findByPublicId(ownerId: PublicId): Promise<UserRecord | null> {
    const doc = await UserModel.findOne({ publicId: ownerId }).lean<UserDoc>().exec();
    return doc === null ? null : toUserRecord(doc);
  }

  async create(user: UserRecord): Promise<UserRecord> {
    const payload: Record<string, unknown> = {
      publicId: user.publicId,
      status: user.status,
      interests: [...user.interests],
      preferences: { ...user.preferences },
      eligibility: { ...user.eligibility },
      schemaVersion: user.schemaVersion,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    if (user.displayName !== undefined) {
      payload.displayName = user.displayName;
    }
    if (user.email !== undefined) {
      payload.email = user.email;
    }
    if (user.avatarUrl !== undefined) {
      payload.avatarUrl = user.avatarUrl;
    }
    try {
      const created = await UserModel.create(payload);
      return toUserRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "User with this publicId already exists");
    }
  }

  async update(ownerId: PublicId, patch: UserUpdatePatch): Promise<UserRecord | null> {
    const setFields: Record<string, unknown> = {
      updatedAt: patch.updatedAt,
    };
    if (patch.displayName !== undefined) {
      setFields.displayName = patch.displayName;
    }
    if (patch.avatarUrl !== undefined) {
      setFields.avatarUrl = patch.avatarUrl;
    }
    if (patch.interests !== undefined) {
      setFields.interests = [...patch.interests];
    }
    if (patch.preferences !== undefined) {
      if (patch.preferences.theme !== undefined) {
        setFields["preferences.theme"] = patch.preferences.theme;
      }
      if (patch.preferences.language !== undefined) {
        setFields["preferences.language"] = patch.preferences.language;
      }
      if (patch.preferences.defaultReaderSettings !== undefined) {
        setFields["preferences.defaultReaderSettings"] = {
          ...patch.preferences.defaultReaderSettings,
        };
      }
      if (patch.preferences.privacy !== undefined) {
        setFields["preferences.privacy"] = { ...patch.preferences.privacy };
      }
      if (patch.preferences.offlineRetentionDays !== undefined) {
        setFields["preferences.offlineRetentionDays"] = patch.preferences.offlineRetentionDays;
      }
      if (patch.preferences.progressMetric !== undefined) {
        setFields["preferences.progressMetric"] = patch.preferences.progressMetric;
      }
      if (patch.preferences.readingSpeedWpm !== undefined) {
        setFields["preferences.readingSpeedWpm"] = patch.preferences.readingSpeedWpm;
      }
      if (patch.preferences.driveAutoUpload !== undefined) {
        setFields["preferences.driveAutoUpload"] = patch.preferences.driveAutoUpload;
      }
    }
    if (patch.eligibility !== undefined) {
      if (patch.eligibility.adultAttestedAt !== undefined) {
        setFields["eligibility.adultAttestedAt"] = patch.eligibility.adultAttestedAt;
      }
      if (patch.eligibility.alphaPolicyVersion !== undefined) {
        setFields["eligibility.alphaPolicyVersion"] = patch.eligibility.alphaPolicyVersion;
      }
    }

    const updated = await UserModel.findOneAndUpdate(
      { publicId: ownerId },
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<UserDoc>()
      .exec();
    return updated === null ? null : toUserRecord(updated);
  }

  async updateStatus(
    ownerId: PublicId,
    status: UserStatus,
    updatedAt: Date,
  ): Promise<UserRecord | null> {
    const updated = await UserModel.findOneAndUpdate(
      { publicId: ownerId },
      { $set: { status, updatedAt } },
      { returnDocument: "after", runValidators: true },
    )
      .lean<UserDoc>()
      .exec();
    return updated === null ? null : toUserRecord(updated);
  }
}
