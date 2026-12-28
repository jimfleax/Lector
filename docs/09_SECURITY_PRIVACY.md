# Lector — Security and Privacy Specification

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Security objectives

Protect user accounts, reading records, annotations, vocabulary, Drive credentials, local files and AI-submitted text. Treat imported publications as untrusted input. Prevent cross-user access, malicious file behavior, token leakage, accidental AI disclosure and silent data loss.

This document defines practical controls for the initial public alpha. It does not claim formal certification or a completed penetration test.

## 2. Threat model

### Assets

- Lector account and session credentials.
- Google Drive refresh/access tokens.
- Book metadata, reading history and preferences.
- Highlights, notes and vocabulary.
- Local book binaries and cached content.
- AI-selected text/context and generated responses.
- Backup archives and backup encryption keys.
- Deployment secrets and database credentials.

### Threat actors and failure sources

- Malicious user attempting to access another user's resources.
- Malicious or malformed EPUB, HTML, PDF, ZIP or converted document.
- Compromised browser extension or injected script.
- Compromised Electron renderer or unsafe IPC route.
- Leaked OAuth/API/database secret.
- Cross-site request forgery, XSS, SSRF or path traversal.
- Retry races, duplicate sync operations and stale offline state.
- Provider policy changes or unexpected paid routing.
- Accidental deployment/migration/backup failure.
- Device loss, browser storage eviction or local filesystem corruption.

### Security boundary summary

```mermaid
flowchart LR
  BOOK[Untrusted ebook content] -->|parse and sanitize| READER[Isolated reader surface]
  READER -->|narrow events| APP[Privileged Lector app]
  APP --> API[Authenticated API]
  API --> DB[(MongoDB)]
  API --> SECRET[Encrypted server secrets]
  API --> DRIVE[Google Drive API]
  API --> AI[Approved AI endpoint]
  DESKTOP[Electron renderer] -->|validated IPC only| MAIN[Electron main process]
  MAIN --> FS[Managed filesystem / secure storage]
  MAIN --> API
```

Untrusted publication content must not cross into the privileged application boundary as executable code.

## 3. Authentication and application sessions

### 3.1 Google identity

- Use Google Identity Services for web identity flow.
- Backend verifies ID token signature, issuer, audience and expiration using a maintained Google auth library.
- Validate CSRF protection for the credential submission flow and nonce where used.
- Use Google `sub` as stable external identity key.
- Do not use email alone as a stable account identifier.
- After verification, establish a Lector-controlled session.

