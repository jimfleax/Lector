/**
 * @lector/domain
 * Pure domain entities, value objects, and invariants.
 *
 * RULE: This package MUST NOT import Hono, Mongoose, Electron, Vite,
 * browser globals, or external provider SDKs.
 */

import type { BookFormat, ProgressDisplayMetric, PublicId, ThemePreference } from "./library.js";

export * from "./activity.js";
export * from "./ai.js";
export * from "./ai-allowlist.js";
export * from "./annotations.js";
export * from "./catalog.js";
export * from "./deletion.js";
export * from "./discovery.js";
export * from "./drive.js";
export * from "./export.js";
export * from "./library.js";
export * from "./privacy.js";
export * from "./reading-quotes.js";
export * from "./review.js";
export * from "./sync.js";
export * from "./vocabulary.js";

export type DevicePlatform = "web" | "desktop";

export interface BookIdentity {
  readonly id: PublicId;
  readonly ownerId: PublicId;
  readonly format: BookFormat;
  readonly title: string;
  readonly originalFilename: string;
}

export function normalizeProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  if (progress < 0) return 0;
  if (progress > 1) return 1;
  return progress;
}

/** Current alpha policy version required for adult-only attestation. */
export const ALPHA_POLICY_VERSION = "2026-12-alpha-1" as const;

export type UserStatus = "active" | "deleting" | "deleted" | "suspended";

export const OFFLINE_RETENTION_DAYS_OPTIONS = [3, 7, 14, 30] as const;

export type OfflineRetentionDays = (typeof OFFLINE_RETENTION_DAYS_OPTIONS)[number];

export const DEFAULT_OFFLINE_RETENTION_DAYS: OfflineRetentionDays = 3;

export function isOfflineRetentionDays(value: unknown): value is OfflineRetentionDays {
  return value === 3 || value === 7 || value === 14 || value === 30;
}

export function resolveOfflineRetentionDays(raw: unknown): OfflineRetentionDays {
  return isOfflineRetentionDays(raw) ? raw : DEFAULT_OFFLINE_RETENTION_DAYS;
}

export interface UserPreferences {
  readonly theme?: ThemePreference | undefined;
  readonly language?: string | undefined;
  readonly defaultReaderSettings?: Readonly<Record<string, unknown>> | undefined;
  readonly privacy?: Readonly<Record<string, boolean>> | undefined;
  readonly offlineRetentionDays?: OfflineRetentionDays | undefined;
  readonly progressMetric?: ProgressDisplayMetric | undefined;
  readonly readingSpeedWpm?: number | undefined;
  readonly driveAutoUpload?: boolean | undefined;
}

/**
 * Minimal adult-only alpha attestation.
 * Do NOT store date of birth or identity-document data.
 */
export interface UserEligibility {
  readonly adultAttestedAt?: Date | undefined;
  readonly alphaPolicyVersion?: string | undefined;
}

export interface UserRecord {
  readonly publicId: PublicId;
  readonly status: UserStatus;
  readonly displayName?: string | undefined;
  /** Mutable contact attribute only — never use as the stable identity key. */
  readonly email?: string | undefined;
  readonly avatarUrl?: string | undefined;
  readonly interests: readonly string[];
  readonly preferences: UserPreferences;
  readonly eligibility: UserEligibility;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly schemaVersion: number;
}

export type ExternalIdentityProvider = "google";

export interface ExternalIdentityRecord {
  readonly userId: PublicId;
  readonly provider: ExternalIdentityProvider;
  /** Stable provider subject identifier (e.g., Google `sub`). */
  readonly providerSubject: string;
  readonly email?: string | undefined;
  readonly emailVerified?: boolean | undefined;
  readonly displayName?: string | undefined;
  readonly avatarUrl?: string | undefined;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Server-managed application session record.
 * Stores only the hashed session token — never raw bearer tokens.
 */
export interface SessionRecord {
  readonly publicId: PublicId;
  readonly tokenHash: string;
  readonly userId: PublicId;
  readonly platform: DevicePlatform;
  readonly sessionVersion: number;
  readonly deviceLabel?: string | undefined;
  readonly issuedAt: Date;
  readonly lastUsedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt?: Date | undefined;
}

export function isSessionActive(
  session: Pick<SessionRecord, "expiresAt" | "revokedAt">,
  now: Date,
): boolean {
  if (session.revokedAt !== undefined) return false;
  const nowMs = now.getTime();
  const expiresMs = session.expiresAt.getTime();
  if (!Number.isFinite(nowMs) || !Number.isFinite(expiresMs)) return false;
  return expiresMs > nowMs;
}

export function isAdultAttested(user: Pick<UserRecord, "eligibility">): boolean {
  const { adultAttestedAt, alphaPolicyVersion } = user.eligibility;
  if (!(adultAttestedAt instanceof Date) || !Number.isFinite(adultAttestedAt.getTime())) {
    return false;
  }
  return alphaPolicyVersion === ALPHA_POLICY_VERSION;
}
