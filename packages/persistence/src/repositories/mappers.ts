import {
  type ExternalIdentityRecord,
  isProgressDisplayMetric,
  isValidReadingSpeedWpm,
  type PublicId,
  type SessionRecord,
  type UserEligibility,
  type UserPreferences,
  type UserRecord,
} from "@lector/domain";
import type {
  ExternalIdentityDoc,
  SessionDoc,
  UserDoc,
  UserEligibilityDoc,
  UserPreferencesDoc,
} from "../models/index.js";

function mapPreferences(doc: UserPreferencesDoc | undefined): UserPreferences {
  if (doc === undefined) {
    return {};
  }
  const prefs: {
    theme?: UserPreferences["theme"];
    language?: string;
    defaultReaderSettings?: Readonly<Record<string, unknown>>;
    privacy?: Readonly<Record<string, boolean>>;
    offlineRetentionDays?: UserPreferences["offlineRetentionDays"];
    progressMetric?: UserPreferences["progressMetric"];
    readingSpeedWpm?: number;
    driveAutoUpload?: boolean;
  } = {};
  if (doc.theme !== undefined) {
    prefs.theme = doc.theme;
  }
  if (doc.language !== undefined) {
    prefs.language = doc.language;
  }
  if (doc.defaultReaderSettings !== undefined) {
    prefs.defaultReaderSettings = { ...doc.defaultReaderSettings };
  }
  if (doc.privacy !== undefined) {
    prefs.privacy = { ...doc.privacy };
  }
  if (
    doc.offlineRetentionDays === 3 ||
    doc.offlineRetentionDays === 7 ||
    doc.offlineRetentionDays === 14 ||
    doc.offlineRetentionDays === 30
  ) {
    prefs.offlineRetentionDays = doc.offlineRetentionDays;
  }
  if (isProgressDisplayMetric(doc.progressMetric)) {
    prefs.progressMetric = doc.progressMetric;
  }
  if (isValidReadingSpeedWpm(doc.readingSpeedWpm)) {
    prefs.readingSpeedWpm = Math.round(doc.readingSpeedWpm);
  }
  if (typeof doc.driveAutoUpload === "boolean") {
    prefs.driveAutoUpload = doc.driveAutoUpload;
  }
  return prefs;
}

function mapEligibility(doc: UserEligibilityDoc | undefined): UserEligibility {
  if (doc === undefined) {
    return {};
  }
  const eligibility: {
    adultAttestedAt?: Date;
    alphaPolicyVersion?: string;
  } = {};
  if (doc.adultAttestedAt !== undefined) {
    eligibility.adultAttestedAt = new Date(doc.adultAttestedAt.getTime());
  }
  if (doc.alphaPolicyVersion !== undefined) {
    eligibility.alphaPolicyVersion = doc.alphaPolicyVersion;
  }
  return eligibility;
}

export function toUserRecord(doc: Omit<UserDoc, "_id"> & { _id?: unknown }): UserRecord {
  const record: {
    publicId: PublicId;
    status: UserRecord["status"];
    displayName?: string;
    email?: string;
    avatarUrl?: string;
    interests: readonly string[];
    preferences: UserPreferences;
    eligibility: UserEligibility;
    createdAt: Date;
    updatedAt: Date;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    status: doc.status,
    interests: [...doc.interests],
    preferences: mapPreferences(doc.preferences),
    eligibility: mapEligibility(doc.eligibility),
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.displayName !== undefined) {
    record.displayName = doc.displayName;
  }
  if (doc.email !== undefined) {
    record.email = doc.email;
  }
  if (doc.avatarUrl !== undefined) {
    record.avatarUrl = doc.avatarUrl;
  }
  return record;
}

export function toExternalIdentityRecord(
  doc: Omit<ExternalIdentityDoc, "_id" | "userId"> & { _id?: unknown; userId?: unknown },
  userPublicId: PublicId,
): ExternalIdentityRecord {
  const record: {
    userId: PublicId;
    provider: ExternalIdentityRecord["provider"];
    providerSubject: string;
    email?: string;
    emailVerified?: boolean;
    displayName?: string;
    avatarUrl?: string;
    createdAt: Date;
    updatedAt: Date;
  } = {
    userId: userPublicId,
    provider: doc.provider,
    providerSubject: doc.providerSubject,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
  };
  if (doc.email !== undefined) {
    record.email = doc.email;
  }
  if (doc.emailVerified !== undefined) {
    record.emailVerified = doc.emailVerified;
  }
  if (doc.displayName !== undefined) {
    record.displayName = doc.displayName;
  }
  if (doc.avatarUrl !== undefined) {
    record.avatarUrl = doc.avatarUrl;
  }
  return record;
}

export function toSessionRecord(
  doc: Omit<SessionDoc, "_id" | "userId"> & { _id?: unknown; userId?: unknown },
  userPublicId: PublicId,
): SessionRecord {
  const record: {
    publicId: PublicId;
    tokenHash: string;
    userId: PublicId;
    platform: SessionRecord["platform"];
    sessionVersion: number;
    deviceLabel?: string;
    issuedAt: Date;
    lastUsedAt: Date;
    expiresAt: Date;
    revokedAt?: Date;
  } = {
    publicId: doc.publicId,
    tokenHash: doc.tokenHash,
    userId: userPublicId,
    platform: doc.platform,
    sessionVersion: doc.sessionVersion,
    issuedAt: new Date(doc.issuedAt.getTime()),
    lastUsedAt: new Date(doc.lastUsedAt.getTime()),
    expiresAt: new Date(doc.expiresAt.getTime()),
  };
  if (doc.deviceLabel !== undefined) {
    record.deviceLabel = doc.deviceLabel;
  }
  if (doc.revokedAt !== undefined) {
    record.revokedAt = new Date(doc.revokedAt.getTime());
  }
  return record;
}
