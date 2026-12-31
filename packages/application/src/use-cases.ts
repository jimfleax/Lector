import {
  type DevicePlatform,
  type ExternalIdentityRecord,
  isProgressDisplayMetric,
  isSessionActive,
  isValidReadingSpeedWpm,
  type PublicId,
  type SessionRecord,
  type UserPreferences,
  type UserRecord,
} from "@lector/domain";
import { type Actor, authorize } from "./authz.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "./errors.js";
import type {
  Clock,
  ExternalIdentityRepository,
  GoogleIdTokenVerifier,
  IdGenerator,
  LoggerPort,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "./ports.js";

/** Default session lifetime (30 days). */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Minimum interval between persisted session `lastUsedAt` updates (5 minutes). */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export const USER_SCHEMA_VERSION = 1;

/**
 * Extends {@link UserRepository} with an optional compensating delete method
 * used to avoid orphaned `User` documents when external identity creation fails.
 */
export interface UserRepositoryWithDelete extends UserRepository {
  delete?(ownerId: PublicId): Promise<boolean>;
}

async function rollbackCreatedUser(
  users: UserRepositoryWithDelete,
  logger: LoggerPort,
  userId: PublicId,
): Promise<void> {
  if (typeof users.delete !== "function") {
    logger.warn("auth.user_rollback_unavailable", { reason: "delete_port_missing" });
    return;
  }
  try {
    await users.delete(userId);
  } catch (cleanupError) {
    logger.error("auth.user_rollback_failed", {
      errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError",
    });
  }
}

export interface SignInWithGoogleDeps {
  readonly users: UserRepositoryWithDelete;
  readonly externalIdentities: ExternalIdentityRepository;
  readonly sessions: SessionRepository;
  readonly googleVerifier: GoogleIdTokenVerifier;
  readonly sessionTokens: SessionTokenService;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface SignInWithGoogleInput {
  readonly idToken: string;
  readonly platform: DevicePlatform;
  readonly expectedNonce?: string | undefined;
  readonly deviceLabel?: string | undefined;
}

export interface AuthSessionResult {
  readonly user: UserRecord;
  readonly session: SessionRecord;
  readonly rawToken: string;
}

export async function signInWithGoogle(
  deps: SignInWithGoogleDeps,
  input: SignInWithGoogleInput,
): Promise<AuthSessionResult> {
  const idToken = input.idToken.trim();
  if (idToken.length === 0) {
    throw new ValidationError("Please sign in with Google to continue.");
  }

  const verified = await deps.googleVerifier.verify(
    idToken,
    input.expectedNonce !== undefined ? { expectedNonce: input.expectedNonce } : undefined,
  );
  if (verified.subject.trim().length === 0) {
    throw new UnauthorizedError("Couldn't verify your Google account. Please try again.");
  }

  const now = deps.clock.now();
  const verifiedEmail = verified.emailVerified ? verified.email : undefined;

  let user: UserRecord | null = null;
  let isNewUser = false;

  const existingIdentity = await deps.externalIdentities.findByProviderSubject(
    "google",
    verified.subject,
  );

  if (existingIdentity !== null) {
    user = await deps.users.findByPublicId(existingIdentity.userId);
    if (user === null) {
      throw new ConflictError("We couldn't find your account. Please try signing in again.");
    }
    if (user.status !== "active") {
      throw new ForbiddenError("This account is currently unavailable.");
    }
    await deps.externalIdentities.updateMetadata("google", verified.subject, {
      email: verifiedEmail,
      emailVerified: verified.emailVerified,
      displayName: verified.displayName,
      avatarUrl: verified.avatarUrl,
      updatedAt: now,
    });
  } else {
    const newUser: UserRecord = {
      publicId: deps.idGenerator.generate(),
      status: "active",
      displayName: verified.displayName,
      email: verifiedEmail,
      avatarUrl: verified.avatarUrl,
      interests: [],
      preferences: {},
      createdAt: now,
      updatedAt: now,
      schemaVersion: USER_SCHEMA_VERSION,
    };

    const newIdentity: ExternalIdentityRecord = {
      userId: newUser.publicId,
      provider: "google",
      providerSubject: verified.subject,
      email: verifiedEmail,
      emailVerified: verified.emailVerified,
      displayName: verified.displayName,
      avatarUrl: verified.avatarUrl,
      createdAt: now,
      updatedAt: now,
    };

    await deps.users.create(newUser);
    try {
      await deps.externalIdentities.create(newIdentity);
      user = newUser;
      isNewUser = true;
    } catch (error) {
      await rollbackCreatedUser(deps.users, deps.logger, newUser.publicId);
      if (!(error instanceof ConflictError)) {
        throw error;
      }
      const racedIdentity = await deps.externalIdentities.findByProviderSubject(
        "google",
        verified.subject,
      );
      if (racedIdentity === null) {
        throw error;
      }
      user = await deps.users.findByPublicId(racedIdentity.userId);
      if (user === null) {
        throw new ConflictError("We couldn't find your account. Please try signing in again.");
      }
      if (user.status !== "active") {
        throw new ForbiddenError("This account is currently unavailable.");
      }
    }
  }

  const rawToken = deps.sessionTokens.generateRawToken();
  const session: SessionRecord = {
    publicId: deps.idGenerator.generate(),
    tokenHash: deps.sessionTokens.hashToken(rawToken),
    userId: user.publicId,
    platform: input.platform,
    sessionVersion: 1,
    deviceLabel: input.deviceLabel,
    issuedAt: now,
    lastUsedAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
  };

  const createdSession = await deps.sessions.create(session);
  deps.logger.info("auth.sign_in", {
    provider: "google",
    isNewUser,
    platform: input.platform,
  });

  return { user, session: createdSession, rawToken };
}

export interface GetSessionDeps {
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly sessionTokens: SessionTokenService;
  readonly clock: Clock;
}

export interface ActiveSessionContext {
  readonly actor: Actor;
  readonly user: UserRecord;
  readonly session: SessionRecord;
}

export async function getSession(
  deps: GetSessionDeps,
  rawToken: string,
): Promise<ActiveSessionContext | null> {
  if (rawToken.length === 0) {
    return null;
  }

  const tokenHash = deps.sessionTokens.hashToken(rawToken);
  const storedSession = await deps.sessions.findByTokenHash(tokenHash);
  if (storedSession === null) {
    return null;
  }

  const now = deps.clock.now();
  if (!isSessionActive(storedSession, now)) {
    return null;
  }

  const user = await deps.users.findByPublicId(storedSession.userId);
  if (user === null || user.status !== "active") {
    return null;
  }

  let session = storedSession;
  if (now.getTime() - storedSession.lastUsedAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
    await deps.sessions.touchLastUsed(storedSession.userId, storedSession.publicId, now);
    session = { ...storedSession, lastUsedAt: now };
  }

  const actor: Actor = {
    userId: user.publicId,
    sessionId: session.publicId,
    status: user.status,
    platform: session.platform,
  };

  return { actor, user, session };
}

export interface RefreshSessionDeps {
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly sessionTokens: SessionTokenService;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface RefreshSessionInput {
  readonly actor: Actor;
}

export async function refreshSession(
  deps: RefreshSessionDeps,
  input: RefreshSessionInput,
): Promise<AuthSessionResult> {
  authorize(input.actor, "session:revoke_self", { ownerId: input.actor.userId });

  const currentSession = await deps.sessions.findByPublicId(
    input.actor.userId,
    input.actor.sessionId,
  );
  const now = deps.clock.now();
  if (currentSession === null || !isSessionActive(currentSession, now)) {
    throw new UnauthorizedError("You were signed out. Please sign in again.");
  }

  const user = await deps.users.findByPublicId(input.actor.userId);
  if (user === null || user.status !== "active") {
    throw new ForbiddenError("This account is currently unavailable.");
  }

  const rawToken = deps.sessionTokens.generateRawToken();
  const nextSession: SessionRecord = {
    publicId: deps.idGenerator.generate(),
    tokenHash: deps.sessionTokens.hashToken(rawToken),
    userId: user.publicId,
    platform: currentSession.platform,
    sessionVersion: currentSession.sessionVersion + 1,
    deviceLabel: currentSession.deviceLabel,
    issuedAt: now,
    lastUsedAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
  };

  const createdSession = await deps.sessions.create(nextSession);

  let revoked: boolean;
  try {
    revoked = await deps.sessions.revoke(input.actor.userId, input.actor.sessionId, now);
  } catch (error) {
    try {
      await deps.sessions.revoke(user.publicId, createdSession.publicId, now);
    } catch (cleanupError) {
      deps.logger.error("auth.session_refresh_rollback_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError",
      });
    }
    throw error;
  }

  if (!revoked) {
    try {
      await deps.sessions.revoke(user.publicId, createdSession.publicId, now);
    } catch (cleanupError) {
      deps.logger.error("auth.session_refresh_rollback_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError",
      });
    }
    throw new UnauthorizedError("You were signed out. Please sign in again.");
  }

  deps.logger.info("auth.session_refreshed", {
    platform: createdSession.platform,
    sessionVersion: createdSession.sessionVersion,
  });

  return { user, session: createdSession, rawToken };
}

export interface LogoutDeps {
  readonly sessions: SessionRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface LogoutInput {
  readonly actor: Actor;
}

export interface LogoutResult {
  readonly revoked: boolean;
}

export async function logout(deps: LogoutDeps, input: LogoutInput): Promise<LogoutResult> {
  authorize(input.actor, "session:revoke_self", { ownerId: input.actor.userId });

  const revoked = await deps.sessions.revoke(
    input.actor.userId,
    input.actor.sessionId,
    deps.clock.now(),
  );
  deps.logger.info("auth.logout", { revoked });
  return { revoked };
}

export interface GetMyProfileDeps {
  readonly users: UserRepository;
}

export async function getMyProfile(deps: GetMyProfileDeps, actor: Actor): Promise<UserRecord> {
  authorize(actor, "user:read_self", { ownerId: actor.userId });

  const user = await deps.users.findByPublicId(actor.userId);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }
  return user;
}

export interface UpdateMyProfileDeps {
  readonly users: UserRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateMyProfileInput {
  readonly actor: Actor;
  readonly displayName?: string | undefined;
  readonly avatarUrl?: string | undefined;
  readonly interests?: readonly string[] | undefined;
  readonly preferences?: UserPreferences | undefined;
}

export async function updateMyProfile(
  deps: UpdateMyProfileDeps,
  input: UpdateMyProfileInput,
): Promise<UserRecord> {
  authorize(input.actor, "user:update_self", { ownerId: input.actor.userId });

  const existing = await deps.users.findByPublicId(input.actor.userId);
  if (existing === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  const now = deps.clock.now();

  if (
    input.preferences?.offlineRetentionDays !== undefined &&
    input.preferences.offlineRetentionDays !== 3 &&
    input.preferences.offlineRetentionDays !== 7 &&
    input.preferences.offlineRetentionDays !== 14 &&
    input.preferences.offlineRetentionDays !== 30
  ) {
    throw new ValidationError("Please choose 3, 7, 14, or 30 days for offline books.");
  }
  if (
    input.preferences?.progressMetric !== undefined &&
    !isProgressDisplayMetric(input.preferences.progressMetric)
  ) {
    throw new ValidationError("Please choose a supported progress display option.");
  }
  if (
    input.preferences?.readingSpeedWpm !== undefined &&
    (!isValidReadingSpeedWpm(input.preferences.readingSpeedWpm) ||
      !Number.isInteger(input.preferences.readingSpeedWpm))
  ) {
    throw new ValidationError("Reading speed must be a whole number between 60 and 900 words per minute.");
  }

  const preferencesPatch: UserPreferences = {
    ...(input.preferences?.theme !== undefined ? { theme: input.preferences.theme } : {}),
    ...(input.preferences?.language !== undefined ? { language: input.preferences.language } : {}),
    ...(input.preferences?.defaultReaderSettings !== undefined
      ? { defaultReaderSettings: input.preferences.defaultReaderSettings }
      : {}),
    ...(input.preferences?.privacy !== undefined ? { privacy: input.preferences.privacy } : {}),
    ...(input.preferences?.offlineRetentionDays !== undefined
      ? { offlineRetentionDays: input.preferences.offlineRetentionDays }
      : {}),
    ...(input.preferences?.progressMetric !== undefined
      ? { progressMetric: input.preferences.progressMetric }
      : {}),
    ...(input.preferences?.readingSpeedWpm !== undefined
      ? { readingSpeedWpm: input.preferences.readingSpeedWpm }
      : {}),
    ...(input.preferences?.driveAutoUpload !== undefined
      ? { driveAutoUpload: input.preferences.driveAutoUpload }
      : {}),
  };

  const patch: UserUpdatePatch = {
    displayName: input.displayName,
    avatarUrl: input.avatarUrl,
    interests: input.interests,
    preferences:
      input.preferences !== undefined && Object.keys(preferencesPatch).length > 0
        ? preferencesPatch
        : undefined,
    updatedAt: now,
  };

  const updated = await deps.users.update(input.actor.userId, patch);
  if (updated === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  deps.logger.info("user.profile_updated");
  return updated;
}
