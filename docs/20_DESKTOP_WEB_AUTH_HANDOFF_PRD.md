# PRD: Desktop Website OAuth Handoff via Loopback PKCE

- **Status:** Approved for implementation
- **Date:** 2026-12-30
- **Owner:** Lector Desktop
- **Related ADRs / Docs:** [ADR 0007](./adr/0007-session-csrf-cookies.md), [ADR 0017](./adr/0017-phase9-electron-desktop.md), [05_API_SPECIFICATION.md](./05_API_SPECIFICATION.md), [09_SECURITY_PRIVACY.md](./09_SECURITY_PRIVACY.md)

---

## 1. Executive Summary

- **Problem Statement:** Packaged Lector Desktop builds cannot authenticate users because the embedded web GIS script is blocked by CSP (`script-src 'self'`) and Google blocks embedded `file://` sign-in, while the direct Google Desktop PKCE path requires registering and provisioning a separate `GOOGLE_DESKTOP_CLIENT_ID` OAuth client that is currently unset.
- **Proposed Solution:** Reuse the existing website Google Sign-In flow via a short-lived, single-use **Website → Desktop Loopback PKCE Handoff**. Electron opens `<webOrigin>/desktop-auth` in the system browser; after confirming sign-in on the website, the API mints a 120-second single-use opaque code bound to `code_challenge`, `state`, and strict loopback `redirect_uri`, which Electron exchanges in the main process for a real Lector session stored in `safeStorage`.
- **Success Criteria:**
  1. **Zero** Google Desktop OAuth client registration required to sign in on Linux, Windows, and macOS desktop builds.
  2. **100%** of desktop sign-in handoff codes are stored hashed (`SHA-256`), expire within **120 seconds**, are **single-use** (atomic consume), and reject mismatched `state`, `redirect_uri`, or PKCE `code_verifier` with `400`/`401`.
  3. **0** session tokens or CSRF tokens exposed to renderer JavaScript (`window.lectorDesktop` exposes boolean `signedIn` status only).
  4. **100%** automated test coverage of new contract schemas, handoff repository TTL/atomic consume, API endpoints (`handoff` + `exchange`), web `/desktop-auth` route guards, Electron loopback + `runtime-config.json`, and `vite` base-relative assets.
  5. Desktop release workflow (`desktop-release.yml`) bakes `LECTOR_WEB_ORIGIN` and `LECTOR_API_ORIGIN` from GitHub repository variables into `dist/main/runtime-config.json` and passes `VITE_API_BASE_URL` to renderer builds.

---

## 2. User Experience & Functionality

- **User Personas:**
  - **Existing Web User:** Already signed into Lector in Chrome/Firefox/Safari; installs Lector Desktop and wants one-click login reusing their browser session.
  - **New Desktop User:** Launches Lector Desktop for the first time with no browser session; clicks "Sign in with Google", signs in on the website in their system browser, approves linking Lector Desktop, and returns automatically signed in.
  - **Linux Desktop User (no keyring / `basic_text`):** Signs in successfully in `session_only` memory mode without writing plaintext tokens to disk.

