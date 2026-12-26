# Session 1 — Project Root Initialization Plan

**Date:** 2026-12-27  
**Scope:** Phase 0 repository initialization per `docs/03_SYSTEM_ARCHITECTURE.md` and `docs/12_IMPLEMENTATION_ROADMAP.md`.

## Summary
- Import all 19 PRD & engineering documentation files from `/home/jimfleax/Downloads/LECTOR_PRD_AND_ENGINEERING_DOCS/lector-prd-package/` into `docs/`.
- Initialize pnpm workspace + Turborepo monorepo (`pnpm@9.15.9`, cached via Corepack).
- Create apps: `apps/api` (Hono + `@hono/zod-openapi`), `apps/web` (React 19 + Vite), `apps/desktop` (Phase 9 Electron boundary).
- Create shared packages: `config`, `domain`, `application`, `contracts`, `persistence`, `reader-core`, `reader-epub`, `reader-pdf`, `reader-text`, `sync-core`, `platform-web`, `platform-desktop`, `ui`.
- Create `tooling/{migrations,fixtures,scripts}`, `scratch/plannings/`, `.env.example`, `.gitignore`, `.github/workflows/ci.yml`, and `README.md`.
- Install packages, verify `build`, `typecheck`, and `test`, and initialize Git repository.

## Deferred to Later Phases (per PRD)
- EPUB engine dependency selection (Readium Web vs epub.js spike in Phase 2).
- PDF.js dependency installation (Phase 2).
- Electron binary/packaging setup (Phase 9).
- MongoDB Atlas live connection, Google OAuth, Drive, OpenRouter, R2 backups.
