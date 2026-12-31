import {
  DRIVE_PROVIDER_GOOGLE,
  type DriveConnectionStatus,
  type DriveCredentialRecord,
  type DriveProvider,
  type EncryptedTokenEnvelope,
  type PublicId,
} from "@lector/domain";
import { DriveCredentialModel, type DriveCredentialDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";

export interface UpsertDriveCredentialInput {
  readonly userId: PublicId;
  readonly provider?: DriveProvider;
  readonly encryptedRefreshToken: EncryptedTokenEnvelope | null;
  readonly grantedScopes: readonly string[];
  readonly status: DriveConnectionStatus;
  readonly lectorFolderId?: string | null | undefined;
  readonly lectorBooksFolderId?: string | null | undefined;
  readonly connectedAt?: Date | null | undefined;
  readonly updatedAt: Date;
  readonly lastUsedAt?: Date | null | undefined;
  readonly revocationRequestedAt?: Date | null | undefined;
  readonly revocationAttempts?: number;
  readonly lastRevocationErrorCode?: string | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
  readonly schemaVersion?: number;
}

export interface UpdateDriveCredentialStatusInput {
  readonly status: DriveConnectionStatus;
  readonly encryptedRefreshToken?: EncryptedTokenEnvelope | null;
  readonly lectorFolderId?: string | null | undefined;
  readonly lectorBooksFolderId?: string | null | undefined;
  readonly lastUsedAt?: Date | null | undefined;
  readonly revocationRequestedAt?: Date | null | undefined;
  readonly revocationAttempts?: number;
  readonly lastRevocationErrorCode?: string | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
  readonly updatedAt: Date;
}

type DriveCredentialMapperInput = Omit<DriveCredentialDoc, "_id"> & {
  _id?: unknown;
  __v?: unknown;
};

function cloneEnvelope(
  envelope: EncryptedTokenEnvelope | null | undefined,
): EncryptedTokenEnvelope | null {
  if (envelope === null || envelope === undefined) {
    return null;
  }
  return {
    alg: envelope.alg,
    keyVersion: envelope.keyVersion,
    iv: envelope.iv,
    authTag: envelope.authTag,
    ciphertext: envelope.ciphertext,
  };
}

export function toDriveCredentialRecord(doc: DriveCredentialMapperInput): DriveCredentialRecord {
  const record: {
    userId: PublicId;
    provider: DriveProvider;
    encryptedRefreshToken: EncryptedTokenEnvelope | null;
    grantedScopes: readonly string[];
    status: DriveConnectionStatus;
    lectorFolderId?: string | undefined;
    lectorBooksFolderId?: string | undefined;
    connectedAt?: Date | undefined;
    updatedAt: Date;
    lastUsedAt?: Date | undefined;
    revocationRequestedAt?: Date | undefined;
    revocationAttempts: number;
    lastRevocationErrorCode?: string | undefined;
    lastErrorCode?: string | undefined;
    schemaVersion: number;
  } = {
    userId: doc.userId,
    provider: doc.provider,
    encryptedRefreshToken: cloneEnvelope(doc.encryptedRefreshToken),
    grantedScopes: [...doc.grantedScopes],
    status: doc.status,
    updatedAt: new Date(doc.updatedAt.getTime()),
    revocationAttempts: doc.revocationAttempts,
    schemaVersion: doc.schemaVersion,
  };

  if (typeof doc.lectorFolderId === "string") {
    record.lectorFolderId = doc.lectorFolderId;
  }
  if (typeof doc.lectorBooksFolderId === "string") {
    record.lectorBooksFolderId = doc.lectorBooksFolderId;
  }
  if (doc.connectedAt instanceof Date) {
    record.connectedAt = new Date(doc.connectedAt.getTime());
  }
  if (doc.lastUsedAt instanceof Date) {
    record.lastUsedAt = new Date(doc.lastUsedAt.getTime());
  }
  if (doc.revocationRequestedAt instanceof Date) {
    record.revocationRequestedAt = new Date(doc.revocationRequestedAt.getTime());
  }
  if (typeof doc.lastRevocationErrorCode === "string") {
    record.lastRevocationErrorCode = doc.lastRevocationErrorCode;
  }
  if (typeof doc.lastErrorCode === "string") {
    record.lastErrorCode = doc.lastErrorCode;
  }

  return record;
}

export class MongoDriveCredentialRepository {
  async findByUser(
    userId: PublicId,
    provider: DriveProvider = DRIVE_PROVIDER_GOOGLE,
  ): Promise<DriveCredentialRecord | null> {
    const doc = await DriveCredentialModel.findOne({ userId, provider })
      .lean<DriveCredentialDoc>()
      .exec();
    return doc === null ? null : toDriveCredentialRecord(doc);
  }

  async upsert(input: UpsertDriveCredentialInput): Promise<DriveCredentialRecord> {
    const provider = input.provider ?? DRIVE_PROVIDER_GOOGLE;
    const setFields: Record<string, unknown> = {
      userId: input.userId,
      provider,
      encryptedRefreshToken: cloneEnvelope(input.encryptedRefreshToken),
      grantedScopes: [...input.grantedScopes],
      status: input.status,
      lectorFolderId: input.lectorFolderId ?? null,
      lectorBooksFolderId: input.lectorBooksFolderId ?? null,
      connectedAt: input.connectedAt ?? null,
      updatedAt: input.updatedAt,
      lastUsedAt: input.lastUsedAt ?? null,
      revocationRequestedAt: input.revocationRequestedAt ?? null,
      revocationAttempts: input.revocationAttempts ?? 0,
      lastRevocationErrorCode: input.lastRevocationErrorCode ?? null,
      lastErrorCode: input.lastErrorCode ?? null,
      schemaVersion: input.schemaVersion ?? 1,
    };

    try {
      const updated = await DriveCredentialModel.findOneAndUpdate(
        { userId: input.userId, provider },
        { $set: setFields },
        { returnDocument: "after", upsert: true, runValidators: true },
      )
        .lean<DriveCredentialDoc>()
        .exec();

      if (updated === null) {
        throw new Error("Upsert drive credential returned null document");
      }
      return toDriveCredentialRecord(updated);
    } catch (error) {
      translatePersistenceError(
        error,
        "Drive credential already exists for this user and provider",
      );
    }
  }

  async updateStatus(
    userId: PublicId,
    provider: DriveProvider,
    update: UpdateDriveCredentialStatusInput,
  ): Promise<DriveCredentialRecord | null> {
    const setFields: Record<string, unknown> = {
      status: update.status,
      updatedAt: update.updatedAt,
    };

    if (update.encryptedRefreshToken !== undefined) {
      setFields.encryptedRefreshToken = cloneEnvelope(update.encryptedRefreshToken);
    }
    if (update.lectorFolderId !== undefined) {
      setFields.lectorFolderId = update.lectorFolderId;
    }
    if (update.lectorBooksFolderId !== undefined) {
      setFields.lectorBooksFolderId = update.lectorBooksFolderId;
    }
    if (update.lastUsedAt !== undefined) {
      setFields.lastUsedAt = update.lastUsedAt;
    }
    if (update.revocationRequestedAt !== undefined) {
      setFields.revocationRequestedAt = update.revocationRequestedAt;
    }
    if (update.revocationAttempts !== undefined) {
      setFields.revocationAttempts = update.revocationAttempts;
    }
    if (update.lastRevocationErrorCode !== undefined) {
      setFields.lastRevocationErrorCode = update.lastRevocationErrorCode;
    }
    if (update.lastErrorCode !== undefined) {
      setFields.lastErrorCode = update.lastErrorCode;
    }

    const updated = await DriveCredentialModel.findOneAndUpdate(
      { userId, provider },
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<DriveCredentialDoc>()
      .exec();

    return updated === null ? null : toDriveCredentialRecord(updated);
  }

  async updateFolders(
    userId: PublicId,
    provider: DriveProvider,
    folders: {
      readonly lectorFolderId: string;
      readonly lectorBooksFolderId: string;
      readonly updatedAt: Date;
    },
  ): Promise<DriveCredentialRecord | null> {
    const updated = await DriveCredentialModel.findOneAndUpdate(
      { userId, provider, status: "connected" },
      {
        $set: {
          lectorFolderId: folders.lectorFolderId,
          lectorBooksFolderId: folders.lectorBooksFolderId,
          updatedAt: folders.updatedAt,
        },
      },
      { returnDocument: "after", runValidators: true },
    )
      .lean<DriveCredentialDoc>()
      .exec();

    return updated === null ? null : toDriveCredentialRecord(updated);
  }

  async touchLastUsed(userId: PublicId, provider: DriveProvider, usedAt: Date): Promise<void> {
    await DriveCredentialModel.updateOne(
      { userId, provider },
      { $set: { lastUsedAt: usedAt, updatedAt: usedAt } },
    ).exec();
  }

  async incrementRevocationAttempt(
    userId: PublicId,
    provider: DriveProvider,
    attemptedAt: Date,
    errorCode: string,
  ): Promise<DriveCredentialRecord | null> {
    const updated = await DriveCredentialModel.findOneAndUpdate(
      { userId, provider, status: "revocation_pending" },
      {
        $inc: { revocationAttempts: 1 },
        $set: {
          lastRevocationErrorCode: errorCode,
          updatedAt: attemptedAt,
        },
      },
      { returnDocument: "after", runValidators: true },
    )
      .lean<DriveCredentialDoc>()
      .exec();

    return updated === null ? null : toDriveCredentialRecord(updated);
  }

  async deleteByUser(
    userId: PublicId,
    provider: DriveProvider = DRIVE_PROVIDER_GOOGLE,
  ): Promise<boolean> {
    const result = await DriveCredentialModel.deleteOne({ userId, provider }).exec();
    return (result.deletedCount ?? 0) > 0;
  }

  async listRevocationPending(limit = 50): Promise<DriveCredentialRecord[]> {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const docs = await DriveCredentialModel.find({ status: "revocation_pending" })
      .sort({ revocationRequestedAt: 1 })
      .limit(safeLimit)
      .lean<DriveCredentialDoc[]>()
      .exec();
    return docs.map((doc) => toDriveCredentialRecord(doc));
  }
}
