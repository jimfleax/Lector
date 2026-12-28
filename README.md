# Lector

Lector is a cross-platform ebook reader and reading ecosystem built as a TypeScript monorepo using **pnpm workspaces** and **Turborepo**.

## Status (Phases 0–9)

- **Phases 0–7 implemented:** Auth/sessions/CSRF, library & multi-format readers (EPUB/PDF/TXT/HTML), annotations/vocabulary/activity, offline IndexedDB/OPFS + field-aware sync outbox, Google Drive (`drive.file` + encrypted refresh tokens), direct multi-provider free-tier AI waterfall ([ADR 0014](./docs/adr/0014-ai-gateway-openrouter-policy.md)), streamed ZIP export, curated discovery catalog, and resumable account deletion ([ADR 0015](./docs/adr/0015-phase7-export-discovery-deletion.md)).
- **Phase 8 tooling & ops docs:** [ADR 0016](./docs/adr/0016-phase8-backups-alerts-alpha-gate.md), 12 operational runbooks in [`docs/runbooks/`](./docs/runbooks/incident-triage-comms.md), and [Public Alpha Launch Checklist](./docs/alpha/public-alpha-checklist.md). External R2 backup workflows, live Atlas restore drill (`R-18`), secret rotation, and legal/terms reviews remain **OPEN — external**.
- **Phase 9 desktop shell (unsigned alpha):** [ADR 0017](./docs/adr/0017-phase9-electron-desktop.md), `@lector/platform-desktop` (managed library FS, `safeStorage` with Linux `basic_text` → `session_only` fallback, PKCE loopback OAuth, IPC validators), hardened Electron shell in [`apps/desktop/`](./apps/desktop/), Linux headless smoke (`pnpm --filter @lector/desktop smoke`), and 3-OS unsigned build matrix in [`.github/workflows/desktop.yml`](./.github/workflows/desktop.yml). Live Google Desktop OAuth client + server `desktop-exchange` route (`R-09`), code signing/notarization/auto-updater certs (`R-21`), and physical 3-OS QA remain **OPEN — external**.
- **Migrations (`0001`–`0007`):** Located in [`packages/persistence/src/migrations/`](./packages/persistence/src/migrations/) (`0001_identity_indexes` through `0007_phase7_indexes`).

## Documentation

All canonical Product PRD and engineering specifications are in [`docs/`](./docs/00_README.md):

- Start with [`docs/00_README.md`](./docs/00_README.md) for the document index and reading order.
- Product scope: [`docs/01_PRODUCT_PRD.md`](./docs/01_PRODUCT_PRD.md)
- Technical PRD: [`docs/02_TECHNICAL_PRD.md`](./docs/02_TECHNICAL_PRD.md)
- System Architecture: [`docs/03_SYSTEM_ARCHITECTURE.md`](./docs/03_SYSTEM_ARCHITECTURE.md)
- ADRs: [`docs/adr/README.md`](./docs/adr/README.md)
- Operational Runbooks (12): [`docs/runbooks/`](./docs/runbooks/)
- Public Alpha Launch Checklist: [`docs/alpha/public-alpha-checklist.md`](./docs/alpha/public-alpha-checklist.md)
- Implementation Roadmap: [`docs/12_IMPLEMENTATION_ROADMAP.md`](./docs/12_IMPLEMENTATION_ROADMAP.md)
- Decision Log: [`docs/13_DECISION_LOG.md`](./docs/13_DECISION_LOG.md)
- Risks & Open Items: [`docs/14_RISKS_OPEN_ITEMS.md`](./docs/14_RISKS_OPEN_ITEMS.md)
- AI Agent Execution Guide: [`docs/15_AI_AGENT_EXECUTION_GUIDE.md`](./docs/15_AI_AGENT_EXECUTION_GUIDE.md)

## Monorepo Layout

```text
apps/
  web/                # React + Vite browser application (launch platform)
  api/                # Hono modular monolith REST + OpenAPI backend
  desktop/            # Electron + Vite + React desktop shell (Phase 9 unsigned alpha)
packages/
  config/             # Shared TypeScript configs
  domain/             # Pure domain entities, value objects, invariants
  application/        # Use cases & repository/provider ports
  contracts/          # Zod request/response schemas & DTOs
  persistence/        # Mongoose models & repository adapters
  reader-core/        # Shared reader interface, lifecycle & typed anchors
  reader-epub/        # EPUB adapter boundary (Readium Web vs epub.js spike pending)
  reader-pdf/         # PDF.js adapter boundary
  reader-text/        # TXT/HTML adapter boundary
  sync-core/          # Offline outbox, cursor & conflict protocol
  platform-web/       # IndexedDB, OPFS & browser adapters
  platform-desktop/   # Managed filesystem, safeStorage & IPC adapters
  ui/                 # Shared UI components & design tokens
tooling/
  migrations/         # Versioned MongoDB migration scripts
  fixtures/           # Legal test book corpus & metadata
  scripts/            # Validation, export & maintenance scripts
docs/                 # Product PRD & engineering specifications
scratch/              # Throwaway scripts & session planning docs (plannings/)
```

## Quick Start

```bash
# Install dependencies
pnpm install

# Build all packages and apps
pnpm build

# Lint, format, boundaries, OpenAPI, typecheck, and tests
pnpm lint
pnpm format:check
pnpm check:boundaries
pnpm openapi:check
pnpm typecheck
pnpm test
pnpm test:e2e

# Start development servers
pnpm dev:api   # http://localhost:3001
pnpm dev:web   # http://localhost:5173
```

## Architecture Rules

1. `packages/domain` MUST NOT import Hono, Mongoose, Electron, Vite, browser globals, or provider SDKs.
2. `packages/application` depends only on `packages/domain` and port interfaces.
3. All AI calls go through `apps/api`; no provider keys in `VITE_` variables or renderer code.
4. Public IDs are opaque UUIDs; MongoDB ObjectIds stay internal to `packages/persistence`.
5. Keep scratch scripts in `scratch/` and planning docs in `scratch/plannings/`.