- **User Stories:**
  - **US-1:** As a desktop user, I want clicking "Sign in with Google" to open my system browser to the Lector website so I can reuse my existing web authentication.
    - *Acceptance Criteria:*
      - Login page shows exactly **one** `"Sign in with Google"` button in Electron (no web GIS script load, no `"Alpha"` / `"unsigned_alpha"` labels).
      - Clicking invokes `window.lectorDesktop.startOAuth()`, starts loopback server on `http://127.0.0.1:<ephemeral>/callback`, and opens `<webOrigin>/desktop-auth?...` in the system browser.
      - Renderer displays a clear `"Signing in…"` busy state while waiting and auto-transitions to the authenticated workspace upon completion (`auth:sessionChanged` event).
  - **US-2:** As a signed-out web user arriving at `/desktop-auth`, I want to sign in with the existing Google Sign-In button and then explicitly approve linking my desktop app.
    - *Acceptance Criteria:*
      - Invalid query parameters (missing/non-loopback `redirect_uri`, invalid `state`, invalid `code_challenge`, or `code_challenge_method !== "S256"`) fail closed with a clear error message and **no** redirect or API call.
      - Signed-out users see the standard website `<AuthPanel />` while preserving query parameters.
      - Signed-in users see an explicit confirmation card (*"Connect Lector Desktop?"*) with **Continue to Lector Desktop** and **Cancel** buttons (preventing silent drive-by login CSRF).
      - Clicking **Continue** calls `POST /api/v1/auth/desktop/handoff` with session cookie + CSRF token and redirects the browser to `http://127.0.0.1:<port>/callback?code=...&state=...`.
  - **US-3:** As a desktop user completing approval, I want the browser tab to show a clean confirmation page and my desktop app to immediately reflect my authenticated session.
    - *Acceptance Criteria:*
      - Loopback server verifies `state` in constant time, captures `code`, serves a static confirmation HTML page (*"You're signed in — return to Lector Desktop"*), and closes immediately.
      - Electron main exchanges `{ code, codeVerifier, redirectUri, state }` via `POST <apiOrigin>/api/v1/auth/desktop/exchange`, stores session token + CSRF token in `safeStorage` (or memory-only on Linux `basic_text`), hydrates Electron cookies scoped strictly to `<apiOrigin>`, and emits `auth:sessionChanged` (`{ signedIn: true }`).
      - Renderer refreshes session (`GET /api/v1/auth/me`) and enters the workspace with full Library, Drive, Sync, and Settings access.
  - **US-4:** As a maintainer shipping desktop releases, I want public origins (`LECTOR_WEB_ORIGIN`, `LECTOR_API_ORIGIN`) baked into packaged builds via GitHub repository variables with no hardcoded domains in source.
    - *Acceptance Criteria:*
      - `runtime-config.json` is generated during desktop build from env vars (overridable at runtime by `process.env.LECTOR_WEB_ORIGIN` / `process.env.LECTOR_API_ORIGIN` for local dev).
      - When neither `webOrigin` nor `googleDesktopClientId` is configured, `startOAuth` returns `{ status: "unconfigured", errorCode: "OAUTH_NOT_CONFIGURED" }` cleanly.

- **Non-Goals:**
  - Removing the existing `POST /api/v1/auth/google/desktop-exchange` route or Google Desktop OAuth PKCE support (kept as optional fallback when `GOOGLE_DESKTOP_CLIENT_ID` is explicitly set).
  - Sharing browser cookies directly with `file://` origins.
  - Code signing, macOS notarization, or auto-updater (remain deferred per ADR 0017).
  - Hardcoding a production domain in repository source files.
  - Storing session tokens or CSRF tokens in `localStorage` or exposing them to renderer JavaScript.

---

## 3. AI System Requirements

Not applicable (deterministic OAuth/PKCE handoff flow).

---

## 4. Technical Specifications

### Architecture Overview

```mermaid
sequenceDiagram
  participant R as Electron Renderer (file://)
  participant M as Electron Main Process
  participant B as System Browser
  participant W as Lector Web (/desktop-auth)
  participant A as Lector API (/api/v1)
  participant DB as MongoDB (TTL 120s)

  R->>M: IPC auth:startOAuth()
  M->>M: Generate PKCE (verifier, S256 challenge) + state
  M->>M: Start loopback HTTP server (127.0.0.1:<port>)
  M->>B: shell.openExternal(<webOrigin>/desktop-auth?redirect_uri=...&state=...&code_challenge=...&code_challenge_method=S256)
  B->>W: Load /desktop-auth (sign in via web GIS if needed)
  B->>W: User clicks "Continue to Lector Desktop"
  W->>A: POST /api/v1/auth/desktop/handoff (Cookie + x-csrf-token)
  A->>DB: Store sha256(code), userId, redirectUri, state, codeChallenge, expiresAt=+120s
  A-->>W: 201 { code, expiresAt, redirectUrl }
  W->>B: Redirect to http://127.0.0.1:<port>/callback?code=...&state=...
  B->>M: GET /callback?code=...&state=...
  M->>M: Constant-time state check, serve confirmation HTML, close server
  M->>A: POST /api/v1/auth/desktop/exchange { code, codeVerifier, redirectUri, state, deviceName? }
  A->>DB: Atomic findOneAndDelete({ codeHash })
  A->>A: Verify TTL, redirectUri, state, timingSafeEqual(S256(codeVerifier), codeChallenge)
  A-->>M: 200 { user, session, csrfToken } + Set-Cookie (session + csrf)
  M->>M: Save session+csrf in safeStorage & hydrate Electron cookie jar (scoped to apiOrigin)
  M->>R: Event auth:sessionChanged { signedIn: true }
  R->>A: GET /api/v1/auth/me (via Electron cookie jar)
```

