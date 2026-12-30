import {
  AppError,
  ConflictError,
  DuplicateBookError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@lector/application";
import type {
  BookPreferences,
  BookRecord as BookDto,
  Collection,
  CollectionMembership,
  ErrorCode,
  ReaderAnchor,
  ReadingProgress,
  SessionSummary,
  UserProfile,
} from "@lector/contracts";
import { ReaderAnchorSchema } from "@lector/contracts";
import {
  type BookPreferencesRecord,
  type BookRecord,
  type CollectionMembershipRecord,
  type CollectionRecord,
  type ReadingProgressRecord,
  type SessionRecord,
  type UserRecord,
  isAdultAttested,
} from "@lector/domain";
import { GoogleDriveClientError } from "./drive/google-drive-client.js";
import { CsrfError, DriveTokenCryptoError, InvalidIdTokenError } from "./security/index.js";

/**
 * Maps a domain UserRecord to the public UserProfile DTO.
 * Never exposes internal IDs, provider subjects, or raw tokens.
 */
export function toUserProfile(user: UserRecord): UserProfile {
  const preferences: UserProfile["preferences"] = {};
  if (user.preferences.theme !== undefined) {
    preferences.theme = user.preferences.theme;
  }
  if (user.preferences.language !== undefined) {
    preferences.language = user.preferences.language;
  }
  if (user.preferences.defaultReaderSettings !== undefined) {
    preferences.defaultReaderSettings = { ...user.preferences.defaultReaderSettings };
  }
  if (user.preferences.privacy !== undefined) {
    preferences.privacy = { ...user.preferences.privacy };
  }
  if (user.preferences.offlineRetentionDays !== undefined) {
    preferences.offlineRetentionDays = user.preferences.offlineRetentionDays;
  }
  if (user.preferences.progressMetric !== undefined) {
    preferences.progressMetric = user.preferences.progressMetric;
  }
  if (user.preferences.readingSpeedWpm !== undefined) {
    preferences.readingSpeedWpm = user.preferences.readingSpeedWpm;
  }
  const driveAutoUpload = (user.preferences as { readonly driveAutoUpload?: unknown })
    .driveAutoUpload;
  if (typeof driveAutoUpload === "boolean") {
    preferences.driveAutoUpload = driveAutoUpload;
  }

  const eligibility: UserProfile["eligibility"] = {};
  if (user.eligibility.adultAttestedAt !== undefined) {
    eligibility.adultAttestedAt = user.eligibility.adultAttestedAt.toISOString();
  }
  if (user.eligibility.alphaPolicyVersion !== undefined) {
    eligibility.alphaPolicyVersion = user.eligibility.alphaPolicyVersion;
  }

  const profile: UserProfile = {
    id: user.publicId,
    status: user.status,
    interests: [...user.interests],
    preferences,
    eligibility,
    onboardingComplete: isAdultAttested(user),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };

  if (user.displayName !== undefined) {
    profile.displayName = user.displayName;
  }
  if (user.email !== undefined) {
    profile.email = user.email;
  }
  if (user.avatarUrl !== undefined) {
    profile.avatarUrl = user.avatarUrl;
  }

  return profile;
}

/**
 * Maps a domain SessionRecord to the public SessionSummary DTO.
 * Never exposes tokenHash, raw tokens, or internal DB identifiers.
 */
export function toSessionSummary(session: SessionRecord): SessionSummary {
  const summary: SessionSummary = {
    sessionId: session.publicId,
    platform: session.platform,
    issuedAt: session.issuedAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
  };

  if (session.deviceLabel !== undefined) {
    summary.deviceLabel = session.deviceLabel;
  }

  return summary;
}

/**
 * Maps a domain BookRecord to the public Book DTO.
 * Never exposes ownerId, _id, local paths, or schemaVersion.
 */
export function toBookDto(book: BookRecord): BookDto {
  const dto: BookDto = {
    publicId: book.publicId,
    title: book.title,
    authors: [...book.authors],
    format: book.format,
    sources: book.sources.map((source) => {
      const mapped: BookDto["sources"][number] = {
        kind: source.kind,
        importedAt: source.importedAt.toISOString(),
      };
      if (source.deviceId !== undefined) {
        mapped.deviceId = source.deviceId;
      }
      if (source.driveFileId !== undefined) {
        mapped.driveFileId = source.driveFileId;
      }
      if (source.driveRevisionId !== undefined) {
        mapped.driveRevisionId = source.driveRevisionId;
      }
      if (source.isLectorManaged !== undefined) {
        mapped.isLectorManaged = source.isLectorManaged;
      }
      return mapped;
    }),
    status: book.status,
    createdAt: book.createdAt.toISOString(),
    updatedAt: book.updatedAt.toISOString(),
  };

  if (book.description !== undefined) {
    dto.description = book.description;
  }
  if (book.language !== undefined) {
    dto.language = book.language;
  }
  if (book.originalFileName !== undefined) {
    dto.originalFileName = book.originalFileName;
  }
  if (book.fileSizeBytes !== undefined) {
    dto.fileSizeBytes = book.fileSizeBytes;
  }
  if (book.contentFingerprint !== undefined) {
    dto.contentFingerprint = book.contentFingerprint;
  }
  if (book.cover !== undefined) {
    const cover: NonNullable<BookDto["cover"]> = {
      source: book.cover.source,
    };
    if (book.cover.driveFileId !== undefined) {
      cover.driveFileId = book.cover.driveFileId;
    }
    dto.cover = cover;
  }
  if (book.sourceType !== undefined) {
    dto.sourceType = book.sourceType;
  }
  if (book.catalogProvenance !== undefined) {
    dto.catalogProvenance = {
      catalogId: book.catalogProvenance.catalogId,
      source: book.catalogProvenance.source,
      externalId: book.catalogProvenance.externalId,
      assetId: book.catalogProvenance.assetId,
      licenseStatus: book.catalogProvenance.licenseStatus,
      attributionUrl: book.catalogProvenance.attributionUrl,
      originalFilename: book.catalogProvenance.originalFilename,
      sha256: book.catalogProvenance.sha256,
      importedAt: book.catalogProvenance.importedAt,
    };
  }

  return dto;
}

/**
 * Maps a domain BookPreferencesRecord to the public BookPreferences DTO.
 */
export function toBookPreferencesDto(record: BookPreferencesRecord): BookPreferences {
  const dto: BookPreferences = {
    bookId: record.bookId,
    format: record.format,
    updatedAt: record.updatedAt.toISOString(),
  };

  if (record.epubLayout !== undefined) {
    dto.layout = record.epubLayout;
  }
  if (record.fontFamily !== undefined) {
    dto.fontFamily = record.fontFamily;
  }
  if (record.fontSize !== undefined) {
    dto.fontSize = record.fontSize;
  }
  if (record.lineHeight !== undefined) {
    dto.lineHeight = record.lineHeight;
  }
  if (record.margins !== undefined) {
    dto.margin = record.margins;
  }
  if (record.theme !== undefined) {
    dto.theme = record.theme;
  }
  if (record.readingSpeed === null) {
    dto.readingSpeed = null;
  } else if (record.readingSpeed !== undefined) {
    dto.readingSpeed = {
      emaWpm: record.readingSpeed.emaWpm,
      recentWpms: [...record.readingSpeed.recentWpms],
      sampleCount: record.readingSpeed.sampleCount,
      globalBaselineWpm: record.readingSpeed.globalBaselineWpm,
      updatedAt: record.readingSpeed.updatedAt.toISOString(),
    };
  }

  return dto;
}

/**
 * Returns default BookPreferences DTO when a book exists but has no saved preferences yet.
 */
export function toDefaultBookPreferencesDto(book: BookRecord): BookPreferences {
  return {
    bookId: book.publicId,
    format: book.format,
    updatedAt: book.updatedAt.toISOString(),
  };
}

/**
 * Maps a domain CollectionRecord to the public Collection DTO.
 * Never exposes ownerId, _id, or schemaVersion.
 */
export function toCollectionDto(collection: CollectionRecord): Collection {
  const dto: Collection = {
    publicId: collection.publicId,
    name: collection.name,
    createdAt: collection.createdAt.toISOString(),
    updatedAt: collection.updatedAt.toISOString(),
  };

  if (collection.description !== undefined) {
    dto.description = collection.description;
  }

  return dto;
}

/**
 * Maps a domain CollectionMembershipRecord to the public CollectionMembership DTO.
 * Never exposes ownerId or internal fields.
 */
export function toCollectionMembershipDto(
  membership: CollectionMembershipRecord,
): CollectionMembership {
  return {
    collectionId: membership.collectionId,
    bookId: membership.bookId,
    addedAt: membership.addedAt.toISOString(),
  };
}

/**
 * Maps a domain ReadingProgressRecord to the public ReadingProgress DTO.
 * Never exposes ownerId or schemaVersion.
 */
export function toReadingProgressDto(record: ReadingProgressRecord): ReadingProgress {
  const dto: ReadingProgress = {
    bookId: record.bookId,
    format: record.format,
    progress: record.progress,
    revision: record.revision,
    lastReadAt: record.lastReadAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };

  if (record.location !== undefined) {
    const parsedAnchor = ReaderAnchorSchema.safeParse(record.location);
    if (parsedAnchor.success) {
      dto.anchor = parsedAnchor.data as ReaderAnchor;
    }
  }
  if (record.sourceDeviceId !== undefined) {
    dto.sourceDeviceId = record.sourceDeviceId;
  }

  return dto;
}

/**
 * Returns default ReadingProgress DTO when a book exists but has no saved progress yet.
 */
export function toDefaultReadingProgressDto(book: BookRecord): ReadingProgress {
  return {
    bookId: book.publicId,
    format: book.format,
    progress: 0,
    revision: 0,
    lastReadAt: book.createdAt.toISOString(),
    updatedAt: book.updatedAt.toISOString(),
  };
}

export interface MappedHttpError {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 500 | 502;
  readonly code: ErrorCode;
  readonly message: string;
}

function mapDriveForbidden(message: string): MappedHttpError {
  const lower = message.toLowerCase();
  if (
    lower.includes("drive.file") ||
    lower.includes("scope") ||
    lower.includes("updated permissions")
  ) {
    return {
      status: 403,
      code: "DRIVE_SCOPE_DENIED",
      message: "Google Drive permissions must be limited to Lector's own files.",
    };
  }
  if (lower.includes("lector-managed") || lower.includes("managed")) {
    return {
      status: 403,
      code: "FORBIDDEN_MANAGED_ONLY",
      message: "Only files managed by Lector can be deleted from Google Drive.",
    };
  }
  if (lower.includes("not connected") || lower.includes("isn't connected")) {
    return {
      status: 403,
      code: "DRIVE_NOT_CONNECTED",
      message: "Google Drive isn't connected.",
    };
  }
  if (lower.includes("revocation_pending") || lower.includes("being disconnected")) {
    return {
      status: 403,
      code: "DRIVE_REVOCATION_PENDING",
      message: "Google Drive is being disconnected. Please wait a moment and try again.",
    };
  }
  return {
    status: 403,
    code: "FORBIDDEN",
    message: "You don't have permission to do that.",
  };
}

/**
 * Maps known security and application errors to safe HTTP status/code/message tuples.
 * Unknown errors return null so callers produce a generic 500 without leaking internals.
 */
export function mapErrorToHttp(
  error: unknown,
  scope: "auth" | "library" | "drive" = "auth",
): MappedHttpError | null {
  if (error instanceof InvalidIdTokenError) {
    return {
      status: 401,
      code: "INVALID_ID_TOKEN",
      message: "Your Google sign-in expired or couldn't be verified. Please try signing in again.",
    };
  }

  if (error instanceof CsrfError) {
    return {
      status: 403,
      code: "CSRF_REJECTED",
      message: "Security check failed. Please refresh the page and try again.",
    };
  }

  if (error instanceof GoogleDriveClientError) {
    if (error.code === "INVALID_SCOPE") {
      return {
        status: 403,
        code: "DRIVE_SCOPE_DENIED",
        message: "Google Drive permissions must be limited to Lector's own files.",
      };
    }
    if (error.code === "PAYLOAD_TOO_LARGE") {
      return {
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "This file is too large for Google Drive (maximum 50 MB).",
      };
    }
    if (error.code === "INVALID_INPUT") {
      return {
        status: 400,
        code: "VALIDATION_ERROR",
        message: error.message,
      };
    }
    return {
      status: 502,
      code: "DRIVE_UPSTREAM_ERROR",
      message: "Couldn't complete that Google Drive request. Please try again.",
    };
  }

  if (error instanceof DriveTokenCryptoError) {
    if (error.code === "INVALID_STATE" || error.code === "STATE_EXPIRED") {
      return {
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Your Google Drive connection expired. Please try connecting again.",
      };
    }
    if (error.code === "INVALID_TICKET" || error.code === "TICKET_EXPIRED") {
      return {
        status: 403,
        code: "FORBIDDEN",
        message: "This download link expired. Please try again.",
      };
    }
    return {
      status: 502,
      code: "DRIVE_UPSTREAM_ERROR",
      message: "We couldn't access your Google Drive connection. Please try reconnecting.",
    };
  }

  if (error instanceof AppError) {
    if (error instanceof UnauthorizedError) {
      return {
        status: 401,
        code: "UNAUTHENTICATED",
        message: "Please sign in to continue.",
      };
    }
    if (error instanceof ForbiddenError) {
      if (scope === "drive") {
        return mapDriveForbidden(error.message);
      }
      return {
        status: 403,
        code: scope === "library" ? "FORBIDDEN" : "ACCOUNT_UNAVAILABLE",
        message: scope === "library" ? "You don't have permission to do that." : "This account is currently unavailable.",
      };
    }
    if (error instanceof ValidationError) {
      if (scope === "drive") {
        const lower = error.message.toLowerCase();
        if (
          lower.includes("scope") ||
          lower.includes("drive.file") ||
          lower.includes("updated permissions")
        ) {
          return {
            status: 403,
            code: "DRIVE_SCOPE_DENIED",
            message: "Google Drive permissions must be limited to Lector's own files.",
          };
        }
        if (lower.includes("exceeds maximum size") || lower.includes("too large")) {
          return {
            status: 413,
            code: "PAYLOAD_TOO_LARGE",
            message: "This file is too large for Google Drive (maximum 50 MB).",
          };
        }
      }
      return {
        status: 400,
        code: "VALIDATION_ERROR",
        message: error.message,
      };
    }
    if (error instanceof NotFoundError) {
      return {
        status: 404,
        code: "NOT_FOUND",
        message: "We couldn't find what you were looking for.",
      };
    }
    if (error instanceof ConflictError) {
      if (scope === "library" || scope === "drive") {
        return {
          status: 409,
          code: "CONFLICT",
          message:
            error instanceof DuplicateBookError
              ? "This book is already in your library."
              : "This item changed elsewhere. Please refresh and try again.",
        };
      }
      return {
        status: 409,
        code: "ACCOUNT_UNAVAILABLE",
        message: "We couldn't update your account right now. Please refresh and try again.",
      };
    }
  }

  return null;
}
