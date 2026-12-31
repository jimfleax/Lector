# Runbook: Account Deletion Failure (`R-26`)

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0015](../adr/0015-phase7-export-discovery-deletion.md), [drive-revocation-retry.md](./drive-revocation-retry.md), `D-39`, `T-12`, `T-13`, `R-26`
- **Scope:** Resolving stuck, partial, or failed resumable account-deletion jobs in MongoDB `deletion_jobs`.

## 1. State Machine Reference

`deletion_jobs` runs 7 idempotent, monotonic steps (`pending → in_progress → completed | failed | skipped`):

1. `sessions`
2. `ai_private_cache`
3. `sync_state`
4. `drive_managed_files` (**skipped unless `confirmDeleteManagedDriveFiles: true`**)
5. `drive_revoke`
6. `user_data`
7. `identity_and_user`

Once started, `users.status = "deleting"` blocks normal writes, AI, and sync. Partial failures **must never** silently restore normal user access.

## 2. Triage Checklist

1. Inspect `deletion_jobs` metadata only (never log emails, tokens, or `deletionResumeToken` hash/raw values):
   - Check which step is `failed` or stuck `in_progress`.
   - Check `attempts`, `lastErrorCode`, and `updatedAt`.
2. Diagnose by failing step:
   - **`sessions` / `ai_private_cache` / `sync_state` / `user_data` / `identity_and_user`:** Usually transient MongoDB connectivity or timeout; safe to retry idempotently.
   - **`drive_revoke`:** Follow [drive-revocation-retry.md](./drive-revocation-retry.md).
   - **`drive_managed_files`:** Remote Drive API quota/permission error or token revoked. Note: user must explicitly confirm managed Drive file deletion (`D-39`).

## 3. Recovery Steps

1. **User-initiated resume:** If the user still holds their short-lived `deletionResumeToken`, direct them to retry via `POST /api/v1/users/me/deletion/resume` (status via `GET /api/v1/users/me/deletion`).
2. **Stuck `in_progress` step:** Verify no live invocation is actively running (exceeds function timeout threshold), then retry the step safely (steps are idempotent).
3. **Unrecoverable `drive_revoke` / `drive_managed_files`:**
   - Clear `encryptedRefreshToken` so zero usable token remains in Lector.
   - Record manual follow-up notice instructing the user to check Google Account Security → Third-party apps & services (and `My Drive/Lector/Books/` if Drive file deletion could not complete).
   - Advance to `identity_and_user` only after all Lector-owned database records are purged.
4. **Verify completion:**
   - Confirm `users`, `sessions`, `ai_cache` (`user_private`), `sync_state`, and user-owned records have `0` remaining documents for that internal owner ID.
   - Confirm backup-retention disclosure (`BACKUP_RETENTION_DISCLOSURE`) remains accurate — do **not** rewrite immutable historical encrypted backups for single-account deletion; they expire per retention policy.

## 4. Safety Rules

- Never re-enable `users.status = "active"` on a partially deleted account.
- Never delete files in Google Drive unless `confirmDeleteManagedDriveFiles: true` was explicitly recorded.
- Never log `deletionResumeToken` or user personal content.
