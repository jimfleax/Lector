import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@lector/application";
import type { ErrorCode, SessionSummary, UserProfile } from "@lector/contracts";
import { type SessionRecord, type UserRecord, isAdultAttested } from "@lector/domain";
import { CsrfError, InvalidIdTokenError } from "./security/index.js";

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

export interface MappedHttpError {
  readonly status: 400 | 401 | 403 | 404 | 409 | 500;
  readonly code: ErrorCode;
  readonly message: string;
}

/**
 * Maps known security and application errors to safe HTTP status/code/message tuples.
 * Unknown errors return a generic 500 without leaking internal messages or secrets.
 */
export function mapErrorToHttp(error: unknown): MappedHttpError | null {
  if (error instanceof InvalidIdTokenError) {
    return {
      status: 401,
      code: "INVALID_ID_TOKEN",
      message: "Invalid or expired Google ID token.",
    };
  }

  if (error instanceof CsrfError) {
    return {
      status: 403,
      code: "CSRF_REJECTED",
      message: "Request failed CSRF verification.",
    };
  }

  if (error instanceof AppError) {
    if (error instanceof UnauthorizedError) {
      return {
        status: 401,
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      };
    }
    if (error instanceof ForbiddenError) {
      return {
        status: 403,
        code: "ACCOUNT_UNAVAILABLE",
        message: "Account is unavailable.",
      };
    }
    if (error instanceof ValidationError) {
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
        message: "The requested resource was not found.",
      };
    }
    if (error instanceof ConflictError) {
      return {
        status: 409,
        code: "ACCOUNT_UNAVAILABLE",
        message: "Account state conflict.",
      };
    }
  }

  return null;
}
