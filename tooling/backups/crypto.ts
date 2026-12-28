import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

export const BACKUP_MAGIC = "LCTB1";
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_KEY_BYTES = 32;
export const BACKUP_IV_BYTES = 12;
export const BACKUP_AUTH_TAG_BYTES = 16;

const MAGIC_BUFFER = Buffer.from(BACKUP_MAGIC, "ascii");
const HEADER_BYTES = MAGIC_BUFFER.byteLength + 1;
const MIN_ENVELOPE_BYTES = HEADER_BYTES + BACKUP_IV_BYTES + BACKUP_AUTH_TAG_BYTES;
const HEX_KEY_RE = /^[0-9a-fA-F]{64}$/;
const BASE64_KEY_RE = /^[A-Za-z0-9+/]{43}=$/;

function assertValidKeyBuffer(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.byteLength !== BACKUP_KEY_BYTES) {
    throw new Error(`Invalid backup encryption key: expected ${BACKUP_KEY_BYTES} bytes`);
  }
}

/**
 * Parses a 32-byte AES-256 backup key encoded as 64-char hex or canonical base64.
 * Never echoes the raw input in thrown errors.
 */
export function parseBackupKey(raw: string): Buffer {
  if (typeof raw !== "string") {
    throw new Error("Invalid backup encryption key: expected string");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("Invalid backup encryption key: value is empty");
  }
  if (HEX_KEY_RE.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  if (BASE64_KEY_RE.test(trimmed)) {
    const decoded = Buffer.from(trimmed, "base64");
    if (decoded.byteLength === BACKUP_KEY_BYTES && decoded.toString("base64") === trimmed) {
      return decoded;
    }
  }
  throw new Error(
    "Invalid backup encryption key: expected 64-character hex or 32-byte base64 string",
  );
}

/**
 * Encrypts a backup buffer with AES-256-GCM envelope format:
 * MAGIC("LCTB1", 5B) | VERSION(1B) | IV(12B) | AUTH_TAG(16B) | CIPHERTEXT(nB)
 * The 6-byte header is authenticated as AAD.
 */
export function encryptBackupBuffer(plaintext: Buffer, key: Buffer): Buffer {
  assertValidKeyBuffer(key);
  if (!Buffer.isBuffer(plaintext)) {
    throw new Error("Invalid backup plaintext: expected Buffer");
  }

  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC_BUFFER.copy(header, 0);
  header[MAGIC_BUFFER.byteLength] = BACKUP_FORMAT_VERSION;

  const iv = randomBytes(BACKUP_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);

  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([header, iv, authTag, ciphertext]);
}

/**
 * Decrypts and authenticates an AES-256-GCM backup envelope.
 * Rejects truncated input, wrong magic/version, wrong key, or any bit flip.
 */
export function decryptBackupBuffer(envelope: Buffer, key: Buffer): Buffer {
  assertValidKeyBuffer(key);
  if (!Buffer.isBuffer(envelope) || envelope.byteLength < MIN_ENVELOPE_BYTES) {
    throw new Error("Invalid backup envelope: input is truncated");
  }

  const magic = envelope.subarray(0, MAGIC_BUFFER.byteLength);
  if (!timingSafeEqual(magic, MAGIC_BUFFER)) {
    throw new Error("Invalid backup envelope: unrecognized magic header");
  }

  const version = envelope[MAGIC_BUFFER.byteLength];
  if (version !== BACKUP_FORMAT_VERSION) {
    throw new Error("Invalid backup envelope: unsupported format version");
  }

  const header = envelope.subarray(0, HEADER_BYTES);
  const ivStart = HEADER_BYTES;
  const tagStart = ivStart + BACKUP_IV_BYTES;
  const ciphertextStart = tagStart + BACKUP_AUTH_TAG_BYTES;

  const iv = envelope.subarray(ivStart, tagStart);
  const authTag = envelope.subarray(tagStart, ciphertextStart);
  const ciphertext = envelope.subarray(ciphertextStart);

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(header);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("Backup decryption failed: authentication tag mismatch or wrong key");
  }
}
