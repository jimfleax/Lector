# Runbook: Backup Failure and Recovery

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [Infra §5](../10_INFRASTRUCTURE_OPERATIONS.md), `D-57`, `D-67`, `T-54`, `R-16`, `R-17`, `R-18`
- **Scope:** Diagnosing missed, failed, or corrupted encrypted database backups and restoring RPO <= 24h margin.

## 1. Alert Triggers

- No verified backup completed within the last 12–24 hours (`RPO` threshold warning at 12h, critical at 24h).
- Backup encryption, SHA-256 manifest verification, or upload step exited non-zero.
- R2 free-tier storage or Class A/B operation budget threshold approaching (`R-17`).

## 2. Triage Checklist

1. Check latest backup job metadata (status, start/end timestamps, attempt count, error category — never log credentials or DB contents).
2. Classify failure category:
   - **Export / Atlas connectivity:** Verify Atlas cluster health, network access list, and `MONGODB_URI` validity.
   - **Encryption / key error:** Confirm `BACKUP_ENCRYPTION_KEY` is present and decodes to 32 bytes; if lost, jump to [lost-backup-key.md](./lost-backup-key.md).
   - **Storage / quota (when R2 is active):** Check R2 bucket usage against the 10 GB-month free allowance; prune expired backups only after verifying a newer healthy backup exists.
   - **Runtime / memory timeout:** Check dump size against workflow/function timeout and memory limits (`R-16`).

## 3. Recovery Steps

1. Fix the underlying cause (connectivity, credential, quota, or runtime limit).
2. Re-run the backup and verification CLI against a fresh timestamped key/path (never overwrite the last known good backup).
3. Verify the new backup artifact:
   - Exists and has expected non-zero byte size.
   - Decrypts cleanly with AES-256-GCM auth-tag check.
   - SHA-256 checksum matches the manifest.
   - Manifest records migration/schema version, timestamp, and deployment identifier.
4. Confirm retention cleanup deletes only objects older than the retention window **after** verification passes.
5. Update incident record with root cause, backup gap duration, and verification timestamp.

## 4. Secret & Data Safety Rules

- Never upload unencrypted MongoDB dumps to object storage.
- Never disable verification checks to force a backup green.
- Never log `MONGODB_URI`, `BACKUP_ENCRYPTION_KEY`, R2 credentials, or document contents.
- If backups remain broken > 24 hours, escalate alpha launch/operations decision immediately.

## 5. Escalation Note (Pre-R2)

Until Cloudflare R2 credentials and scheduled `.github/workflows/backup*.yml` are provisioned (see [public-alpha-checklist.md](../alpha/public-alpha-checklist.md)), run local backup/verify/restore drills only against non-production or staging data.
