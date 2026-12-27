# ADR 0004: Vercel Services Layout (Single Project)

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-38`, `D-55`, `D-57`, `T-02`, `T-04`, `T-52`, `R-19`, `R-23`

## Context

Lector deploys a React 19 + Vite 6 web app (`T-02`) and a Hono modular monolith API (`T-04`) under a zero-budget, non-commercial alpha target (`D-06`, `D-55`, `R-19`). Same-origin routing simplifies `SameSite=Lax` HttpOnly session cookies across preview and production environments without CORS/preflight complexity, while keeping preview deployments isolated from production data (`D-57`, `T-52`).

## Decision

Adopt **Option B — Vercel Services Mode** in a single Vercel project configured via root `vercel.json`:

- No top-level `functions`, `installCommand`, `buildCommand`, `devCommand`, `ignoreCommand`, `outputDirectory`, or `framework` keys.
- `services.api`:
  - `root`: `apps/api`
  - `framework`: `hono`
  - `entrypoint`: `src/app.ts` (`export default app`, no `serve()` side effects; `src/server.ts` retained for local Node and Playwright)
  - `installCommand`: `cd ../.. && pnpm install --frozen-lockfile`
  - `buildCommand`: `cd ../.. && pnpm turbo run build --filter=@lector/api...`
- `services.web`:
  - `root`: `apps/web`
  - `framework`: `vite`
  - `outputDirectory`: `dist`
  - `installCommand`: `cd ../.. && pnpm install --frozen-lockfile`
  - `buildCommand`: `cd ../.. && pnpm turbo run build --filter=@lector/web...`
- Top-level `rewrites` (specific to catch-all):
  1. `{ "source": "/api/(.*)", "destination": { "service": "api" } }`
  2. `{ "source": "/(.*)", "destination": { "service": "web" } }`
- **Bindings**: None initially. `web` is a static Vite SPA and calls same-origin `/api/v1` directly (`VITE_API_BASE_URL` defaults to `/api/v1` in preview/production).
- **No root `api/index.ts` wrapper** is used.

## Alternatives

- **Root `api/index.ts` single-function wrapper**: Rejected because Vercel Services Mode natively targets `apps/api/src/app.ts` without an extra wrapper entrypoint.
- **Option A — Two separate Vercel projects**: Rejected because separate origins add cross-origin cookie, CORS, and preview-URL coordination complexity.

## Consequences

- Same-origin preview and production URLs support `SameSite=Lax` HttpOnly cookies with zero CORS overhead.
- Independent per-service builds run within one Vercel project and `vercel dev`.
- Shared project environment scope requires strict `VITE_` prefix discipline (`D-38`, `R-23`), runtime env validation, and built-bundle secret scanning.
- Preview and production environments must bind separate non-prod vs prod environment variables/databases (`D-57`).
- Vercel Hobby terms restrict usage to non-commercial alpha (`R-19`).

## Revisit trigger

Revisit if Vercel Services Mode exhibits runtime/preset incompatibilities with Hono, if preview/prod blast-radius isolation requires separate projects, or if commercial launch requires leaving Vercel Hobby (`R-19`).
