# Runbook: Lost Backup Encryption Key Response

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [Infra §5.4](../10_INFRASTRUCTURE_OPERATIONS.md), `D-57`, `T-44`, `T-54`, `R-18`
- **Scope:** Incident response when `BACKUP_ENCRYPTION_KEY` is lost, corrupted, or suspected compromised.

## 1. Impact Assessment

> **Critical risk:** Encrypted backups created with a permanently lost key are **cryptographically unrecoverable**. However, losing the backup key does **not** affect the live MongoDB Atlas database, users' Google Drive books, or local device OPFS copies.

## 2. Immediate Actions

1. **Check all escrow locations first:**
   - Independent password manager / encrypted vault.
   - Offline recovery copy maintained outside the backup bucket, MongoDB, and Vercel dashboard.
2. **If key is permanently lost (or suspected leaked):**
   - **Generate a fresh 32-byte key** without logging it to shell history:
     ```bash
     openssl rand -base64 32
     ```
   - **Escrow the new key** in the independent vault and offline recovery copy before deploying.
   - Record key version, creation date, environment, and incident reference.
3. **Update backup environment:**
   - Replace `BACKUP_ENCRYPTION_KEY` with the new key (increment key version metadata in manifest).
   - Keep live MongoDB untouched — do **not** drop or reset collections.
4. **Create and verify a new full baseline backup immediately:**
   - Run full export + AES-256-GCM encryption + SHA-256 manifest + verify CLI.
   - Restore the **new** backup into an isolated database to prove recoverability with the new key (`R-18`).
5. **Handle old backups:**
   - If the old key was **lost** (not leaked): mark old unreadable archives as unrecoverable in backup inventory; delete only after the new baseline backup passes isolated restore verification.
   - If the old key was **compromised**: revoke compromised storage/DB credentials as well, rotate R2 access keys, purge affected backup objects only after verifying a clean baseline restore under the new key, and evaluate breach notification obligations.

## 3. Prevention Controls

- Never store `BACKUP_ENCRYPTION_KEY` in MongoDB, inside the backup bucket, in git, or in CI logs.
- Never reuse `DRIVE_TOKEN_ENCRYPTION_KEY` or `SESSION_SECRET` as `BACKUP_ENCRYPTION_KEY`.
- Maintain separate keys for staging and production.
- During every restore drill, retrieve the key from escrow rather than from an already-running CI secret.

## 4. Post-Incident Review

Document root cause, time spent without a recoverable backup, new baseline verification timestamp, and escrow process fixes.
