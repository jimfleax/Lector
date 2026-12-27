# Runbook: Google Drive Token Encryption Keys (`R-11`)

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0013](../adr/0013-google-drive-integration.md), `R-11`, `T-31`, `T-33`, `T-44`
- **Scope:** Generation, backup/escrow, zero-downtime dual-key rotation, and lost-key recovery for `DRIVE_TOKEN_ENCRYPTION_KEY`.

## 1. Environment Variables

| Variable | Required | Format | Purpose |
| --- | --- | --- | --- |
| `DRIVE_TOKEN_ENCRYPTION_KEY` | Yes (for Drive) | Base64 encoding of exactly **32 random bytes** | Active AES-256-GCM key used to encrypt new refresh tokens |
| `DRIVE_TOKEN_ENCRYPTION_KEY_VERSION` | No (default `1`) | Positive integer | Version stamp stored in `encryptedRefreshToken.keyVersion` and AAD |
| `DRIVE_TOKEN_DECRYPTION_KEYS_JSON` | No | JSON map `{"1":"<32-byte-base64>"}` | Previous keys retained solely to decrypt existing envelopes during rotation |

Each encrypted envelope in `drive_credentials` binds to AAD `${userId}:google_drive:${keyVersion}` with a random 12-byte IV and 16-byte GCM `authTag`.

## 2. Key Generation

Generate a cryptographically random 256-bit key locally without writing it to shell history or repository files:

```bash
openssl rand -base64 32
```

Verify the decoded byte length is **32 bytes** before configuring any environment.

## 3. Backup and Escrow

- Store a copy of every active and retained `keyVersion` key in an **independent secret manager / encrypted password vault** separate from MongoDB backups and separate from the Vercel project environment dashboard.
- Record: `keyVersion`, creation date, target environment (`staging` / `production`), rotation date, and retirement date.
- **Never** store encryption keys in MongoDB, R2 backup archives alongside database dumps, `.env` files committed to git, CI logs, or chat/ticket threads.
- Keep separate keys for local development, staging, and production.

## 4. Dual-Key Zero-Downtime Rotation

Use this procedure for scheduled rotation or suspected exposure (if exposure is confirmed, skip straight to Section 5 after revoking).

1. **Generate the next key** (`N+1`, e.g., `2`) using `openssl rand -base64 32`.
2. **Escrow key `N+1`** in the independent vault before deploying.
3. **Preserve old key `N` for decryption** by setting:
   - `DRIVE_TOKEN_DECRYPTION_KEYS_JSON='{"1":"<old-key-N-base64>"}'`
   - `DRIVE_TOKEN_ENCRYPTION_KEY='<new-key-N+1-base64>'`
   - `DRIVE_TOKEN_ENCRYPTION_KEY_VERSION='2'`
4. **Deploy API** and verify health:
   - Existing connected users (`keyVersion: 1`) continue to decrypt seamlessly via `DRIVE_TOKEN_DECRYPTION_KEYS_JSON`.
   - New connections and reconnects encrypt with `keyVersion: 2`.
5. **Re-encrypt or retire key `N`:**
   - Migrate remaining `keyVersion: 1` records by decrypting with key `1` (AAD `${userId}:google_drive:1`), re-encrypting with key `2` (AAD `${userId}:google_drive:2`), and updating atomically.
   - Confirm zero documents remain with `encryptedRefreshToken.keyVersion < N+1` (count query only; never select or print token fields).
6. **Remove key `N`** from `DRIVE_TOKEN_DECRYPTION_KEYS_JSON` once the count is `0`, redeploy, and mark key `N` retired in the vault.

## 5. Lost-Key Recovery Incident Response

If `DRIVE_TOKEN_ENCRYPTION_KEY` is permanently lost or corrupted (decrypt failures / GCM `authTag` mismatch):

> **User data safety:** Losing the token encryption key does **not** delete or corrupt user books stored in Google Drive, local OPFS copies, or MongoDB `books`, annotations, vocabulary, or reading progress. Only Lector's stored Google Drive refresh tokens become unreadable.

1. **Freeze Drive traffic / rotate in a fresh key:**
   - Generate a new 32-byte key, escrow it in the independent vault, and set `DRIVE_TOKEN_ENCRYPTION_KEY` with an incremented `DRIVE_TOKEN_ENCRYPTION_KEY_VERSION`.
2. **Invalidate unreadable credentials:**
   - For records whose `encryptedRefreshToken.keyVersion` references the lost key, transition `status` to `"error"` (with `lastErrorCode: "KEY_LOST"`) or `"disconnected"` and clear `encryptedRefreshToken: null`.
   - Do **not** delete `books`, `annotations`, `vocabulary_entries`, `reading_progress`, or local OPFS files.
3. **Re-prompt Drive reconnect:**
   - Affected users see a disconnected/error Drive status and are prompted to reconnect Google Drive via the standard `drive.file` OAuth flow.
   - Reconnecting issues a fresh refresh token encrypted under the new active key version and restores access to Lector-managed Drive files (`D-30`, `D-31`).
4. **Orphaned remote grants:**
   - Because lost keys prevent backend-initiated revocation, instruct affected users that they can also manually remove Lector's access in their Google Account Security settings (Third-party apps & services).
   - For any record that was in `revocation_pending`, clear `encryptedRefreshToken` and notify affected users to confirm revocation on Google Account settings.
5. **Post-incident review:**
   - Document root cause, affected `keyVersion`, timestamp, count of affected credentials (metadata only), and verify vault backup completeness.

## 6. Secret Hygiene Rules

- Never log, echo, serialize, or return `DRIVE_TOKEN_ENCRYPTION_KEY`, `DRIVE_TOKEN_DECRYPTION_KEYS_JSON`, plaintext refresh/access tokens, `ciphertext`, `authTag`, or `iv`.
- Never reuse `SESSION_SECRET` as `DRIVE_TOKEN_ENCRYPTION_KEY`.
- If a key is ever suspected of leaking into git history, logs, or screenshots, treat it as compromised: revoke credentials or rotate immediately and force reconnect.

## 7. Drill Checklist (`R-11`)

Run at least once before public Drive alpha and after any secret-manager change:

- [ ] Confirm encrypted vault backup of staging/production keys exists and can be retrieved by authorized operator.
- [ ] Run dual-key rotation drill in staging (`keyVersion: 1 -> 2`), verifying existing credential decrypts and new credential writes as `keyVersion: 2`.
- [ ] Simulate lost key in staging/test DB, verify affected `drive_credentials` move to `error`/`disconnected`, user books remain intact in Drive and MongoDB, and reconnect restores access cleanly.
- [ ] Confirm zero secret or token values appear in API logs during drill.
