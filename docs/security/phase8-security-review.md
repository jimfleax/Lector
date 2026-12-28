# Phase 8 Security Review — Lector Alpha

**Date:** 2026-12-28
**Branch:** `feat/phase8-security-perf-and-cleanup`
**Scope:** Pre-alpha security verification across auth, sandboxing, isolation, AI routing, export/deletion, dependency audit, and secret hygiene.

## 1. Auth, Sessions & CSRF

| Control | Status | Evidence |
| --- | --- | --- |
| Google ID token verification | Pass | `google-auth-library` (`OAuth2Client`) in `apps/api/src/security/google-verifier.ts` |
| Session token hashing | Pass | HMAC-SHA256 via `apps/api/src/security/session-crypto.ts` (raw tokens never stored) |
| Cookie flags & naming | Pass | `__Host-lector_session` / `__Host-lector_csrf` in `apps/api/src/security/cookies.ts` |
| Client CSRF resolution | Pass | `resolveCsrfTokenFromCookies` prefers `__Host-lector_csrf` over `lector_csrf` in `apps/web/src/auth/api-client.ts` (reused across `activity`, `ai`, `annotations`, `discover`, `drive`) |
| Server CSRF & session checks | Pass | `apps/api/src/security/csrf.ts` |
| `deleting` account write-lock | Pass | Mutations blocked when `user.status === "deleting"` (e.g., `apps/api/src/discovery-routes.ts`, `apps/api/src/export-routes.ts`, `apps/api/src/deletion-routes.ts`) |
| Deletion resume token | Pass | Single-purpose `X-Deletion-Resume-Token` header verified without session cookie (`apps/api/src/deletion-routes.ts`, tested in `apps/api/src/phase7-routes.test.ts`) |
| Structured secret-redacting logger | Pass | `apps/api/src/security/logger.ts` (redacts `cookie` / `set-cookie` and sensitive fields) |

## 2. File Import Sandboxing (`R-23`)

| Control | Status | Evidence |
| --- | --- | --- |
| Bounded ZIP validation | Pass | `fflate` streaming `Unzip` / `UnzipInflate` guards against forged headers & zip bombs in `packages/reader-core/src/import-validator.ts` |
| EPUB engine & XHTML sanitization | Pass | `foliate-js` + validated `fflate` loader + mandatory `DOMPurify` XHTML sanitization in `packages/reader-epub/src/zip-loader.ts` and `packages/reader-epub/src/epub-engine.ts` |
| HTML/TXT rendering isolation | Pass | `DOMPurify` sanitization + `<iframe sandbox="" srcdoc=...>` + `script-src 'none'` CSP in `packages/reader-text/src/html-engine.ts` |
| Local PDF.js worker (no CDN) | Pass | Bundled `pdf.worker.min.mjs?url` in `apps/web/src/reader/createEngineForFormat.ts`; `assertLocalWorkerUrl` rejects remote CDN URLs (`packages/reader-pdf/src/reader-pdf.test.ts`) |

## 3. Authorization & Tenant Isolation

| Control | Status | Evidence |
| --- | --- | --- |
| Owner-scoped repositories & unique indexes | Pass | Unique owner-scoped indexes in `packages/persistence/src/migrations/0001_identity_indexes.ts` through `0007_phase7_indexes.ts`, including `uniq_reviews_owner_book` (`ownerId`, `bookId`) |
| Account purge isolation | Pass | `packages/persistence/src/repositories/phase7-purge.ts` deletes only target user records, preserving other users and `shared_public` AI cache (`phase7-persistence.test.ts`) |
| AI cache scoping | Pass | `shared_public` vs private scoped cache entries (`apps/api/src/ai-routes.ts`, `packages/application/src/ai-use-cases.ts`) |
| Per-account IndexedDB isolation | Pass | Database named `lector_v1_${encodeURIComponent(accountId)}`; purged on account deletion (`packages/platform-web/src/idb-store.ts`, `apps/web/src/App.tsx`) |

## 4. AI Routing & Prompt Safety (`R-13`, `R-15`)

