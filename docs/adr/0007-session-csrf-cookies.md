# ADR 0007: Server-Side Sessions, Cookies, and CSRF Protection

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-38`, `D-41`, `T-04`, `T-28`, `T-41`, `T-44`, `T-45`, `T-46`, `R-23`

## Context

After verifying a Google ID token (`ADR 0006`), Lector must issue and manage its own revocable server-side sessions for the web app (`T-28`, `T-41`). Because Vercel Services serves the web app and API on the same origin (`ADR 0004`), cookie-based authentication is preferred over storing tokens in `localStorage`/`sessionStorage`, which requires explicit CSRF protection and strict token hashing at rest (`T-44`).

## Decision

Implement opaque server-side sessions in MongoDB (`sessions` collection), host-only cookies, and two-layer stateless CSRF protection:

- **Token generation & storage (`T-44`)**:
  - Generate CSPRNG tokens via `crypto.randomBytes(32).toString("base64url")` (256-bit entropy).
  - Persist ONLY the **HMAC-SHA256** hex digest keyed with `SESSION_SECRET` (`tokenHash`). Raw tokens are never persisted or logged.
  - Compare hashes/CSRF values with `crypto.timingSafeEqual`.
- **Cookie attributes (`T-41`)**:
  - HTTPS (`NODE_ENV === "production"` or `WEB_ORIGIN.startsWith("https://")`): `__Host-lector_session=<token>; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` (host-only, no `Domain` attribute).
  - Local HTTP dev/test: `lector_session=<token>; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000` (omit `Secure` and `__Host-` prefix so local Chromium accepts the cookie).
  - Clearing a cookie sets `Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT` with matching attributes.
- **Session lifecycle**:
  - TTL: 30 days (`SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000`).
  - Throttled `lastUsedAt` update (`> 5 min` stale) to avoid write amplification on reads.
  - **Rotation**: On `POST /api/v1/auth/google`, `POST /api/v1/auth/session/refresh`, and eligibility/privilege transitions, insert a new session (`sessionVersion + 1`) and revoke the prior session (`revokedAt = now`).
  - **Revocation**: `POST /api/v1/auth/logout` sets `revokedAt = now` and clears cookies. Auth middleware rejects revoked, expired, or non-`active` user sessions (`status !== "active"`). `SessionRepository.revokeAllForUser(userId)` supports account deletion (`status: "deleting"`) and security events.
- **Logged-out session probe**:
  - `GET /api/v1/auth/session` returns **`200 { data: { authenticated: false, session: null, user: null }, meta }`** when unauthenticated to avoid Chromium console `401` noise on anonymous page loads.
- **Two-layer CSRF protection (zero extra DB state)**:
  1. **Origin check**: On all credential-submission and state-changing routes (`POST /auth/google`, `POST /auth/session/refresh`, `POST /auth/logout`, `PATCH /users/me`), require `Origin` (or `Referer` origin fallback) exact match against `WEB_ORIGIN`; missing or mismatched returns `403 CSRF_REJECTED`.
  2. **Double-submit cookie + header**: On authenticated mutations (`POST /auth/session/refresh`, `POST /auth/logout`, `PATCH /users/me`), readable cookie `lector_csrf` (32-byte base64url, `Path=/; SameSite=Lax; Secure` on HTTPS) must match `X-CSRF-Token` via `crypto.timingSafeEqual`. Pre-auth `POST /auth/google` requires `Origin` + `Content-Type: application/json` + `X-CSRF-Protection: 1` (plus optional GIS `nonce` verification) and issues a fresh `lector_csrf` cookie.
- **Metadata-only logging (`D-41`, `T-46`)**: Log only allowlisted fields (`requestId`, `event`, `method`, `path`, `status`, `errorCode`, `durationMs`, optional pseudonymous `userRef`). Never log cookies, raw tokens, `tokenHash`, `Authorization`, ID tokens, emails, or `SESSION_SECRET`.

## Alternatives

- **Stateless JWT access cookies**: Rejected because immediate server-side revocation and single-use rotation require server state anyway.
- **Plain SHA-256 token hashing**: Rejected in favor of HMAC-SHA256 keyed with `SESSION_SECRET`, binding hashes to server secret material.
- **`401 UNAUTHENTICATED` on `GET /api/v1/auth/session` when logged out**: Rejected because anonymous landing loads trigger avoidable browser `401` console errors, conflicting with the zero-console-error smoke invariant.

## Consequences

- Stolen or leaked DB snapshots cannot be replayed directly without `SESSION_SECRET` and raw cookie values.
- Logout and rotation immediately invalidate compromised session cookies.
- Rotating `SESSION_SECRET` invalidates all active sessions (intentional emergency kill-switch).
- Cross-subdomain cookies are intentionally unused under ADR 0004's same-origin layout; `COOKIE_DOMAIN` remains optional.

## Revisit trigger

Revisit when Electron desktop PKCE/bearer auth is implemented, if cross-origin/subdomain deployments are introduced, or if audit retention policy requires TTL deletion of revoked sessions.
