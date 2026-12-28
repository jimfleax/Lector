import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encryptBackupBuffer } from "./crypto.js";
import { type BackupFormat, type BackupManifest, createBackupManifest } from "./manifest.js";

export interface WriteBackupMetadata {
  source: string;
  format: BackupFormat;
  createdAt?: string;
  collectionCounts?: Record<string, number>;
}

export interface WrittenBackupResult {
  encPath: string;
  manifestPath: string;
  manifest: BackupManifest;
}

const SAFE_BASENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function assertSafeBaseName(baseName: string): void {
  if (!SAFE_BASENAME_RE.test(baseName) || baseName.includes("..")) {
    throw new Error("Invalid backup baseName: must be alphanumeric with . _ - only");
  }
}

function writeFileAtomicRestricted(targetPath: string, content: Buffer): void {
  const tempPath = `${targetPath}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(tempPath, content, { mode: 0o600 });
    chmodSync(tempPath, 0o600);
    renameSync(tempPath, targetPath);
    chmodSync(targetPath, 0o600);
  } catch (err) {
    rmSync(tempPath, { force: true });
    throw err;
  }
}

/**
 * Encrypts plaintext using AES-256-GCM and writes `<baseName>.enc` and
 * `<baseName>.manifest.json` atomically with mode 0600.
 */
export function writeEncryptedBackup(
  outputDir: string,
  baseName: string,
  plaintext: Buffer,
  key: Buffer,
  meta: WriteBackupMetadata,
): WrittenBackupResult {
  assertSafeBaseName(baseName);
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });

  const ciphertext = encryptBackupBuffer(plaintext, key);
  const manifest = createBackupManifest({
    source: meta.source,
    format: meta.format,
    plaintext,
    ciphertext,
    createdAt: meta.createdAt,
    collectionCounts: meta.collectionCounts,
  });

  const encPath = join(outputDir, `${baseName}.enc`);
  const manifestPath = join(outputDir, `${baseName}.manifest.json`);

  writeFileAtomicRestricted(encPath, ciphertext);
  writeFileAtomicRestricted(manifestPath, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));

  return { encPath, manifestPath, manifest };
}