| Control | Status | Evidence |
| --- | --- | --- |
| Zero OpenRouter runtime | Pass | Deprecated `OPENROUTER_API_KEY` / `OPENROUTER_BASE_URL` removed from `apps/api/src/env.ts`, `apps/api/src/env.test.ts`, and `.env.example`. Forbidden-secret guard in `apps/web/src/env.ts` remains **untouched** (blocks any client bundle exposure of `OPENROUTER_API_KEY`). |
| Strict HTTPS host allowlist | Pass | `config/ai-allowlist.json` validated by `validateAiAllowlist` (`packages/domain/src/ai-allowlist.ts`) and `apps/api/src/ai/allowlist-loader.ts` |
| Fetch hardening | Pass | `redirect: "error"`, `tools: []`, zero key/prompt/body logging in `apps/api/src/ai/waterfall-client.ts` (same `redirect: "error"` pattern enforced in `apps/api/src/drive/google-drive-client.ts`) |
| Prompt injection boundary | Pass | Selected text wrapped in `<UNTRUSTED_BOOK_TEXT>` with embedded closing-tag neutralization in `packages/application/src/ai-use-cases.ts` |
| Free-tier disclosure | Pass | Explicit `disclosed_free_tier` training policy tracked in allowlist & tested in `apps/api/src/ai-routes.test.ts` and `apps/api/src/ai/allowlist-loader.test.ts` |

## 5. Export & Deletion Hardening (`R-26`)

| Control | Status | Evidence |
| --- | --- | --- |
| ZIP export excluding commercial binaries | Pass | `fflate.zipSync` adapter in `apps/api/src/export/fflate-zip-adapter.ts` via `apps/api/src/export-routes.ts` |
| CSV formula neutralization | Pass | `escapeCsvCell` in `packages/domain/src/export.ts` |
| HTML escaping | Pass | `escapeHtml` in `packages/domain/src/export.ts` |
| Content-type sniffing protection | Pass | `X-Content-Type-Options: nosniff` on export and Drive proxy streams (`apps/api/src/export-routes.ts`, `apps/api/src/drive-routes.ts`) |
| Separate Drive-managed-files deletion confirmation | Pass | Separate unchecked confirmation enforced in deletion flow (`apps/api/src/deletion-routes.ts`, ADR `0015`) |

## 6. Dependency Audit (`pnpm audit --prod --json`)

Exact counts recorded on 2026-12-28 (`dependencies`: 58, `optionalDependencies`: 29, `totalDependencies`: 87):

| Severity | Count | Status |
| --- | --- | --- |
| Critical | **0** | Pass (blocking gate clear) |
| High | **1** | Documented exception (per ADR `0016`) |
| Moderate | **1** | Tracked follow-up |
| Low | **0** | Pass |
| Info | **0** | Pass |

Advisories:

1. **HIGH — `zod` (`3.25.76`, vulnerable `<4.6.6`, patched `>=4.6.6`)**
   - Advisory: `GHSA-mrhx-c7xc-m3w5` (CWE-770): *Zod can exhaust memory while validating oversized constrained collections*
   - Paths: `packages__contracts>zod`, `apps__api>@hono/zod-openapi>@hono/zod-validator>zod`, `apps__api>@hono/zod-openapi>zod`, `apps__api>@hono/zod-openapi>@asteasolutions/zod-to-openapi>zod`, `apps__api>zod`
   - Disposition: Blocked upstream by `@hono/zod-openapi` Zod v3 pin. Accepted exception for alpha per ADR `0016`; revisit when `@hono/zod-openapi` supports Zod `>=4.6.6`.
2. **MODERATE — `@hono/node-server` (`1.19.20`, vulnerable `>=1.19.10 <2.1.3`, patched `>=2.1.3`)**
   - Advisory: `GHSA-rmxm-3fg6-px4f` (CWE-174): *`@hono/node-server`: `serveStatic` decodes the request path a second time, leading to bypass of middleware on static paths*
   - Paths: `apps__api>@hono/node-server`
   - Disposition: Lector API does not use `serveStatic` to serve user files in production (static SPA assets are served separately). Upgrade `@hono/node-server` to `>=2.1.3` post-alpha.

## 7. Secret Hygiene & Pre-Alpha Rotation Checklist

No secret values are committed to this repository or documented here. Before opening public alpha, **manually rotate** the following credentials that were previously shared during development:

- [ ] `GEMINI_API_KEY`
- [ ] `MISTRAL_API_KEY`
- [ ] `GOOGLE_CLIENT_SECRET`
- [ ] MongoDB Atlas database password (update `MONGODB_URI` in deployment secrets)

Also confirm `apps/web/src/env.ts` forbidden-secret guard remains active in CI so `OPENROUTER_API_KEY` and backend-only secrets can never enter Vite client bundles.
