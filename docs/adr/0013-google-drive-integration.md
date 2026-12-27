# ADR 0013: Google Drive Integration

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-28`, `D-30`, `D-31`, `D-38`, `D-39`, `D-56`, `T-04`, `T-05`, `T-09`, `T-10`, `T-11`, `T-13`, `T-23`, `T-29`, `T-30`, `T-31`, `T-32`, `T-33`, `T-43`, `T-44`, `T-45`, `T-46`, `T-48`, `T-53`, `R-09`, `R-10`, `R-11`

## Context

Phase 5 connects Lector to the user's own Google Drive as cloud ebook storage (`D-28`) without introducing a central Lector file bucket or requesting broad Drive scanning access. Key constraints:

- Drive connection must remain optional during onboarding and skippable (`T-29`).
- Access must be restricted to the narrow `https://www.googleapis.com/auth/drive.file` scope (`T-30`, `D-31`), managing a visible `My Drive/Lector/Books/` folder (`D-30`) and importing existing files strictly via Google Picker.
- Google refresh and access tokens must never be exposed to web/desktop clients or logs (`T-31`, `T-46`, `D-38`).
- Cloud downloads must be fully downloaded, verified, and atomically promoted before being marked offline-ready (`T-23`), reusing the Phase 4 OPFS lifecycle in [ADR 0012](./0012-offline-storage-and-sync-protocol.md).
- Disconnect must immediately fail closed locally, revoke remotely, and survive transient revoke failures (`T-33`, `D-39`).
- Deleting a Drive file must never remove user files that Lector did not create (`D-31`, `D-39`).
- Desktop OAuth PKCE (`T-32`, `R-09`) is out of scope for Phase 5 and deferred to Phase 9.

## Decision

### 1. Separate Optional `drive.file` OAuth with CSRF-Bound State

- Google Drive uses a separate, optional OAuth authorization flow distinct from Google Sign-In ([ADR 0006](./0006-google-id-token-verifier.md)). Users can skip Drive entirely during onboarding (`T-29`).
- Authorization requests force:
  - `scope=https://www.googleapis.com/auth/drive.file` only (`include_granted_scopes=false`, preventing accidental scope creep).
  - `access_type=offline` and `prompt=consent` to obtain a refresh token.
- The backend signs a short-lived HMAC-SHA256 OAuth `state` token bound to `actor.userId` and domain `"lector-drive-oauth-state-v1"` (TTL `600s`). Callback and completion verify `state` using `timingSafeEqual` against the authenticated session user.
- Mutating endpoints require an active session and double-submit CSRF verification ([ADR 0007](./0007-session-csrf-cookies.md)).
- Browser callback redirects only to a validated relative `returnPath` under `WEB_ORIGIN` with `?drive=connected|error` and zero tokens in the URL.
- `hasRequiredDriveScope` requires exact `drive.file` presence; missing or disconnected state fails closed (`isDriveActionAllowed === false`).

### 2. AES-256-GCM Envelope Encryption for Refresh Tokens

- Refresh tokens are stored in `drive_credentials` (collection unique index on `(userId, provider)` via migration `0005_drive_credentials_indexes`) exclusively as an `EncryptedTokenEnvelope`:
  - `alg`: `"aes-256-gcm"`
  - `keyVersion`: positive integer (`DRIVE_TOKEN_ENCRYPTION_KEY_VERSION`, default `1`)
  - `iv`: random 12-byte initialization vector per write
  - `authTag`: 16-byte GCM authentication tag
  - `ciphertext`: encrypted token bytes
  - **AAD (Additional Authenticated Data)**: `${userId}:google_drive:${keyVersion}` (UTF-8), cryptographically binding each envelope to its owning user, provider, and key version.
- Keys decode to exactly 32 bytes. Zero-downtime rotation is supported via `DRIVE_TOKEN_DECRYPTION_KEYS_JSON` (see [drive-token-keys.md](../runbooks/drive-token-keys.md), `R-11`).
- API responses, DTOs, and logs never expose `encryptedRefreshToken`, `ciphertext`, `authTag`, `iv`, `keyVersion`, or plaintext tokens.

### 3. Short-Lived HMAC Backend-Proxied Download Ticket (`<= 50 MiB`)

