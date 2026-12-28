import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { decryptBackupBuffer } from "./crypto.js";
import {
  type BackupManifest,
  validateBackupManifest,
  verifyManifestIntegrity,
} from "./manifest.js";

export interface VerifyBackupResult {
  ok: true;
  plaintextBytes: number;
  rtoVerifyMs: number;
  manifest: BackupManifest;
}

export interface VerifiedBackupInternal {
  manifest: BackupManifest;
  plaintext: Buffer;
  rtoVerifyMs: number;
}

export function loadAndVerifyEncryptedBackup(
  encPath: string,
  manifestPath: string,
  key: Buffer,
): VerifiedBackupInternal {
  const startedAt = performance.now();
  const manifestRaw = readFileSync(manifestPath, "utf8");
  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(manifestRaw);
  } catch {
    throw new Error("Invalid backup manifest: malformed JSON");
  }

  const manifest = validateBackupManifest(parsedManifest);
  const ciphertext = readFileSync(encPath);

  verifyManifestIntegrity(manifest, ciphertext);
  const plaintext = decryptBackupBuffer(ciphertext, key);
  verifyManifestIntegrity(manifest, ciphertext, plaintext);

  const rtoVerifyMs = Math.max(0, Number((performance.now() - startedAt).toFixed(3)));
  return { manifest, plaintext, rtoVerifyMs };
}

/**
 * Verifies ciphertext SHA-256, decrypts with AES-256-GCM, and verifies plaintext SHA-256.
 * Never returns plaintext bytes or key material.
 */
export function verifyEncryptedBackup(
  encPath: string,
  manifestPath: string,
  key: Buffer,
): VerifyBackupResult {
  const { manifest, plaintext, rtoVerifyMs } = loadAndVerifyEncryptedBackup(
    encPath,
    manifestPath,
    key,
  );
  return {
    ok: true,
    plaintextBytes: plaintext.byteLength,
    rtoVerifyMs,
    manifest,
  };
}
