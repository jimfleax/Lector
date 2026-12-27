# ADR 0006: Google ID Token Verifier (`google-auth-library`)

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-36`, `D-38`, `D-62`, `T-06`, `T-28`, `T-48`, `R-23`

## Context

Lector uses Google Identity Services (GIS) for sign-in in Phase 1 (`D-36`, `D-62`, `T-28`). The backend must cryptographically verify Google ID tokens on `POST /api/v1/auth/google` before creating or resolving a Lector user and issuing a Lector session. `docs/09_SECURITY_PRIVACY.md` §3.1 explicitly calls for a maintained Google auth library rather than hand-rolled JWT parsing.

## Decision

Adopt **`google-auth-library`** (`^11.4.1` in `apps/api`) behind a `GoogleIdTokenVerifier` port defined in `@lector/application` (adapter in `apps/api/src/security/google-verifier.ts`):

- **Port contract**: `verify(idToken: string, opts?: { expectedNonce?: string }): Promise<VerifiedGoogleIdentity>` returning `{ subject, email?, emailVerified, displayName?, avatarUrl? }`.
- **Mandatory verification checks**:
  - Signature verified against Google's official JWKS/certs via `OAuth2Client.verifyIdToken`.
  - `iss` in exact allowlist `["https://accounts.google.com", "accounts.google.com"]`.
  - `aud === GOOGLE_CLIENT_ID`.
  - `exp` and `nbf` enforced (standard small clock tolerance).
  - Non-empty `sub` claim (immutable Google identity key — never email).
  - `email_verified === true` required before trusting `email`.
  - Optional `nonce` claim matched when `expectedNonce` is supplied.
- **Post-login boundary**: Google ID tokens are exchanged once at `POST /api/v1/auth/google` and never accepted as bearer credentials on any other API route.
- **Testing**: Application and API route tests inject fake/stub `GoogleIdTokenVerifier` implementations so tests remain deterministic and offline with zero network calls.

## Alternatives

- **`jose` (`createRemoteJWKSet` + `jwtVerify`)**: Rejected. Smaller bundle and zero dependencies with WebCrypto support, but requires manually maintaining Google-specific issuer/certificate/claim checks and diverges from `docs/09_SECURITY_PRIVACY.md` §3.1's literal recommendation of a maintained Google auth library.
- **Manual JWT decoding / unverified claims**: Rejected immediately as insecure (`D-38`, `R-23`).

## Consequences

- Matches `docs/09_SECURITY_PRIVACY.md` §3.1 and delegates Google key rotation and cert caching to Google's official Node library.
- Wrapping behind `@lector/application`'s port keeps `domain`/`application` free of Node/vendor imports (`dependency-cruiser` clean) and enables zero-network unit and route testing.
- Slightly larger API server dependency tree compared to `jose`, acceptable for Node serverless API execution.

## Revisit trigger

Revisit if Vercel serverless cold-start size or latency becomes a bottleneck, or if Electron/edge runtimes require a WebCrypto-only verifier implementation behind the same port.
