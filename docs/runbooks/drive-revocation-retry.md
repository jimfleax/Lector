# Runbook: Google Drive Revocation Failure / Retry

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0013](../adr/0013-google-drive-integration.md), [drive-token-keys.md](./drive-token-keys.md), `D-39`, `T-31`, `T-33`, `R-10`, `R-26`
- **Scope:** Resolving stuck `revocation_pending` records or failed remote Google OAuth token revocations during Drive disconnect or account deletion.

## 1. Normal Behavior

- Disconnecting Google Drive locally immediately stops Lector from using the stored token (`T-33`).
- Backend attempts remote revocation against Google's OAuth revoke endpoint and deletes `encryptedRefreshToken`.
- If Google is unreachable, returns `5xx`, or times out, the record stays in `revocation_pending` (or the `deletion_jobs` `drive_revoke` step records `failed` with `attempts` and `lastErrorCode`) for safe retry.

## 2. Triage Checklist

1. Query metadata only (never select or print `encryptedRefreshToken`, `ciphertext`, `iv`, or `authTag`):
   - Count `drive_credentials` with `status: "revocation_pending"` or `status: "error"`.
   - Count `deletion_jobs` where step `drive_revoke.state === "failed"`.
   - Check `lastErrorCode` and `attempts`.
2. Classify error:
   - **Transient (`429`, `5xx`, network timeout):** Safe to retry once Google recovers.
   - **`invalid_token` / already revoked (`400`):** Treat remote token as already invalidated; clear `encryptedRefreshToken` and transition status to `disconnected` (or mark `drive_revoke` completed).
   - **Decryption failure / GCM `authTag` mismatch (`KEY_LOST`):** Check `DRIVE_TOKEN_DECRYPTION_KEYS_JSON` and follow [drive-token-keys.md](./drive-token-keys.md) §5.

## 3. Retry & Resolution

1. **For account-deletion `drive_revoke` failures:**
   - Resume the job via `POST /api/v1/users/me/deletion/resume` (requires the user's `deletionResumeToken` or operator-authorized retry flow).
   - Confirm `drive_revoke` transitions to `completed` or `skipped` (when no token exists) and deletion finishes through `identity_and_user`.
2. **For standalone Drive disconnects (`revocation_pending`):**
   - Trigger retry of pending revocations once upstream connectivity is restored.
   - Verify remote call succeeds (or returns already-revoked), then confirm `encryptedRefreshToken` is cleared (`null`).
3. **If token cannot be decrypted or revoked remotely:**
   - Clear `encryptedRefreshToken` locally so Lector retains zero usable token material.
   - Instruct affected users to manually revoke Lector under Google Account Security → Third-party apps & services.

## 4. Safety Rules

- Never log plaintext access/refresh tokens, auth codes, or encrypted token envelopes.
- Never delete user Drive files unless the user explicitly confirmed `confirmDeleteManagedDriveFiles: true` (`D-39`).
