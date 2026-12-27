import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const AES_GCM_ALG = "aes-256-gcm" as const;
const AES_256_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_AUTH_TAG_BYTES = 16;
const DRIVE_PROVIDER = "google_drive";
const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const OAUTH_STATE_DOMAIN = "lector-drive-oauth-state-v1";
const DOWNLOAD_TICKET_DOMAIN = "lector-drive-download-ticket-v1";
const DEFAULT_OAUTH_STATE_TTL_SECONDS = 600;
const DEFAULT_DOWNLOAD_TICKET_TTL_SECONDS = 300;

export type DriveTokenCryptoErrorCode =
  | "INVALID_KEY"
  | "INVALID_ENVELOPE"
  | "UNKNOWN_KEY_VERSION"
  | "DECRYPT_FAILED"
  | "INVALID_STATE"
  | "STATE_EXPIRED"
  | "INVALID_TICKET"
  | "TICKET_EXPIRED";

export class DriveTokenCryptoError extends Error {
  readonly code: DriveTokenCryptoErrorCode;

  constructor(code: DriveTokenCryptoErrorCode, message: string) {
    super(message);
    this.name = "DriveTokenCryptoError";
    this.code = code;
  }
}

export interface EncryptedDriveTokenEnvelope {
  readonly alg: typeof AES_GCM_ALG;
  readonly keyVersion: string;
  readonly iv: string;
  readonly authTag: string;
  readonly ciphertext: string;
}

export interface CreateDriveTokenCipherOptions {
  readonly primaryKeyBase64: string;
  readonly primaryKeyVersion: string;
  readonly previousKeys?: Readonly<Record<string, string>> | undefined;
}

export interface DriveTokenCipher {
  encrypt(plaintext: string, userId: string): EncryptedDriveTokenEnvelope;
  decrypt(envelope: EncryptedDriveTokenEnvelope, userId: string): string;
}

export interface SignDriveOAuthStateInput {
  readonly userId: string;
  readonly nonce?: string | undefined;
  readonly ttlSeconds?: number | undefined;
  readonly nowMs?: number | undefined;
}

export interface DriveOAuthStateClaims {
  readonly userId: string;
  readonly nonce: string;
  readonly exp: number;
}

export interface DriveOAuthStateService {
  sign(input: SignDriveOAuthStateInput): string;
  verify(state: string, expectedUserId?: string, nowMs?: number): DriveOAuthStateClaims;
}

export interface SignDriveDownloadTicketInput {
  readonly userId: string;
  readonly bookId: string;
  readonly driveFileId: string;
  readonly ttlSeconds?: number | undefined;
  readonly jti?: string | undefined;
  readonly nowMs?: number | undefined;
}

export interface DriveDownloadTicketClaims {
  readonly userId: string;
  readonly bookId: string;
  readonly driveFileId: string;
  readonly exp: number;
  readonly jti: string;
}

export interface VerifyDriveDownloadTicketExpected {
  readonly userId?: string | undefined;
  readonly bookId?: string | undefined;
  readonly driveFileId?: string | undefined;
}

export interface DriveDownloadTicketService {
  sign(input: SignDriveDownloadTicketInput): string;
  verify(
    ticket: string,
    expected?: VerifyDriveDownloadTicketExpected,
    nowMs?: number,
  ): DriveDownloadTicketClaims;
}

function decodeStrictBase64Key(rawKeyBase64: string, label: string): Buffer {
  if (typeof rawKeyBase64 !== "string" || rawKeyBase64.length === 0) {
    throw new DriveTokenCryptoError("INVALID_KEY", `${label} must be a non-empty base64 string`);
  }
  if (!STRICT_BASE64_REGEX.test(rawKeyBase64)) {
    throw new DriveTokenCryptoError("INVALID_KEY", `${label} must be valid base64`);
  }
  const key = Buffer.from(rawKeyBase64, "base64");
  if (key.byteLength !== AES_256_KEY_BYTES) {
    throw new DriveTokenCryptoError("INVALID_KEY", `${label} must decode to exactly 32 bytes`);
  }
  return key;
}

function buildTokenAad(userId: string, keyVersion: string): Buffer {
  return Buffer.from(`${userId}:${DRIVE_PROVIDER}:${keyVersion}`, "utf8");
}

function assertNonEmptyString(
  value: unknown,
  code: DriveTokenCryptoErrorCode,
  label: string,
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new DriveTokenCryptoError(code, `${label} must be a non-empty string`);
  }
  return value;
}

function signHmacToken(domain: string, secret: string, payload: Record<string, unknown>): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = createHmac("sha256", secret)
    .update(`${domain}.${payloadB64}`, "utf8")
    .digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

