/**
 * @lector/domain — Google Drive connection, encrypted credential envelope,
 * folder metadata, download ticket claims, and pure policy guards.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

import type { BookFormat, BookRecord, BookSource, PublicId, ValidationResult } from "./library.js";

export const DRIVE_PROVIDER_GOOGLE = "google_drive" as const;
export type DriveProvider = typeof DRIVE_PROVIDER_GOOGLE;

/** Initial Drive OAuth scope — strictly drive.file only (T-30). */
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file" as const;
export const DRIVE_REQUIRED_SCOPES = [DRIVE_FILE_SCOPE] as const;

/** Hard binary size ceiling matching reader-core import limits (50 MiB, D-56 / A1). */
export const DRIVE_MAX_BINARY_BYTES = 50 * 1024 * 1024;

export const DRIVE_ROOT_FOLDER_NAME = "Lector" as const;
export const DRIVE_BOOKS_FOLDER_NAME = "Books" as const;

export const DRIVE_CONNECTION_STATUSES = [
  "connected",
  "revocation_pending",
  "disconnected",
  "error",
] as const;
export type DriveConnectionStatus = (typeof DRIVE_CONNECTION_STATUSES)[number];

/**
 * AES-256-GCM envelope for encrypted refresh tokens at rest.
 * Never store or represent plaintext Google tokens in persisted records.
 */
export interface EncryptedTokenEnvelope {
  readonly alg: "aes-256-gcm";
  readonly keyVersion: number;
  readonly iv: string;
  readonly authTag: string;
  readonly ciphertext: string;
}

export interface DriveCredentialRecord {
  readonly userId: PublicId;
  readonly provider: DriveProvider;
  readonly encryptedRefreshToken: EncryptedTokenEnvelope | null;
  readonly grantedScopes: readonly string[];
  readonly status: DriveConnectionStatus;
  readonly lectorFolderId?: string | undefined;
  readonly lectorBooksFolderId?: string | undefined;
  readonly connectedAt?: Date | undefined;
  readonly updatedAt: Date;
  readonly lastUsedAt?: Date | undefined;
  readonly revocationRequestedAt?: Date | undefined;
  readonly revocationAttempts: number;
  readonly lastRevocationErrorCode?: string | undefined;
  readonly lastErrorCode?: string | undefined;
  readonly schemaVersion: number;
}

export interface DriveFolderInfo {
  readonly rootFolderId: string;
  readonly booksFolderId: string;
  readonly created: boolean;
}

export interface DownloadTicketClaims {
  readonly userId: PublicId;
  readonly bookId: PublicId;
  readonly driveFileId: string;
  readonly exp: number;
  readonly jti?: string | undefined;
}

const DRIVE_SCOPE_PREFIX = "https://www.googleapis.com/auth/drive";

const DRIVE_MIME_TO_FORMAT: Readonly<Record<string, BookFormat>> = {
  "application/epub+zip": "epub",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/html": "html",
  "application/xhtml+xml": "html",
};

const DRIVE_EXT_TO_FORMAT: Readonly<Record<string, BookFormat>> = {
  ".epub": "epub",
  ".pdf": "pdf",
  ".txt": "txt",
  ".html": "html",
  ".htm": "html",
};

export function isDriveConnectionStatus(value: string): value is DriveConnectionStatus {
  return (DRIVE_CONNECTION_STATUSES as readonly string[]).includes(value);
}

/** Drive operations are permitted only when connection status is "connected". */
export function isDriveActionAllowed(status: DriveConnectionStatus): boolean {
  return status === "connected";
}

export function hasRequiredDriveScope(scopes: readonly string[]): boolean {
  return scopes.some((scope) => scope.trim() === DRIVE_FILE_SCOPE);
}

function isDisallowedDriveScope(scope: string): boolean {
  if (scope === DRIVE_FILE_SCOPE) return false;
  if (scope.startsWith(DRIVE_SCOPE_PREFIX)) return true;
  if (scope === "drive" || scope.startsWith("drive.")) return true;
  return false;
}

/**
 * Validates that granted OAuth scopes include `drive.file` and do NOT include
 * any broader or full-Drive scopes (e.g., `auth/drive`, `auth/drive.readonly`).
 */
export function validateDriveScopeOnlyDriveFile(
  scopes: readonly string[],
): ValidationResult<readonly string[]> {
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const raw of scopes) {
    const scope = raw.trim();
    if (scope.length === 0) continue;
    if (isDisallowedDriveScope(scope)) {
      return {
        ok: false,
        reason: `Disallowed Google Drive scope requested or granted: ${scope}`,
      };
    }
    if (!seen.has(scope)) {
      seen.add(scope);
      normalized.push(scope);
    }
  }

  if (!seen.has(DRIVE_FILE_SCOPE)) {
    return {
      ok: false,
      reason: `Required Google Drive scope missing: ${DRIVE_FILE_SCOPE}`,
    };
  }

  return { ok: true, value: normalized };
}

/**
 * A Drive file may be deleted ONLY when explicitly confirmed AND sourced from
 * a Lector-managed Google Drive upload (`isLectorManaged === true`).
 */
export function canDeleteDriveFile(
  source: Pick<BookSource, "kind" | "isLectorManaged"> | null | undefined,
  confirmed: boolean,
): boolean {
  if (!confirmed) return false;
  if (source === null || source === undefined) return false;
  return source.kind === "google_drive" && source.isLectorManaged === true;
}

export function isLectorManagedDriveFile(
  book: Pick<BookRecord, "sources">,
  driveFileId: string,
): boolean {
  return book.sources.some(
    (source) =>
      source.kind === "google_drive" &&
      source.driveFileId === driveFileId &&
      source.isLectorManaged === true,
  );
}

/**
 * Maps a Drive MIME type or filename extension to an Alpha-supported format.
 * Rejects unsupported/non-Alpha formats (returns null).
 */
export function mapDriveMimeOrExtToAlphaFormat(
  mimeType?: string | undefined,
  fileName?: string | undefined,
): BookFormat | null {
  if (typeof mimeType === "string") {
    const baseMime = (mimeType.split(";")[0] ?? "").trim().toLowerCase();
    const mapped = DRIVE_MIME_TO_FORMAT[baseMime];
    if (mapped !== undefined) return mapped;
  }

  if (typeof fileName === "string") {
    const trimmed = fileName.trim().toLowerCase();
    const lastDot = trimmed.lastIndexOf(".");
    if (lastDot > 0) {
      const ext = trimmed.slice(lastDot);
      const mapped = DRIVE_EXT_TO_FORMAT[ext];
      if (mapped !== undefined) return mapped;
    }
  }

  return null;
}
