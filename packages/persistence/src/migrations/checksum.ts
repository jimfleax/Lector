import { createHash } from "node:crypto";

/** Compute a deterministic SHA-256 hex checksum for a migration source string. */
export function computeMigrationChecksum(source: string): string {
  return createHash("sha256").update(source, "utf8").digest("hex");
}