### Integration Points

1. **Contracts (`packages/contracts/src/desktop.ts`):**
   - `DesktopHandoffRequestSchema`: `{ redirectUri (strict loopback), state (16..512), codeChallenge (base64url 43..128), codeChallengeMethod: z.literal("S256"), deviceName? }`.
   - `DesktopHandoffResponseSchema` / envelope: `{ code, expiresAt, redirectUrl }`.
   - `DesktopHandoffExchangeRequestSchema`: `{ code, codeVerifier (43..128), redirectUri (strict loopback), state (16..512), deviceName? }`.
   - `DesktopHandoffExchangeResponseSchema` / envelope: `{ user, session, csrfToken, sessionToken? }` (strict; note `sessionToken` optional or returned alongside `Set-Cookie` for main-process `safeStorage` persistence).
   - `DESKTOP_IPC_EVENTS`: add `"auth:sessionChanged"`.
   - `DesktopRuntimeConfigSchema`: `{ webOrigin?: string, apiOrigin?: string }` (validated `https:` or loopback `http:`).

2. **Persistence (`packages/persistence`):**
   - New model `desktop-auth-handoff.model.ts` (`desktop_auth_handoffs` collection): `codeHash` (unique index), `userId`, `redirectUri`, `state`, `codeChallenge`, `deviceName?`, `expiresAt` (`expireAfterSeconds: 0` TTL index), `createdAt`.
   - New repository `desktop-auth-handoff.repository.ts`: `create(record)` and atomic `consumeByCodeHash(codeHash)` (`findOneAndDelete`).

3. **API (`apps/api/src/desktop-auth-routes.ts`, `runtime.ts`):**
   - `POST /api/v1/auth/desktop/handoff`: requires authenticated cookie session + double-submit CSRF. Generates 32-byte CSPRNG `code`, persists `sha256(code)` with 120s TTL, returns `201 { data: { code, expiresAt, redirectUrl } }`.
   - `POST /api/v1/auth/desktop/exchange`: pre-auth (no browser Origin/CSRF required — bound by single-use code + S256 PKCE + state + loopback URI). Atomically consumes `codeHash`, verifies TTL, exact `redirectUri`, constant-time `state`, and constant-time `base64url(sha256(codeVerifier)) === codeChallenge`. Creates real Lector session, sets session + CSRF cookies, returns `200`.
   - Clear `auth/google/desktop-exchange` untouched for optional backward compatibility.
   - Safe error responses (never echo `code`, `codeVerifier`, or tokens in logs/errors).

4. **Web (`apps/web`):**
   - `apps/web/src/router.ts`: add `{ kind: "desktop-auth" }` route for `/desktop-auth` (only in `history` mode; preserved cleanly on `vercel.json` SPA rewrite!).
   - `apps/web/src/auth/DesktopAuthHandoffPage.tsx`: strict query validation, embedded `<AuthPanel />` when signed out, explicit confirmation + **Continue to Lector Desktop** / **Cancel** when signed in, calls `POST /api/v1/auth/desktop/handoff` with CSRF header, redirects to validated loopback URL.
   - `apps/web/src/App.tsx`: render `DesktopAuthHandoffPage` for `/desktop-auth`; subscribe to `desktop.bridge.onSessionChanged` and refresh session automatically on `{ signedIn: true }`.
   - `apps/web/src/desktop-bridge.ts`: add optional `onSessionChanged?(cb: (status: DesktopSessionStatus) => void): () => void`.

