import type {
  ExternalIdentityProvider,
  ExternalIdentityRecord,
  PublicId,
  SessionRecord,
  UserEligibility,
  UserPreferences,
  UserRecord,
} from "@lector/domain";

export interface BookBinaryStore {
  has(bookId: PublicId): Promise<boolean>;
  get(bookId: PublicId): Promise<ArrayBuffer | null>;
  put(bookId: PublicId, data: ArrayBuffer): Promise<void>;
  delete(bookId: PublicId): Promise<void>;
}

export interface ConnectivityMonitor {
  isOnline(): boolean;
  subscribe(listener: (online: boolean) => void): () => void;
}

/** Allowed mutable fields for owner-scoped user profile updates (never email, ownerId, or status). */
export interface UserUpdatePatch {
  readonly displayName?: string | undefined;
  readonly avatarUrl?: string | undefined;
  readonly interests?: readonly string[] | undefined;
  readonly preferences?: UserPreferences | undefined;
  readonly eligibility?: UserEligibility | undefined;
  readonly updatedAt: Date;
}

export interface UserRepository {
  findByPublicId(ownerId: PublicId): Promise<UserRecord | null>;
  create(user: UserRecord): Promise<UserRecord>;
  update(ownerId: PublicId, patch: UserUpdatePatch): Promise<UserRecord | null>;
}

export interface ExternalIdentityMetadataPatch {
  readonly email?: string | undefined;
  readonly emailVerified?: boolean | undefined;
  readonly displayName?: string | undefined;
  readonly avatarUrl?: string | undefined;
  readonly updatedAt: Date;
}

export interface ExternalIdentityRepository {
  findByProviderSubject(
    provider: ExternalIdentityProvider,
    providerSubject: string,
  ): Promise<ExternalIdentityRecord | null>;
  create(identity: ExternalIdentityRecord): Promise<ExternalIdentityRecord>;
  updateMetadata(
    provider: ExternalIdentityProvider,
    providerSubject: string,
    patch: ExternalIdentityMetadataPatch,
  ): Promise<ExternalIdentityRecord | null>;
}

export interface SessionRepository {
  create(session: SessionRecord): Promise<SessionRecord>;
  findByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  findByPublicId(ownerId: PublicId, sessionId: PublicId): Promise<SessionRecord | null>;
  touchLastUsed(ownerId: PublicId, sessionId: PublicId, lastUsedAt: Date): Promise<void>;
  revoke(ownerId: PublicId, sessionId: PublicId, revokedAt: Date): Promise<boolean>;
  revokeAllForUser(ownerId: PublicId, revokedAt: Date): Promise<number>;
}

export interface VerifiedGoogleIdentity {
  readonly subject: string;
  readonly email?: string | undefined;
  readonly emailVerified: boolean;
  readonly displayName?: string | undefined;
  readonly avatarUrl?: string | undefined;
}

export interface GoogleIdTokenVerifyOptions {
  readonly expectedNonce?: string | undefined;
}

export interface GoogleIdTokenVerifier {
  verify(idToken: string, options?: GoogleIdTokenVerifyOptions): Promise<VerifiedGoogleIdentity>;
}

export interface SessionTokenService {
  generateRawToken(): string;
  hashToken(rawToken: string): string;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  generate(): PublicId;
}

export type LogMetadata = Readonly<Record<string, string | number | boolean | undefined>>;

/** Metadata-only logger port. Never pass tokens, cookies, emails, or book content. */
export interface LoggerPort {
  info(event: string, meta?: LogMetadata): void;
  warn(event: string, meta?: LogMetadata): void;
  error(event: string, meta?: LogMetadata): void;
}