Reference: [Google server-side ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

### 3.2 Web sessions

- Secure, HttpOnly and SameSite cookie.
- Appropriate CSRF protection.
- Rotate session identifiers on authentication and privilege changes.
- Expire/revoke sessions on logout, account deletion and relevant security events.
- Do not store long-lived session or refresh credentials in localStorage.

### 3.3 Electron sessions

- Open Google authorization in the system browser, not an embedded login webview.
- Use OAuth authorization code + PKCE, random `state`, validated callback and one-time exchange.
- Complete a trusted backend exchange so the server retains Drive refresh tokens as selected.
- Keep Lector session credentials in the main process; renderer requests must go through a narrow API bridge or a carefully designed authenticated client.
- Use `safeStorage` for persistence when the OS backend is secure.
- On Linux, detect `basic_text` and avoid persisting refresh credentials when only that fallback is available; use session-only authentication or request a suitable keyring.

Reference: [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage/).

The exact Google desktop OAuth client and backend PKCE exchange must be proven with a live test. Do not assume that web and installed-app client redirect settings are interchangeable.

## 4. Google Drive security

- Drive authorization is separate from Google identity sign-in.
- Onboarding includes an optional Drive connection step; skip remains available.
- Use `drive.file` scope initially.
- Use Google Picker to allow explicit import of existing files.
- Do not enumerate or scan the user's full Drive.
- Store refresh tokens only on backend in encrypted form.
- Use short-lived access tokens for Drive requests.
- Do not send refresh tokens to a client or put access tokens in URLs.
- Disconnect immediately disables local operations and deletes stored credential material after remote revocation succeeds. If offline, mark remote revocation pending and retry securely.
- Delete only Lector-managed Drive files after explicit destructive confirmation.

Reference: [Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## 5. Electron security baseline

- `nodeIntegration: false` in renderer.
- `contextIsolation: true`.
- Renderer sandbox enabled where compatible.
- Narrow preload API exposing specific functions only.
- Validate IPC sender frame/origin and payload schemas.
- Deny unexpected navigation and new-window creation.
- Restrictive Content Security Policy.
- Do not expose raw filesystem, shell, process or arbitrary IPC APIs to renderer.
- Keep update/download/install operations in main process with strict validation.
- Do not load remote arbitrary code into privileged renderer.
- Maintain a dependency-update and vulnerability response process.

Reference: [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security/).

## 6. Untrusted ebook content

The selected balanced policy means preserve normal publication features only when safely isolated. It does not mean trusting embedded scripts.

### EPUB

- Disable scripted content by default.
- Treat HTML/CSS/resources inside the EPUB as hostile.
- Sanitize content and restrict external resource access.
- Do not give book content access to the Lector application origin or Electron preload bridge.

### HTML

- Sanitize scripts, event handlers, dangerous URL schemes and unsafe embedded content.
- Render with appropriate sandbox/CSP boundaries.
- Restrict or explicitly broker network resource loads.

### PDF

- Use PDF.js display/render APIs.
- Do not automatically launch embedded files or external links.
- Handle annotation/action features conservatively.
- Apply size, page-count, render-time and memory limits.

### Converted formats

- Treat converter output as untrusted.
- Sanitize normalized HTML/markup after conversion.
- Limit archive/file expansion and processing time.

## 7. File-import security pipeline

All import paths (desktop picker, browser upload, Drive import) must converge on a validation service appropriate to the platform.

1. Allowlist supported extensions/formats.
2. Check actual signature/container structure; do not trust extension or MIME alone.
3. Enforce compressed and expanded size limits.
4. Enforce archive entry count, nesting, path and compression-ratio limits.
5. Reject absolute paths, `..` traversal, dangerous symbolic links and duplicate path collisions.
6. Use internal generated filenames; preserve original name only as metadata.
7. Validate XML/HTML and reject dangerous entities or parser features; use safe parser settings.
8. Run parsing in bounded/isolated workers or processes where supported.
9. Apply timeouts and memory limits where runtime permits.
10. Mark book available only after validation and safe copy/promotion succeed.

No mandatory paid antivirus service is assumed for alpha. Reassess if file-sharing or adversarial usage risk grows.

## 8. Authorization

- Centralized authorization policy definitions.
- Ownership check for every protected resource and every request.
- Deny by default.
- The authenticated user ID comes from the verified Lector session, never the request body.
- Repository methods accept owner scope and include it in the query.
- Validate resource parent/child relationships (e.g., annotation's book belongs to same owner).
- Administrative operations require explicit roles and metadata audit events.

Reference: [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## 9. Encryption and secret management

- Use TLS for all remote service communication.
- Rely on MongoDB Atlas/platform encryption at rest for ordinary metadata unless a future decision changes this.
- Encrypt Google Drive refresh tokens at application layer.
- Keep encryption key separate from MongoDB and backup bucket.
- Version key IDs with ciphertext to support rotation.
- Keep Vercel/GitHub/desktop signing secrets in protected secret stores.
- Never put secrets in `VITE_` variables; Vite exposes such variables to client-side code.
- Rotate secrets after suspected exposure.
- Document recovery of the Drive-token encryption key and backup-encryption key independently.

## 10. Logging and privacy

Allowed operational metadata:

- Request/event ID.
- Timestamp.
- Component and action category.
- Status/error code.
- Latency and resource counters.
- Pseudonymous user reference where needed for abuse investigation.
- Application version and platform.

Never log:

- Passwords, raw ID tokens, access tokens, refresh tokens, cookies or session IDs.
- Book text, selected passages, AI prompts or responses.
- Private notes or vocabulary content.
- Full file contents or raw user-upload metadata that is unnecessary.

Use structured logs with bounded retention. Error reporting must scrub request bodies and headers.

Reference: [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).

## 11. AI privacy

- Per-action consent.
- Minimal text/context transmission.
- `disclosed_free_tier` policy ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)): mandatory per-request `disclosureWarning` + explicit consent dialog (zero silent sends, zero full-book uploads, `tools: []`, no paid fallback); no false ZDR claim.
- No provider keys in clients.
- Shared cache limited to context-independent outputs.
- No contextual cross-user cache.
- No automatic paid inference.

See [08_AI_ARCHITECTURE.md](./08_AI_ARCHITECTURE.md).

## 12. Account deletion and data lifecycle

Account deletion is a resumable process. It must revoke provider access, delete Lector-held data, invalidate sessions, clean caches, and offer separately confirmed deletion of Lector-managed Drive files. Preserve original files that users imported from their desktop unless explicitly deleted by the user. Disclose backup retention duration and the point at which expired backups no longer contain deleted account data.

## 13. Security acceptance criteria

- Cross-user resource-ID substitution tests return no data and do not mutate another account.
- Stored refresh token ciphertext is unreadable without the encryption key.
- No secret appears in client build artifacts or browser network responses.
- Electron renderer cannot access Node or arbitrary filesystem APIs.
- Malformed EPUB/ZIP/HTML inputs cannot escape the rendering/import boundary.
- Archive bomb/path traversal fixtures are rejected within bounded resource use.
- Session revocation prevents subsequent protected requests.
- Drive disconnect disables operations immediately and remote revocation is retried if unavailable.
- Logs and error reports contain no private book text, prompt, response or credentials.
- Account deletion can resume after injected failures without restoring deleted user access.