function verifyHmacToken(
  domain: string,
  secret: string,
  token: string,
  invalidCode: DriveTokenCryptoErrorCode,
): Record<string, unknown> {
  if (typeof token !== "string" || token.length === 0) {
    throw new DriveTokenCryptoError(invalidCode, "Signed token is missing");
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    throw new DriveTokenCryptoError(invalidCode, "Malformed signed token");
  }
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    throw new DriveTokenCryptoError(invalidCode, "Malformed signed token");
  }

  const expectedSig = createHmac("sha256", secret)
    .update(`${domain}.${payloadB64}`, "utf8")
    .digest();
  const actualSig = Buffer.from(sigB64, "base64url");
  if (actualSig.byteLength !== expectedSig.byteLength || !timingSafeEqual(actualSig, expectedSig)) {
    throw new DriveTokenCryptoError(invalidCode, "Invalid signed token signature");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new DriveTokenCryptoError(invalidCode, "Invalid signed token payload");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DriveTokenCryptoError(invalidCode, "Invalid signed token payload");
  }
  return parsed as Record<string, unknown>;
}

/**
 * Creates an AES-256-GCM envelope cipher for Google Drive refresh tokens.
 * Supports dual-key rotation via `previousKeys` while encrypting new tokens with the primary key.
 */
export function createDriveTokenCipher(options: CreateDriveTokenCipherOptions): DriveTokenCipher {
  const primaryKeyVersion = assertNonEmptyString(
    options.primaryKeyVersion,
    "INVALID_KEY",
    "primaryKeyVersion",
  );
  const keyRing = new Map<string, Buffer>();
  keyRing.set(
    primaryKeyVersion,
    decodeStrictBase64Key(options.primaryKeyBase64, "primaryKeyBase64"),
  );

  if (options.previousKeys !== undefined) {
    for (const [version, keyBase64] of Object.entries(options.previousKeys)) {
      if (version.trim().length === 0) {
        throw new DriveTokenCryptoError("INVALID_KEY", "previousKeys version must be non-empty");
      }
      if (!keyRing.has(version)) {
        keyRing.set(version, decodeStrictBase64Key(keyBase64, `previousKeys[${version}]`));
      }
    }
  }

  const primaryKey = keyRing.get(primaryKeyVersion);
  if (!primaryKey) {
    throw new DriveTokenCryptoError("INVALID_KEY", "Primary encryption key unavailable");
  }

  return {
    encrypt(plaintext: string, userId: string): EncryptedDriveTokenEnvelope {
      assertNonEmptyString(plaintext, "INVALID_ENVELOPE", "plaintext");
      assertNonEmptyString(userId, "INVALID_ENVELOPE", "userId");

      const iv = randomBytes(GCM_IV_BYTES);
      const cipher = createCipheriv(AES_GCM_ALG, primaryKey, iv, {
        authTagLength: GCM_AUTH_TAG_BYTES,
      });
      cipher.setAAD(buildTokenAad(userId, primaryKeyVersion));

      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const authTag = cipher.getAuthTag();

      return {
        alg: AES_GCM_ALG,
        keyVersion: primaryKeyVersion,
        iv: iv.toString("base64"),
        authTag: authTag.toString("base64"),
        ciphertext: ciphertext.toString("base64"),
      };
    },

    decrypt(envelope: EncryptedDriveTokenEnvelope, userId: string): string {
      assertNonEmptyString(userId, "INVALID_ENVELOPE", "userId");
      if (
        envelope === null ||
        typeof envelope !== "object" ||
        envelope.alg !== AES_GCM_ALG ||
        typeof envelope.keyVersion !== "string" ||
        envelope.keyVersion.length === 0 ||
        typeof envelope.iv !== "string" ||
        typeof envelope.authTag !== "string" ||
        typeof envelope.ciphertext !== "string"
      ) {
        throw new DriveTokenCryptoError("INVALID_ENVELOPE", "Malformed Drive token envelope");
      }

      const key = keyRing.get(envelope.keyVersion);
      if (!key) {
        throw new DriveTokenCryptoError(
          "UNKNOWN_KEY_VERSION",
          `Unknown Drive token keyVersion: ${envelope.keyVersion}`,
        );
      }

      if (
        !STRICT_BASE64_REGEX.test(envelope.iv) ||
        !STRICT_BASE64_REGEX.test(envelope.authTag) ||
        !STRICT_BASE64_REGEX.test(envelope.ciphertext)
      ) {
        throw new DriveTokenCryptoError("INVALID_ENVELOPE", "Malformed Drive token envelope");
      }

      const iv = Buffer.from(envelope.iv, "base64");
      const authTag = Buffer.from(envelope.authTag, "base64");
      const ciphertext = Buffer.from(envelope.ciphertext, "base64");
      if (iv.byteLength !== GCM_IV_BYTES || authTag.byteLength !== GCM_AUTH_TAG_BYTES) {
        throw new DriveTokenCryptoError("INVALID_ENVELOPE", "Invalid Drive token envelope length");
      }

      try {
        const decipher = createDecipheriv(AES_GCM_ALG, key, iv, {
          authTagLength: GCM_AUTH_TAG_BYTES,
        });
        decipher.setAAD(buildTokenAad(userId, envelope.keyVersion));
        decipher.setAuthTag(authTag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      } catch {
        throw new DriveTokenCryptoError("DECRYPT_FAILED", "Failed to decrypt Drive token envelope");
      }
    },
  };
}

/**
 * HMAC-SHA256 signed OAuth state service bound to `(userId, nonce, exp)`.
 */
export function createDriveOAuthStateService(secret: string): DriveOAuthStateService {
  assertNonEmptyString(secret, "INVALID_KEY", "OAuth state secret");

  return {
    sign(input: SignDriveOAuthStateInput): string {
      const userId = assertNonEmptyString(input.userId, "INVALID_STATE", "userId");
      const nonce =
        input.nonce !== undefined
          ? assertNonEmptyString(input.nonce, "INVALID_STATE", "nonce")
          : randomBytes(16).toString("base64url");
      const ttlSeconds = input.ttlSeconds ?? DEFAULT_OAUTH_STATE_TTL_SECONDS;
      if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
        throw new DriveTokenCryptoError("INVALID_STATE", "ttlSeconds must be a positive integer");
      }
      const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
      const exp = nowSeconds + ttlSeconds;

      return signHmacToken(OAUTH_STATE_DOMAIN, secret, { userId, nonce, exp });
    },

    verify(state: string, expectedUserId?: string, nowMs?: number): DriveOAuthStateClaims {
      const payload = verifyHmacToken(OAUTH_STATE_DOMAIN, secret, state, "INVALID_STATE");
      const { userId, nonce, exp } = payload;
      if (
        typeof userId !== "string" ||
        userId.length === 0 ||
        typeof nonce !== "string" ||
        nonce.length === 0 ||
        typeof exp !== "number" ||
        !Number.isFinite(exp)
      ) {
        throw new DriveTokenCryptoError("INVALID_STATE", "Invalid OAuth state claims");
      }

      const nowSeconds = Math.floor((nowMs ?? Date.now()) / 1000);
      if (exp <= nowSeconds) {
        throw new DriveTokenCryptoError("STATE_EXPIRED", "OAuth state has expired");
      }

      if (expectedUserId !== undefined && userId !== expectedUserId) {
        throw new DriveTokenCryptoError("INVALID_STATE", "OAuth state user mismatch");
      }

      return { userId, nonce, exp };
    },
  };
}

