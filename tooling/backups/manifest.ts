import { createHash, timingSafeEqual } from "node:crypto";

export type BackupFormat = "mongodump-archive-gzip" | "json-snapshot";

export interface BackupManifest {
  schemaVersion: 1;
  createdAt: string;
  source: string;
  format: BackupFormat;
  cipher: "aes-256-gcm";
  plaintextBytes: number;
  ciphertextBytes: number;
  plaintextSha256: string;
  ciphertextSha256: string;
  collectionCounts?: Record<string, number>;
  rpoTargetHours: 24;
  rtoTargetHours: 24;
}

export interface CreateBackupManifestInput {
  source: string;
  format: BackupFormat;
  plaintext: Buffer;
  ciphertext: Buffer;
  createdAt?: string;
  collectionCounts?: Record<string, number>;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const VALID_FORMATS = new Set<BackupFormat>(["mongodump-archive-gzip", "json-snapshot"]);

export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function hashesEqual(actualHex: string, expectedHex: string): boolean {
  if (!SHA256_HEX_RE.test(actualHex) || !SHA256_HEX_RE.test(expectedHex)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(actualHex, "hex"), Buffer.from(expectedHex, "hex"));
}

export function createBackupManifest(input: CreateBackupManifestInput): BackupManifest {
  const manifest: BackupManifest = {
    schemaVersion: 1,
    createdAt: input.createdAt ?? new Date().toISOString(),
    source: input.source,
    format: input.format,
    cipher: "aes-256-gcm",
    plaintextBytes: input.plaintext.byteLength,
    ciphertextBytes: input.ciphertext.byteLength,
    plaintextSha256: sha256Hex(input.plaintext),
    ciphertextSha256: sha256Hex(input.ciphertext),
    rpoTargetHours: 24,
    rtoTargetHours: 24,
  };

  if (input.collectionCounts !== undefined) {
    manifest.collectionCounts = { ...input.collectionCounts };
  }

  return validateBackupManifest(manifest);
}

export function validateBackupManifest(raw: unknown): BackupManifest {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid backup manifest: expected object");
  }
  const rec = raw as Record<string, unknown>;

  if (rec.schemaVersion !== 1) {
    throw new Error("Invalid backup manifest: unsupported schemaVersion");
  }
  if (typeof rec.createdAt !== "string" || Number.isNaN(Date.parse(rec.createdAt))) {
    throw new Error("Invalid backup manifest: invalid createdAt timestamp");
  }
  if (typeof rec.source !== "string" || rec.source.trim().length === 0) {
    throw new Error("Invalid backup manifest: invalid source");
  }
  if (typeof rec.format !== "string" || !VALID_FORMATS.has(rec.format as BackupFormat)) {
    throw new Error("Invalid backup manifest: invalid format");
  }
  if (rec.cipher !== "aes-256-gcm") {
    throw new Error("Invalid backup manifest: unsupported cipher");
  }
  if (
    typeof rec.plaintextBytes !== "number" ||
    !Number.isInteger(rec.plaintextBytes) ||
    rec.plaintextBytes < 0
  ) {
    throw new Error("Invalid backup manifest: invalid plaintextBytes");
  }
  if (
    typeof rec.ciphertextBytes !== "number" ||
    !Number.isInteger(rec.ciphertextBytes) ||
    rec.ciphertextBytes < 0
  ) {
    throw new Error("Invalid backup manifest: invalid ciphertextBytes");
  }
  if (typeof rec.plaintextSha256 !== "string" || !SHA256_HEX_RE.test(rec.plaintextSha256)) {
    throw new Error("Invalid backup manifest: invalid plaintextSha256");
  }
  if (typeof rec.ciphertextSha256 !== "string" || !SHA256_HEX_RE.test(rec.ciphertextSha256)) {
    throw new Error("Invalid backup manifest: invalid ciphertextSha256");
  }
  if (rec.rpoTargetHours !== 24 || rec.rtoTargetHours !== 24) {
    throw new Error("Invalid backup manifest: unexpected RPO/RTO target hours");
  }

  let collectionCounts: Record<string, number> | undefined;
  if (rec.collectionCounts !== undefined) {
    if (
      rec.collectionCounts === null ||
      typeof rec.collectionCounts !== "object" ||
      Array.isArray(rec.collectionCounts)
    ) {
      throw new Error("Invalid backup manifest: invalid collectionCounts");
    }
    collectionCounts = {};
    for (const [name, count] of Object.entries(rec.collectionCounts as Record<string, unknown>)) {
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
        throw new Error("Invalid backup manifest: invalid collection count value");
      }
      collectionCounts[name] = count;
    }
  }

  const manifest: BackupManifest = {
    schemaVersion: 1,
    createdAt: rec.createdAt,
    source: rec.source,
    format: rec.format as BackupFormat,
    cipher: "aes-256-gcm",
    plaintextBytes: rec.plaintextBytes,
    ciphertextBytes: rec.ciphertextBytes,
    plaintextSha256: rec.plaintextSha256,
    ciphertextSha256: rec.ciphertextSha256,
    rpoTargetHours: 24,
    rtoTargetHours: 24,
  };

  if (collectionCounts !== undefined) {
    manifest.collectionCounts = collectionCounts;
  }

  return manifest;
}

export function verifyManifestIntegrity(
  manifest: BackupManifest,
  ciphertextBuffer: Buffer,
  plaintextBuffer?: Buffer,
): void {
  if (ciphertextBuffer.byteLength !== manifest.ciphertextBytes) {
    throw new Error("Backup integrity check failed: ciphertext byte length mismatch");
  }
  const actualCiphertextHash = sha256Hex(ciphertextBuffer);
  if (!hashesEqual(actualCiphertextHash, manifest.ciphertextSha256)) {
    throw new Error("Backup integrity check failed: ciphertext SHA-256 mismatch");
  }

  if (plaintextBuffer !== undefined) {
    if (plaintextBuffer.byteLength !== manifest.plaintextBytes) {
      throw new Error("Backup integrity check failed: plaintext byte length mismatch");
    }
    const actualPlaintextHash = sha256Hex(plaintextBuffer);
    if (!hashesEqual(actualPlaintextHash, manifest.plaintextSha256)) {
      throw new Error("Backup integrity check failed: plaintext SHA-256 mismatch");
    }
  }
}
