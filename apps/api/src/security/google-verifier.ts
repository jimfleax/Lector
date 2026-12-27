import { OAuth2Client, type TokenPayload } from "google-auth-library";

const ALLOWED_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const DEFAULT_CLOCK_TOLERANCE_SECONDS = 5;
const MAX_ID_TOKEN_LENGTH = 8192;

export type InvalidIdTokenCode =
  | "MALFORMED_TOKEN"
  | "VERIFICATION_FAILED"
  | "MISSING_PAYLOAD"
  | "INVALID_AUDIENCE"
  | "INVALID_ISSUER"
  | "TOKEN_EXPIRED"
  | "MISSING_SUBJECT"
  | "UNVERIFIED_EMAIL"
  | "NONCE_MISMATCH";

export class InvalidIdTokenError extends Error {
  readonly code: InvalidIdTokenCode;

  constructor(code: InvalidIdTokenCode, message: string) {
    super(message);
    this.name = "InvalidIdTokenError";
    this.code = code;
  }
}

export interface VerifiedGoogleIdentity {
  readonly subject: string;
  readonly emailVerified: boolean;
  readonly email?: string;
  readonly displayName?: string;
  readonly avatarUrl?: string;
}

export interface VerifyGoogleIdTokenOptions {
  readonly expectedNonce?: string;
}

export interface GoogleIdTokenVerifier {
  verify(idToken: string, options?: VerifyGoogleIdTokenOptions): Promise<VerifiedGoogleIdentity>;
}

export interface GoogleLoginTicketLike {
  getPayload(): TokenPayload | undefined;
}

export interface GoogleIdTokenClient {
  verifyIdToken(options: { idToken: string; audience: string }): Promise<GoogleLoginTicketLike>;
}

export interface CreateGoogleIdTokenVerifierOptions {
  readonly clientId: string;
  readonly client?: GoogleIdTokenClient;
  readonly clockToleranceSeconds?: number;
  readonly nowSeconds?: () => number;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function createGoogleIdTokenVerifier(
  options: CreateGoogleIdTokenVerifierOptions,
): GoogleIdTokenVerifier {
  const clientId = options.clientId.trim();
  if (clientId.length === 0) {
    throw new Error("Google OAuth clientId must be a non-empty string");
  }

  const client: GoogleIdTokenClient = options.client ?? new OAuth2Client(clientId);
  const clockToleranceSeconds = options.clockToleranceSeconds ?? DEFAULT_CLOCK_TOLERANCE_SECONDS;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  return {
    async verify(
      idToken: string,
      verifyOptions?: VerifyGoogleIdTokenOptions,
    ): Promise<VerifiedGoogleIdentity> {
      if (
        typeof idToken !== "string" ||
        idToken.trim().length === 0 ||
        idToken.length > MAX_ID_TOKEN_LENGTH
      ) {
        throw new InvalidIdTokenError("MALFORMED_TOKEN", "Google ID token is malformed");
      }

      let ticket: GoogleLoginTicketLike;
      try {
        ticket = await client.verifyIdToken({
          idToken,
          audience: clientId,
        });
      } catch {
        throw new InvalidIdTokenError("VERIFICATION_FAILED", "Google ID token verification failed");
      }

      const payload = ticket.getPayload();
      if (!payload) {
        throw new InvalidIdTokenError("MISSING_PAYLOAD", "Google ID token payload is missing");
      }

      if (payload.aud !== clientId) {
        throw new InvalidIdTokenError("INVALID_AUDIENCE", "Google ID token audience mismatch");
      }

      if (typeof payload.iss !== "string" || !ALLOWED_ISSUERS.has(payload.iss)) {
        throw new InvalidIdTokenError("INVALID_ISSUER", "Google ID token issuer is invalid");
      }

      if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
        throw new InvalidIdTokenError("TOKEN_EXPIRED", "Google ID token expiration is invalid");
      }

      if (payload.exp <= nowSeconds() - clockToleranceSeconds) {
        throw new InvalidIdTokenError("TOKEN_EXPIRED", "Google ID token has expired");
      }

      if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
        throw new InvalidIdTokenError("MISSING_SUBJECT", "Google ID token subject is missing");
      }

      if (verifyOptions?.expectedNonce !== undefined) {
        if (payload.nonce !== verifyOptions.expectedNonce) {
          throw new InvalidIdTokenError("NONCE_MISMATCH", "Google ID token nonce mismatch");
        }
      }

      const hasEmail = typeof payload.email === "string" && payload.email.trim().length > 0;
      const emailVerified = payload.email_verified === true;
      if (hasEmail && !emailVerified) {
        throw new InvalidIdTokenError("UNVERIFIED_EMAIL", "Google account email must be verified");
      }

      const identity: {
        subject: string;
        emailVerified: boolean;
        email?: string;
        displayName?: string;
        avatarUrl?: string;
      } = {
        subject: payload.sub.trim(),
        emailVerified,
      };

      if (hasEmail && payload.email !== undefined) {
        identity.email = payload.email.trim();
      }
      if (typeof payload.name === "string" && payload.name.trim().length > 0) {
        identity.displayName = payload.name.trim();
      }
      if (typeof payload.picture === "string" && isHttpsUrl(payload.picture)) {
        identity.avatarUrl = payload.picture;
      }

      return identity;
    },
  };
}