5. **Desktop (`apps/desktop`):**
   - `src/main/runtime-config.ts`: loads optional `dist/main/runtime-config.json` (generated at build time by script when `LECTOR_WEB_ORIGIN`/`LECTOR_API_ORIGIN` env vars are set) and lets `process.env.LECTOR_WEB_ORIGIN` / `process.env.LECTOR_API_ORIGIN` override for local dev. Strictly validates URLs (`https:` or loopback `http:`).
   - `src/main/ipc-handlers.ts`:
     - Add `buildWebsiteHandoffUrl({ webOrigin, redirectUri, codeChallenge, state })`.
     - Add `exchangeDesktopHandoffWithApi({ apiOrigin, code, codeVerifier, redirectUri, state, deviceName, credentialStore })`.
     - In `startOAuth`: prefer Website Handoff whenever `webOrigin` + `apiOrigin` are valid (fallback to Google Desktop PKCE only when `googleDesktopClientId` is set and `webOrigin` is unset).
     - On success: persist `sessionToken` + `csrfToken` in `credentialStore`, hydrate cookies into `session.defaultSession.cookies` scoped to `apiOrigin`, emit `auth:sessionChanged` `{ signedIn: true }` to renderer.
     - On `signOut`: clear `credentialStore`, clear cookies for `apiOrigin`, emit `auth:sessionChanged` `{ signedIn: false }`.
   - `src/main/window.ts` & `src/main/index.ts`: on authorized main-window requests targeting `apiOrigin`, inject `Origin: <webOrigin>` (only when `Origin` is absent or `"null"` from `file://`) so existing API CSRF/Origin checks pass seamlessly without relaxing server-side CORS.
   - `src/preload/index.ts`: expose `onSessionChanged(cb): () => void` (validates payload to `{ signedIn: boolean }`, never leaks `ipcRenderer` or event object).
   - `scripts/write-runtime-config.mjs`: writes `dist/main/runtime-config.json` during `build:main` when `LECTOR_WEB_ORIGIN` / `LECTOR_API_ORIGIN` env vars exist.

6. **CI (`desktop-release.yml`):**
   - Read GitHub repository variables `vars.LECTOR_WEB_ORIGIN`, `vars.LECTOR_API_ORIGIN`, `vars.VITE_API_BASE_URL` (fallback `${LECTOR_API_ORIGIN}/api/v1`), `vars.VITE_GOOGLE_CLIENT_ID`, `vars.VITE_GOOGLE_PICKER_API_KEY`.
   - Pass them into build steps on all matrix targets (`linux`, `windows`, `macos`).

### Security & Privacy

- **PKCE S256 mandatory:** `code_verifier` 43..128 chars; `plain` method rejected.
- **Strict loopback only:** `http://127.0.0.1:<port>/...` or `http://[::1]:<port>/...` with explicit port `1..65535`, no credentials, no hash.
- **Single-use & short TTL:** Only `SHA-256(code)` stored in MongoDB with `expiresAt = now + 120s` TTL index; consumed atomically via `findOneAndDelete`.
- **Constant-time comparison:** `crypto.timingSafeEqual` for both `state` and PKCE challenge digest verification.
- **CSRF + explicit user confirmation:** `/handoff` requires authenticated session + double-submit CSRF + explicit button click on `/desktop-auth`.
- **Zero token leak to renderer:** Renderer receives `{ signedIn: boolean }` only; session token stays in `safeStorage` (`session_only` memory fallback on Linux `basic_text`) and Electron's `HttpOnly` cookie jar scoped strictly to `apiOrigin`.
- **Sign-out hygiene:** `signOut` deletes tokens from `credentialStore`, removes Electron cookies for `apiOrigin`, and emits `{ signedIn: false }`.

---

## 5. Deliverables & Phased Implementation Plan