/**
 * HMAC-SHA256 signed download ticket service bound to `(userId, bookId, driveFileId, exp)`.
 * Never embeds Google access or refresh tokens.
 */
export function createDriveDownloadTicketService(secret: string): DriveDownloadTicketService {
  assertNonEmptyString(secret, "INVALID_KEY", "Download ticket secret");

  return {
    sign(input: SignDriveDownloadTicketInput): string {
      const userId = assertNonEmptyString(input.userId, "INVALID_TICKET", "userId");
      const bookId = assertNonEmptyString(input.bookId, "INVALID_TICKET", "bookId");
      const driveFileId = assertNonEmptyString(input.driveFileId, "INVALID_TICKET", "driveFileId");
      const ttlSeconds = input.ttlSeconds ?? DEFAULT_DOWNLOAD_TICKET_TTL_SECONDS;
      if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
        throw new DriveTokenCryptoError("INVALID_TICKET", "ttlSeconds must be a positive integer");
      }
      const jti =
        input.jti !== undefined
          ? assertNonEmptyString(input.jti, "INVALID_TICKET", "jti")
          : randomBytes(16).toString("base64url");
      const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
      const exp = nowSeconds + ttlSeconds;

      return signHmacToken(DOWNLOAD_TICKET_DOMAIN, secret, {
        userId,
        bookId,
        driveFileId,
        exp,
        jti,
      });
    },

    verify(
      ticket: string,
      expected?: VerifyDriveDownloadTicketExpected,
      nowMs?: number,
    ): DriveDownloadTicketClaims {
      const payload = verifyHmacToken(DOWNLOAD_TICKET_DOMAIN, secret, ticket, "INVALID_TICKET");
      const { userId, bookId, driveFileId, exp, jti } = payload;
      if (
        typeof userId !== "string" ||
        userId.length === 0 ||
        typeof bookId !== "string" ||
        bookId.length === 0 ||
        typeof driveFileId !== "string" ||
        driveFileId.length === 0 ||
        typeof exp !== "number" ||
        !Number.isFinite(exp) ||
        typeof jti !== "string" ||
        jti.length === 0
      ) {
        throw new DriveTokenCryptoError("INVALID_TICKET", "Invalid download ticket claims");
      }

      const nowSeconds = Math.floor((nowMs ?? Date.now()) / 1000);
      if (exp <= nowSeconds) {
        throw new DriveTokenCryptoError("TICKET_EXPIRED", "Download ticket has expired");
      }

      if (expected?.userId !== undefined && userId !== expected.userId) {
        throw new DriveTokenCryptoError("INVALID_TICKET", "Download ticket user mismatch");
      }
      if (expected?.bookId !== undefined && bookId !== expected.bookId) {
        throw new DriveTokenCryptoError("INVALID_TICKET", "Download ticket book mismatch");
      }
      if (expected?.driveFileId !== undefined && driveFileId !== expected.driveFileId) {
        throw new DriveTokenCryptoError("INVALID_TICKET", "Download ticket file mismatch");
      }

      return { userId, bookId, driveFileId, exp, jti };
    },
  };
}
