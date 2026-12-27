# ADR 0002: Package Boundary Enforcement (`dependency-cruiser`)

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `T-01`, `T-06`, `T-48`

## Context

Lector uses a modular monorepo with shared packages and platform adapters (`T-01`, `T-06`). Architectural layering must prevent backend, database, framework, or secret-bearing modules from leaking into pure domain/application/contracts packages or browser bundles.

## Decision

Adopt `dependency-cruiser` (`^18.9.1`) configured in `.dependency-cruiser.cjs` and run via `pnpm check:boundaries` (`depcruise --config .dependency-cruiser.cjs apps packages`).

Enforce 7 error-severity rules covering transitive dependencies and circular imports across all workspace packages:

1. `domain-no-infra`: `packages/domain/src/` must not import `hono`, `@hono/*`, `mongoose`, `electron`, `vite`, `react`, `react-dom`, `openrouter`, `node:*`, `@lector/application`, `@lector/persistence`, `@lector/platform-*`, `@lector/ui`, or `apps/`.
2. `application-no-frameworks`: `packages/application/src/` must not import `hono`, `@hono/*`, `mongoose`, `electron`, `vite`, `react`, `react-dom`, `node:*`, `@lector/persistence`, `@lector/platform-*`, `@lector/ui`, or `apps/`.
3. `contracts-pure-zod`: `packages/contracts/src/` may only import relative modules within `packages/contracts/src/` or `zod`.
4. `web-ui-no-backend-or-secrets`: `apps/web/src/` and `packages/ui/src/` must not import `mongoose`, `openrouter`, `electron`, `@lector/persistence`, `@lector/platform-desktop`, or `apps/api/`.
5. `reader-sync-no-electron-db`: `packages/reader-core/src/` and `packages/sync-core/src/` must not import `electron`, `mongoose`, `hono`, `@hono/*`, or `@lector/persistence`.
6. `no-packages-importing-apps`: `packages/` must not import from `apps/`.
7. `no-cycles`: zero circular dependencies across `apps/` and `packages/`.

Negative-fixture Vitest tests (`tooling/scripts/check-boundaries.test.ts`) prove forbidden imports fail with the expected rule name (`T-48`).

## Alternatives

- **ESLint `no-restricted-imports` / `eslint-plugin-boundaries`**: Adds ESLint overhead (rejected in [ADR 0001](./0001-linter-formatter.md)) and does not match `dependency-cruiser`'s single-pass graph checks for transitive imports and cycles across all packages.

## Consequences

- Single graph pass enforces layering, transitive boundaries, and cycle freedom across `apps/` and `packages/`.
- Complements `packages/config/tsconfig.base.json` (`lib: ["ES2022"]`), which already blocks DOM/browser globals in pure packages.
- Adding a new workspace package may require updating the regex globs in `.dependency-cruiser.cjs`.

## Revisit trigger

Revisit if workspace layout changes (e.g., new desktop/mobile apps or adapter packages) or if `dependency-cruiser` performance becomes noticeable in CI as the codebase grows.
