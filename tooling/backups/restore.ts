import { performance } from "node:perf_hooks";
import type { BackupManifest } from "./manifest.js";
import { loadAndVerifyEncryptedBackup } from "./verify.js";

export type RestoreBackupFn = (plaintext: Buffer, manifest: BackupManifest) => Promise<void> | void;

export interface RestoreBackupResult {
  ok: true;
  plaintextBytes: number;
  rtoVerifyMs: number;
  rtoRestoreMs: number;
  manifest: BackupManifest;
}

/**
 * Verifies ciphertext integrity, decrypts, and verifies plaintext integrity
 * strictly before invoking `restoreFn`. Never invokes `restoreFn` on tamper.
 */
export async function restoreEncryptedBackup(
  encPath: string,
  manifestPath: string,
  key: Buffer,
  restoreFn: RestoreBackupFn,
): Promise<RestoreBackupResult> {
  const { manifest, plaintext, rtoVerifyMs } = loadAndVerifyEncryptedBackup(
    encPath,
    manifestPath,
    key,
  );

  const restoreStart = performance.now();
  await restoreFn(plaintext, manifest);
  const rtoRestoreMs = Math.max(0, Number((performance.now() - restoreStart).toFixed(3)));

  return {
    ok: true,
    plaintextBytes: plaintext.byteLength,
    rtoVerifyMs,
    rtoRestoreMs,
    manifest,
  };
}
