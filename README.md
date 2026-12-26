# Lector

Lector is a cross-platform ebook reader and reading ecosystem built as a TypeScript monorepo using **pnpm workspaces** and **Turborepo**.

## Documentation

All canonical Product PRD and engineering specifications are in [`docs/`](./docs/00_README.md):

- Start with [`docs/00_README.md`](./docs/00_README.md) for the document index and reading order.
- Product scope: [`docs/01_PRODUCT_PRD.md`](./docs/01_PRODUCT_PRD.md)
- Technical PRD: [`docs/02_TECHNICAL_PRD.md`](./docs/02_TECHNICAL_PRD.md)
- System Architecture: [`docs/03_SYSTEM_ARCHITECTURE.md`](./docs/03_SYSTEM_ARCHITECTURE.md)
- Implementation Roadmap: [`docs/12_IMPLEMENTATION_ROADMAP.md`](./docs/12_IMPLEMENTATION_ROADMAP.md)
- AI Agent Execution Guide: [`docs/15_AI_AGENT_EXECUTION_GUIDE.md`](./docs/15_AI_AGENT_EXECUTION_GUIDE.md)

## Monorepo Layout

```text
apps/
  web/                # React + Vite browser application (launch platform)
  api/                # Hono modular monolith REST + OpenAPI backend
  desktop/            # Electron + Vite + React desktop shell (Phase 9)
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

# Typecheck and run tests
pnpm typecheck
pnpm test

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
