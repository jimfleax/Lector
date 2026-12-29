/**
 * @lector/application — Google Drive port interfaces.
 * Pure TypeScript — zero node, framework, database, browser, or app imports.
 */

import type {
  BookRecord,
  BookSource,
  DownloadTicketClaims,
  DriveConnectionStatus,
  DriveCredentialRecord,
  DriveFolderInfo,
  DriveProvider,
  EncryptedTokenEnvelope,
  PublicId,
} from "@lector/domain";

export interface UpsertConnectedDriveCredentialInput {
  readonly userId: PublicId;
  readonly provider: DriveProvider;
  readonly encryptedRefreshToken: EncryptedTokenEnvelope;
  readonly grantedScopes: readonly string[];
  readonly connectedAt: Date;
  readonly updatedAt: Date;
  readonly schemaVersion: number;
}

export interface UpdateDriveFoldersInput {
  readonly lectorFolderId: string;
  readonly lectorBooksFolderId: string;
  readonly updatedAt: Date;
}

export interface DriveCredentialRepository {
  findByUserProvider(
    userId: PublicId,
    provider: DriveProvider,
  ): Promise<DriveCredentialRecord | null>;
  upsertConnected(input: UpsertConnectedDriveCredentialInput): Promise<DriveCredentialRecord>;
  updateFolders(
    userId: PublicId,
    provider: DriveProvider,
    folders: UpdateDriveFoldersInput,
  ): Promise<DriveCredentialRecord | null>;
  touchLastUsed(userId: PublicId, provider: DriveProvider, usedAt: Date): Promise<void>;
  markRevocationPending(
    userId: PublicId,
    provider: DriveProvider,
    requestedAt: Date,
    errorCode?: string | undefined,
  ): Promise<DriveCredentialRecord | null>;
  incrementRevocationAttempt(
    userId: PublicId,
    provider: DriveProvider,
    attemptedAt: Date,
    errorCode: string,
  ): Promise<DriveCredentialRecord | null>;
  markError(
    userId: PublicId,
    provider: DriveProvider,
    updatedAt: Date,
    errorCode: string,
  ): Promise<DriveCredentialRecord | null>;
  deleteByUserProvider(userId: PublicId, provider: DriveProvider): Promise<boolean>;
  listPendingRevocations(limit: number): Promise<readonly DriveCredentialRecord[]>;
}

/** Narrow port for updating book `sources` without widening `BookUpdatePatch`. */
export interface DriveBookSourceRepository {
  updateSources(
    ownerId: PublicId,
    bookId: PublicId,
    sources: readonly BookSource[],
    updatedAt: Date,
  ): Promise<BookRecord | null>;
}

/** AES-256-GCM envelope cipher for encrypting Drive refresh tokens at rest. */
export interface DriveTokenCipher {
  readonly activeKeyVersion: number;
  encrypt(plaintext: string, aad: string): EncryptedTokenEnvelope;
  decrypt(envelope: EncryptedTokenEnvelope, aad: string): string;
}

export interface DriveOAuthStatePayload {
  readonly userId: PublicId;
  readonly returnPath?: string | undefined;
  readonly exp: number;
}

export type DriveOAuthStateVerifyResult =
  | { readonly ok: true; readonly returnPath?: string | undefined }
  | { readonly ok: false; readonly reason: string };

export interface DriveOAuthStateService {
  sign(payload: DriveOAuthStatePayload): string;
  verify(token: string, expectedUserId: PublicId, now: Date): DriveOAuthStateVerifyResult;
}

export type DriveDownloadTicketVerifyResult =
  | {
      readonly ok: true;
      readonly bookId: PublicId;
      readonly driveFileId: string;
      readonly jti?: string | undefined;
      readonly exp: number;
    }
  | { readonly ok: false; readonly reason: string };

export interface DriveDownloadTicketService {
  sign(claims: DownloadTicketClaims): string;
  verify(token: string, expectedUserId: PublicId, now: Date): DriveDownloadTicketVerifyResult;
}

export interface DriveAuthUrlInput {
  readonly state: string;
  readonly scopes: readonly string[];
  readonly redirectUri?: string | undefined;
}

export interface DriveExchangeCodeInput {
  readonly code: string;
  readonly redirectUri?: string | undefined;
}

export interface DriveTokenExchangeResult {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly grantedScopes: readonly string[];
  readonly expiresInSeconds?: number | undefined;
}

export interface DriveAccessTokenResult {
  readonly accessToken: string;
  readonly expiresInSeconds?: number | undefined;
}

export interface DriveRevokeResult {
  readonly revoked: boolean;
  readonly alreadyRevoked?: boolean | undefined;
  readonly errorCode?: string | undefined;
}

export interface DriveFileMetadata {
  readonly id: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly revisionId?: string | undefined;
  readonly sha256Checksum?: string | undefined;
  readonly trashed?: boolean | undefined;
}

export interface DriveDownloadOptions {
  readonly maxBytes: number;
}

export interface DriveDownloadStreamResult {
  readonly stream: AsyncIterable<Uint8Array>;
  readonly contentType?: string | undefined;
  readonly contentLength?: number | undefined;
}

export interface DriveUploadFileInput {
  readonly folderId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface DriveUploadedFileResult {
  readonly fileId: string;
  readonly revisionId?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly mimeType?: string | undefined;
}

export interface GoogleDriveProvider {
  buildAuthUrl(input: DriveAuthUrlInput): string;
  exchangeCode(input: DriveExchangeCodeInput): Promise<DriveTokenExchangeResult>;
  refreshAccessToken(refreshToken: string): Promise<DriveAccessTokenResult>;
  revokeToken(token: string): Promise<DriveRevokeResult>;
  ensureFolder(accessToken: string): Promise<DriveFolderInfo>;
  getFileMetadata(accessToken: string, fileId: string): Promise<DriveFileMetadata | null>;
  downloadFileStream(
    accessToken: string,
    fileId: string,
    options?: DriveDownloadOptions | undefined,
  ): Promise<DriveDownloadStreamResult>;
  uploadFile(accessToken: string, input: DriveUploadFileInput): Promise<DriveUploadedFileResult>;
  deleteFile(accessToken: string, fileId: string): Promise<void>;
}

/** Non-secret view of a user's Google Drive connection returned by use cases. */
export interface DriveStatusView {
  readonly provider: DriveProvider;
  readonly status: DriveConnectionStatus;
  readonly scopes: readonly string[];
  readonly hasRequiredScope: boolean;
  readonly folderId?: string | undefined;
  readonly booksFolderId?: string | undefined;
  readonly connectedAt?: Date | undefined;
  readonly lastUsedAt?: Date | undefined;
  readonly revocationPending: boolean;
  readonly revocationAttempts: number;
  readonly lastRevocationErrorCode?: string | undefined;
  readonly lastErrorCode?: string | undefined;
}
