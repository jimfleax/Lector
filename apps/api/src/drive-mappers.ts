import type {
  BeginDriveConnectResult,
  DeleteManagedDriveFileResult,
  DriveDisconnectResult,
  DriveDownloadTicketResult,
  DriveStatusView,
  UploadBookToDriveResult,
} from "@lector/application";
import type {
  DriveConnectBeginResponseData,
  DriveConnectCompleteResponseData,
  DriveDeleteFileResponseData,
  DriveDisconnectResponseData,
  DriveDownloadTicketResponseData,
  DriveFolderEnsureData,
  DriveStatusData,
  DriveUploadResponseData,
} from "@lector/contracts";
import type { DriveFolderInfo } from "@lector/domain";
import { toBookDto } from "./mappers.js";

/**
 * Maps an application DriveStatusView to the public DriveStatusData DTO.
 * Never exposes userId, _id, __v, encryptedRefreshToken, or any Google tokens.
 */
export function toDriveStatusDto(view: DriveStatusView): DriveStatusData {
  const dto: DriveStatusData = {
    status: view.status,
    provider: view.provider,
    scopes: [...view.scopes],
    hasRequiredScope: view.hasRequiredScope,
    revocationPending: view.revocationPending,
    revocationAttempts: view.revocationAttempts,
  };

  if (view.folderId !== undefined) {
    dto.folderId = view.folderId;
  }
  if (view.booksFolderId !== undefined) {
    dto.booksFolderId = view.booksFolderId;
  }
  if (view.connectedAt instanceof Date) {
    dto.connectedAt = view.connectedAt.toISOString();
  }
  if (view.lastUsedAt instanceof Date) {
    dto.lastUsedAt = view.lastUsedAt.toISOString();
  }
  if (view.lastErrorCode !== undefined) {
    dto.lastErrorCode = view.lastErrorCode;
  } else if (view.lastRevocationErrorCode !== undefined) {
    dto.lastErrorCode = view.lastRevocationErrorCode;
  }

  return dto;
}

/**
 * Maps BeginDriveConnectResult to the public connect begin response DTO.
 */
export function toDriveConnectBeginDto(
  result: BeginDriveConnectResult,
): DriveConnectBeginResponseData {
  return {
    mode: "begin",
    authorizationUrl: result.authorizationUrl,
    state: result.state,
    scopes: [...result.scopes],
  };
}

/**
 * Maps DriveStatusView to the public connect complete response DTO.
 */
export function toDriveConnectCompleteDto(view: DriveStatusView): DriveConnectCompleteResponseData {
  return {
    mode: "complete",
    connection: toDriveStatusDto(view),
  };
}

/**
 * Maps DriveFolderInfo to the public folder ensure response DTO.
 */
export function toDriveFolderEnsureDto(folder: DriveFolderInfo): DriveFolderEnsureData {
  return {
    rootFolderId: folder.rootFolderId,
    booksFolderId: folder.booksFolderId,
    created: folder.created,
  };
}

/**
 * Maps DriveDownloadTicketResult to the public download ticket response DTO.
 * Never includes Google access or refresh tokens.
 */
export function toDriveDownloadTicketDto(
  result: DriveDownloadTicketResult,
  contentType?: string,
): DriveDownloadTicketResponseData {
  const dto: DriveDownloadTicketResponseData = {
    ticket: result.ticket,
    downloadPath: result.downloadPath,
    expiresAt: result.expiresAt,
    bookId: result.bookId,
    driveFileId: result.driveFileId,
  };

  if (result.expectedSizeBytes !== undefined) {
    dto.expectedSizeBytes = result.expectedSizeBytes;
  }
  if (contentType !== undefined) {
    dto.contentType = contentType;
  }

  return dto;
}

/**
 * Maps UploadBookToDriveResult to the public upload response DTO.
 */
export function toDriveUploadDto(result: UploadBookToDriveResult): DriveUploadResponseData {
  const dto: DriveUploadResponseData = {
    book: toBookDto(result.book),
    driveFileId: result.driveFileId,
    isLectorManaged: true,
    folderId: result.folderId,
  };

  if (result.driveRevisionId !== undefined) {
    dto.driveRevisionId = result.driveRevisionId;
  }

  return dto;
}

/**
 * Maps DriveDisconnectResult to the public disconnect response DTO.
 */
export function toDriveDisconnectDto(result: DriveDisconnectResult): DriveDisconnectResponseData {
  return {
    status: result.status,
    remoteRevoked: result.remoteRevoked,
    credentialsDeleted: result.credentialsDeleted,
    revocationPending: result.revocationPending,
  };
}

/**
 * Maps DeleteManagedDriveFileResult to the public delete file response DTO.
 */
export function toDriveDeleteFileDto(
  result: DeleteManagedDriveFileResult,
): DriveDeleteFileResponseData {
  return {
    driveFileId: result.driveFileId,
    deleted: true,
    isLectorManaged: true,
  };
}