- All Google Drive refresh **and** access tokens stay 100% on the backend (`T-31`).
- Downloads use a two-step backend-proxied flow:
  1. `POST /api/v1/integrations/google-drive/books/:bookId/download-ticket` verifies book ownership, active Drive connection, and `google_drive` source, then signs a short-lived HMAC-SHA256 ticket (domain `"lector-drive-download-ticket-v1"`, TTL `120s`, bound to `userId`, `bookId`, `driveFileId`, and `jti`).
  2. `GET /api/v1/integrations/google-drive/downloads/:ticket` verifies the ticket against `actor.userId`, re-checks `isDriveActionAllowed` and ownership, exchanges the refresh token server-side, and streams bytes with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- The Google HTTP adapter enforces a strict host allowlist (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`), explicit timeouts, and **`redirect: "error"`** to prevent SSRF or redirect-based token leakage.
- Binary size is hard-capped at `50 MiB` (`52_428_800` bytes, matching [ADR 0011](./0011-format-capability-matrix-and-import-validation.md) `DEFAULT_IMPORT_LIMITS.maxBinaryFileBytes`): checked via `Content-Length` pre-flight, enforced by a byte-counting `TransformStream` during streaming, and re-verified client-side before OPFS temp -> validate -> atomic promote ([ADR 0012](./0012-offline-storage-and-sync-protocol.md)).

### 4. Optional Local-to-Drive Upload & Vercel Body-Limit Constraint

- `POST /api/v1/integrations/google-drive/books/:bookId/upload` uploads eligible local Alpha-format binaries (`epub`, `pdf`, `txt`, `html`, `<= 50 MiB`) into `My Drive/Lector/Books/` and records the source with `isLectorManaged: true`.
- The endpoint validates ownership, Drive connection, format allowlist, byte cap, and file signature/container safety (`T-43`).
- **Known platform limit:** Vercel serverless Functions enforce a `4.5 MB` request body limit on Hobby/Pro plans. While the route and contracts support up to `50 MiB`, production uploads exceeding `4.5 MB` through Vercel Functions will be rejected by the platform edge. Future work may issue a backend-initiated Google Drive resumable upload session URL to bypass the function body limit without exposing refresh tokens.

### 5. Disconnect and `revocation_pending` Retry

- `DELETE /api/v1/integrations/google-drive/connection` transitions the record to `status: "revocation_pending"` **before** invoking Google's revoke endpoint so concurrent Drive requests fail closed immediately (`T-33`).
- On HTTP `200` or `invalid_token` (already revoked remotely), the `drive_credentials` document is deleted immediately.
- On transient failure or timeout, the record stays `revocation_pending` with incremented `revocationAttempts` and a sanitized error code (no tokens logged).
- `POST /api/v1/integrations/google-drive/connection/retry-revoke` and bounded background sweeps over `idx_drive_credentials_status_updated` retry remote revocation until deletion succeeds.

### 6. `isLectorManaged` Delete Guard

- `DELETE /api/v1/integrations/google-drive/files/:fileId` requires **both**:
  1. Explicit destructive confirmation (`{ confirm: true }`).
  2. Verified `isLectorManaged === true` on a `google_drive` source belonging to the authenticated user's book (`D-31`, `D-39`).
- Picker-imported existing user files always have `isLectorManaged: false` and cannot be deleted through Lector.
- Deleting a managed Drive file removes only the matching source entry from book metadata; local copies, annotations, vocabulary, and reading progress remain intact.

### 7. `VITE_GOOGLE_PICKER_API_KEY` Narrow 1-Entry Allowlist

- `apps/web/src/env.ts` rejects `VITE_*` variables matching secret patterns (including `/API_KEY/i`).
- Google Picker requires a browser-side API key (`VITE_GOOGLE_PICKER_API_KEY`). Rather than weakening the secret guard, `env.ts` defines a strict 1-entry `ALLOWED_VITE_PUBLIC_KEYS` set containing only `"VITE_GOOGLE_PICKER_API_KEY"`.
- Every other `*_API_KEY` variable remains strictly forbidden.
- Production deployments **must** restrict this key in Google Cloud Console to the Google Picker API and explicit HTTP referrers. The Picker loader makes zero network calls when the key is unset or before explicit user interaction.

### 8. Deferred Desktop PKCE (`R-09`) and Live Proof Staging Gate (`R-10`)

- **Deferred (`R-09`, `T-32`):** Electron desktop OAuth PKCE through the system browser (client type, custom scheme / loopback redirect, verifier validation) is deferred to Phase 9.
- **Staging gate (`R-10`):** CI unit, route, and Playwright E2E tests mock Google endpoints deterministically with zero live calls. Before public Drive alpha, staging verification must prove live `drive.file` + Picker create, select, read, reconnect, upload, delete-guard, and revoke behavior against a real Google Cloud OAuth project.

## Alternatives Considered

- **Direct browser access with short-lived Google access tokens:** Rejected to avoid placing any Google OAuth tokens in browser memory, network responses, or storage (`T-31`), and to keep host/redirect/size enforcement centralized on the backend.
- **Broad `drive` scope with background Drive scanning:** Rejected by `D-31` and `T-30`; violates least privilege and triggers heavier Google OAuth verification.
- **Renaming `VITE_GOOGLE_PICKER_API_KEY` to bypass `/API_KEY/i`:** Rejected because the variable is semantically a Google API key; an explicit 1-entry allowlist makes the exception auditable while keeping all real secret keys blocked.
- **Deleting `drive_credentials` before remote revoke completes:** Rejected because losing the refresh token before Google acknowledges revocation leaves an orphaned grant with no retry handle (`T-33`).

## Consequences

- Zero Google tokens ever reach clients; XSS or browser storage inspection cannot exfiltrate Drive credentials.
- Backend proxy adds memory/bandwidth pass-through for downloads (`<= 50 MiB`) and inherits the Vercel `4.5 MB` request body cap on uploads until resumable upload sessions are added.
- Losing `DRIVE_TOKEN_ENCRYPTION_KEY` without backup invalidates stored refresh tokens; mitigated by [drive-token-keys.md](../runbooks/drive-token-keys.md) (`R-11`).
- User books in Google Drive, local OPFS copies, and MongoDB library metadata remain independent of credential encryption keys.

## Revisit Trigger

- Production users need local-to-Drive uploads larger than `4.5 MB` on Vercel Functions (adopt backend-issued resumable upload session URLs).
- Phase 9 introduces Electron desktop Drive auth (`R-09`, `T-32`).
- Live staging verification (`R-10`) surfaces `drive.file` reconnect or Picker edge cases.
- Download proxy bandwidth/latency requires switching to short-lived direct transfers or streaming infrastructure.
