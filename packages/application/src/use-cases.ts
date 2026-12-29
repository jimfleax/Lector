import {
  ALPHA_POLICY_VERSION,
  type DevicePlatform,
  type ExternalIdentityRecord,
  isProgressDisplayMetric,
  isSessionActive,
  isValidReadingSpeedWpm,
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

export interface SignInWithGoogleDeps {
  readonly users: UserRepository;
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
    throw new ValidationError("Google ID token is required");
  }

  const verified = await deps.googleVerifier.verify(
    idToken,
    input.expectedNonce !== undefined ? { expectedNonce: input.expectedNonce } : undefined,
  );
  if (verified.subject.trim().length === 0) {
    throw new UnauthorizedError("Google identity subject is missing");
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
      throw new ConflictError("Linked user record is missing");
    }
    if (user.status !== "active") {
      throw new ForbiddenError("Account is not active");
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
      eligibility: {},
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
        throw new ConflictError("Linked user record is missing");
      }
      if (user.status !== "active") {
        throw new ForbiddenError("Account is not active");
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
    throw new UnauthorizedError("Session is invalid or expired");
  }

  const user = await deps.users.findByPublicId(input.actor.userId);
  if (user === null || user.status !== "active") {
    throw new ForbiddenError("Account is not active");
  }

  await deps.sessions.revoke(input.actor.userId, input.actor.sessionId, now);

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
    throw new NotFoundError("User not found");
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
  readonly attestAdult?: true | undefined;
  readonly acceptAlphaPolicyVersion?: string | undefined;
}

export async function updateMyProfile(
  deps: UpdateMyProfileDeps,
  input: UpdateMyProfileInput,
): Promise<UserRecord> {
  authorize(input.actor, "user:update_self", { ownerId: input.actor.userId });

  const existing = await deps.users.findByPublicId(input.actor.userId);
  if (existing === null) {
    throw new NotFoundError("User not found");
  }

  const now = deps.clock.now();
  let eligibility = existing.eligibility;
  let attestedAdult = false;

  if (input.attestAdult === true) {
    if (input.acceptAlphaPolicyVersion !== ALPHA_POLICY_VERSION) {
      throw new ValidationError("Current alpha policy version must be accepted");
    }
    eligibility = {
      adultAttestedAt: now,
      alphaPolicyVersion: ALPHA_POLICY_VERSION,
    };
    attestedAdult = true;
  } else if (input.acceptAlphaPolicyVersion !== undefined) {
    throw new ValidationError("Adult attestation is required to accept alpha policy");
  }

  if (
    input.preferences?.offlineRetentionDays !== undefined &&
    input.preferences.offlineRetentionDays !== 3 &&
    input.preferences.offlineRetentionDays !== 7 &&
    input.preferences.offlineRetentionDays !== 14 &&
    input.preferences.offlineRetentionDays !== 30
  ) {
    throw new ValidationError("offlineRetentionDays must be one of 3, 7, 14, or 30");
  }
  if (
    input.preferences?.progressMetric !== undefined &&
    !isProgressDisplayMetric(input.preferences.progressMetric)
  ) {
    throw new ValidationError("progressMetric must be a supported progress display metric");
  }
  if (
    input.preferences?.readingSpeedWpm !== undefined &&
    (!isValidReadingSpeedWpm(input.preferences.readingSpeedWpm) ||
      !Number.isInteger(input.preferences.readingSpeedWpm))
  ) {
    throw new ValidationError("readingSpeedWpm must be an integer between 60 and 900");
  }

  const mergedPreferences: UserPreferences | undefined =
    input.preferences !== undefined
      ? {
          theme:
            input.preferences.theme !== undefined
              ? input.preferences.theme
              : existing.preferences.theme,
          language:
            input.preferences.language !== undefined
              ? input.preferences.language
              : existing.preferences.language,
          defaultReaderSettings:
            input.preferences.defaultReaderSettings !== undefined
              ? input.preferences.defaultReaderSettings
              : existing.preferences.defaultReaderSettings,
          privacy:
            input.preferences.privacy !== undefined
              ? input.preferences.privacy
              : existing.preferences.privacy,
          offlineRetentionDays:
            input.preferences.offlineRetentionDays !== undefined
              ? input.preferences.offlineRetentionDays
              : existing.preferences.offlineRetentionDays,
          progressMetric:
            input.preferences.progressMetric !== undefined
              ? input.preferences.progressMetric
              : existing.preferences.progressMetric,
          readingSpeedWpm:
            input.preferences.readingSpeedWpm !== undefined
              ? input.preferences.readingSpeedWpm
              : existing.preferences.readingSpeedWpm,
          driveAutoUpload:
            input.preferences.driveAutoUpload !== undefined
              ? input.preferences.driveAutoUpload
              : existing.preferences.driveAutoUpload,
        }
      : undefined;

  const patch: UserUpdatePatch = {
    displayName: input.displayName,
    avatarUrl: input.avatarUrl,
    interests: input.interests,
    preferences: mergedPreferences,
    eligibility: attestedAdult ? eligibility : undefined,
    updatedAt: now,
  };

  const updated = await deps.users.update(input.actor.userId, patch);
  if (updated === null) {
    throw new NotFoundError("User not found");
  }

  deps.logger.info("user.profile_updated", { attestedAdult });
  return updated;
}
