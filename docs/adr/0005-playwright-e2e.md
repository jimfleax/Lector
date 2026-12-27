# ADR 0005: Playwright E2E Baseline

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-73`, `T-02`, `T-04`, `T-48`, `T-52`

## Context

Lector requires layered testing (`T-48`) including end-to-end verification against production-like builds (`T-02`, `T-04`) to prevent critical regressions (`D-73`) while keeping CI minutes within free-tier zero-budget limits (`D-06`, `T-52`).

## Decision

Adopt `@playwright/test` (`^1.66.1`) configured in root `playwright.config.ts` with specs in `e2e/*.spec.ts` and root script `pnpm test:e2e` (`playwright test`):

- Browser matrix: **Chromium only** (`Desktop Chrome` device profile) in Phase 0 (`pnpm exec playwright install --with-deps chromium` in CI).
- Target servers via `webServer` (`reuseExistingServer: !process.env.CI`, `timeout: 30_000`):
  - Built API: `pnpm --filter @lector/api start` on `http://127.0.0.1:3001`, readiness URL `/api/v1/health/live`, env `NODE_ENV=test`, `PORT=3001`, `API_BASE_URL=http://127.0.0.1:3001`, `WEB_ORIGIN=http://127.0.0.1:4173`.
  - Built web preview: `pnpm --filter @lector/web preview --port 4173 --strictPort --host 127.0.0.1`, readiness URL `http://127.0.0.1:4173`.
- CI behavior: `forbidOnly: !!process.env.CI`, `retries: process.env.CI ? 1 : 0`, `workers: process.env.CI ? 1 : undefined`, reporters `github` + `html` (`open: "never"`), traces `on-first-retry`.

## Alternatives

- **Full multi-browser matrix (Chromium, Firefox, WebKit) in Phase 0**: Higher CI runtime and free-tier minute burn before core reader features exist.
- **Testing against Vite/tsx dev servers**: Misses build-time bundling, env prefix, and startup issues caught by built preview + compiled API.

## Consequences

- E2E smoke tests validate built artifacts end-to-end against realistic ports and env configuration.
- Fast Chromium-only CI runs keep free Actions minutes low while preserving Playwright's trace/report artifacts on failure.
- Cross-browser layout/reader checks remain deferred until reader engine phases.

## Revisit trigger

Revisit in reader/UI phases (or pre-release hardening) to add WebKit/Firefox coverage and mobile viewport matrices.