| Phase | Branch | Owner | Scope (Disjoint Paths) |
| --- | --- | --- | --- |
| **0 (Prep)** | `fix/desktop-ui-polish` | Coordinator → Reconciler | Commit & merge pending 12 desktop UI/video/icon/scrollbar/reader fixes into `main` |
| **1 (Foundation)** | `feat/handoff-contracts-persistence` | `contracts-db-eng` | `packages/contracts/src/desktop.ts` (+test, index), `packages/persistence/src/models/desktop-auth-handoff.model.ts`, `packages/persistence/src/repositories/desktop-auth-handoff.repository.ts` (+exports, tests) |
| **2A (API)** | `feat/handoff-api` | `api-eng` | `apps/api/src/desktop-auth-routes.ts` (+test), `apps/api/src/runtime.ts` (wire repo) |
| **2B (Web)** | `feat/handoff-web` | `web-eng` | `apps/web/src/router.ts` (+test), `apps/web/src/auth/DesktopAuthHandoffPage.tsx` (+test), `apps/web/src/desktop-bridge.ts` (+test), `apps/web/src/workspace/useDesktopBridge.ts`, `apps/web/src/App.tsx` (+test) |
| **2C (Desktop)** | `feat/handoff-desktop` | `desktop-eng` | `apps/desktop/scripts/write-runtime-config.mjs`, `apps/desktop/package.json` (`build:main`), `apps/desktop/src/main/runtime-config.ts` (+test), `apps/desktop/src/main/ipc-handlers.ts` (+test), `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/window.ts`, `apps/desktop/src/preload/index.ts`, `apps/desktop/scripts/smoke.mjs` |
| **2D (CI)** | `feat/handoff-release-ci` | `ci-eng` | `.github/workflows/desktop-release.yml` (wire `vars.LECTOR_WEB_ORIGIN`, `vars.LECTOR_API_ORIGIN`, `vars.VITE_*`) |
| **3 (Reconcile & Verify)** | Sequential PRs → `main` | `reconciler` + `verifier` | Open PRs, resolve any conflicts, merge into `main`, run full builds + tests + `xvfb-run` smoke, write changelog |

---

## 6. Completion Guidelines

A change set is complete **only when all criteria hold**:

1. Every phase branch passes TDD (red → green) unit tests in its own package and typechecks cleanly.
2. All PRs are pushed, opened via `gh pr create`, conflict-checked, and merged sequentially into `main` (zero unmerged branches).
3. Integrated `main` passes:
   - `pnpm --filter @lector/contracts build && test`
   - `pnpm --filter @lector/persistence build && typecheck && test`
   - `pnpm --filter @lector/api build && typecheck && test` (targeted desktop auth + auth routes)
   - `pnpm --filter @lector/web test`
   - `pnpm --filter @lector/desktop build && typecheck && test`
   - `xvfb-run -a pnpm --filter @lector/desktop smoke`
   - `biome check` on all changed files (0 errors)
4. `.github/workflows/desktop-release.yml` parses cleanly as valid YAML and wires `vars.LECTOR_WEB_ORIGIN`, `vars.LECTOR_API_ORIGIN`, and `vars.VITE_*`.
5. No secret values or hardcoded production domains committed anywhere in the repo.
6. Completion changelog written under `scratch/changelogs/`.

---

## 7. Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Silent login-CSRF if `/desktop-auth` auto-redirects without consent | Require explicit **"Continue to Lector Desktop"** click before calling `/handoff` |
| Replay / brute-force of handoff code | 32-byte CSPRNG code, stored only as `SHA-256`, 120s TTL, atomic `findOneAndDelete` |
| Authorization code interception on localhost | Mandatory PKCE `S256` (`codeVerifier` 43..128) + constant-time `state` & digest checks |
| Cross-origin `file://` cookie/CORS mismatch | Electron main scopes cookie jar + `Origin: <webOrigin>` header injection strictly to `<apiOrigin>` on authorized main-window requests |
| GitHub vars unset in CI | `write-runtime-config.mjs` emits `{}` cleanly; `startOAuth` returns `unconfigured` without crashing |
| Mac runner capacity flakes in release CI | Already consolidated into single `macos` job (`--mac zip --arm64 --x64`) |
