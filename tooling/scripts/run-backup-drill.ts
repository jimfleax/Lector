import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { writeEncryptedBackup } from "../backups/backup.js";
import { decryptBackupBuffer, parseBackupKey } from "../backups/crypto.js";
import { restoreEncryptedBackup } from "../backups/restore.js";
import { verifyEncryptedBackup } from "../backups/verify.js";

type DrillMode = "synthetic" | "mongodump";

interface DrillSummary {
  ok: true;
  mode: DrillMode;
  format: "json-snapshot" | "mongodump-archive-gzip";
  plaintextBytes: number;
  ciphertextBytes: number;
  tamperRejected: boolean;
  rpoTargetHours: number;
  rtoTargetHours: number;
  backupEncryptMs: number;
  rtoVerifyMs: number;
  rtoRestoreMs: number;
  executedAt: string;
}

function parseMode(args: string[]): DrillMode {
  const modeArg = args.find((arg) => arg.startsWith("--mode="));
  if (!modeArg) {
    return "synthetic";
  }
  const value = modeArg.slice("--mode=".length);
  if (value === "synthetic" || value === "mongodump") {
    return value;
  }
  throw new Error("Invalid --mode argument: expected synthetic or mongodump");
}

function buildSyntheticPayload(): { plaintext: Buffer; collectionCounts: Record<string, number> } {
  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    collections: {
      users: [{ id: "drill-user-1", role: "reader" }],
      books: [{ id: "drill-book-1", title: "Backup Drill Fixture" }],
      annotations: [{ id: "drill-ann-1", bookId: "drill-book-1", kind: "highlight" }],
    },
  };
  return {
    plaintext: Buffer.from(JSON.stringify(snapshot), "utf8"),
    collectionCounts: {
      users: snapshot.collections.users.length,
      books: snapshot.collections.books.length,
      annotations: snapshot.collections.annotations.length,
    },
  };
}

function dumpWithMongodump(mongoUri: string): Buffer {
  try {
    return execFileSync("mongodump", [`--uri=${mongoUri}`, "--archive", "--gzip"], {
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new Error(
      "mongodump command failed (verify mongodump is installed and URI is reachable)",
    );
  }
}

export async function runBackupDrill(args: string[] = []): Promise<DrillSummary> {
  const mode = parseMode(args);
  const workDir = mkdtempSync(join(tmpdir(), "lector-backup-drill-"));

  try {
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: standalone CLI drill reads env directly
    const key = process.env.BACKUP_ENCRYPTION_KEY
      ? // biome-ignore lint/suspicious/noUndeclaredEnvVars: standalone CLI drill reads env directly
        parseBackupKey(process.env.BACKUP_ENCRYPTION_KEY)
      : randomBytes(32);

    let plaintext: Buffer;
    let format: "json-snapshot" | "mongodump-archive-gzip";
    let collectionCounts: Record<string, number> | undefined;

    if (mode === "mongodump") {
      // biome-ignore lint/suspicious/noUndeclaredEnvVars: standalone CLI drill reads env directly
      const mongoUri = process.env.BACKUP_MONGODB_URI?.trim();
      if (!mongoUri) {
        throw new Error("--mode=mongodump requires BACKUP_MONGODB_URI environment variable");
      }
      plaintext = dumpWithMongodump(mongoUri);
      format = "mongodump-archive-gzip";
    } else {
      const synthetic = buildSyntheticPayload();
      plaintext = synthetic.plaintext;
      collectionCounts = synthetic.collectionCounts;
      format = "json-snapshot";
    }

    const encryptStart = performance.now();
    const written = writeEncryptedBackup(workDir, "drill", plaintext, key, {
      source: mode,
      format,
      collectionCounts,
    });
    const backupEncryptMs = Math.max(0, Number((performance.now() - encryptStart).toFixed(3)));

    // Verify single-bit ciphertext tamper is rejected before decryption succeeds.
    const tamperedPath = join(workDir, "drill.tampered.enc");
    const encBytes = readFileSync(written.encPath);
    const tampered = Buffer.from(encBytes);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0x01;
    writeFileSync(tamperedPath, tampered, { mode: 0o600 });

    let tamperRejected = false;
    try {
      decryptBackupBuffer(readFileSync(tamperedPath), key);
    } catch {
      tamperRejected = true;
    }
    if (!tamperRejected) {
      throw new Error("Backup drill failed: tampered ciphertext was not rejected");
    }

    const verified = verifyEncryptedBackup(written.encPath, written.manifestPath, key);
    const restored = await restoreEncryptedBackup(
      written.encPath,
      written.manifestPath,
      key,
      async (restoredBytes) => {
        if (!restoredBytes.equals(plaintext)) {
          throw new Error("Backup drill failed: restored payload does not match source");
        }
      },
    );

    return {
      ok: true,
      mode,
      format,
      plaintextBytes: verified.plaintextBytes,
      ciphertextBytes: written.manifest.ciphertextBytes,
      tamperRejected,
      rpoTargetHours: written.manifest.rpoTargetHours,
      rtoTargetHours: written.manifest.rtoTargetHours,
      backupEncryptMs,
      rtoVerifyMs: verified.rtoVerifyMs,
      rtoRestoreMs: restored.rtoRestoreMs,
      executedAt: new Date().toISOString(),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  runBackupDrill(process.argv.slice(2))
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "Backup drill failed";
      console.error(message);
      process.exitCode = 1;
    });
}
