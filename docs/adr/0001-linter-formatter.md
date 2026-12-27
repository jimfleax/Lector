# ADR 0001: Linter and Formatter (Biome)

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `T-01`, `T-52`

## Context

Lector is a solo-developer, zero-budget (`D-06`) pnpm + Turborepo monorepo (`T-01`) with 2 apps and 12+ workspace packages. Phase 0 requires fast, deterministic linting and formatting in CI (`T-52`) without ESLint/Prettier config drift or heavy dependency overhead.

## Decision

Adopt `@biomejs/biome` (`^2.6.12`) at the repository root with a single `biome.json` (schema `2.6.12`):

- Formatter: 2-space indent, `lineWidth: 100`, double quotes, `semicolons: "always"`, `trailingCommas: "all"`.
- Linter: `recommended` rule preset.
- Assist actions: `assist.enabled: false` (keeps `biome check` focused on lint + format without unsolicited import-sorting/code-action churn).
- Excludes generated/doc directories: `dist`, `node_modules`, `.turbo`, `scratch`, `docs`, `playwright-report`, `test-results`, `coverage`, and `packages/contracts/openapi`.
- Root scripts: `pnpm lint` (`biome check .`), `pnpm format` (`biome format --write .`), and `pnpm format:check` (`biome format .`). Removed unused per-package `lint` reliance in `turbo.json`.

## Alternatives

- **ESLint v9 flat config + Prettier**: Mature plugin ecosystem (`react-hooks`, `boundaries`, `jsx-a11y`), but heavier dependency tree, slower CI runs, ESLint/Prettier overlap maintenance, and complex flat config across 15 packages.

## Consequences

- Single Rust binary runs format + lint in under a second across the entire workspace.
- Zero ESLint/Prettier conflict maintenance.
- Cross-package graph and cycle checks are intentionally delegated to `dependency-cruiser` (see [ADR 0002](./0002-package-boundaries.md)).

## Revisit trigger

Revisit if Phase 2+ requires an ESLint-only rule (such as `eslint-plugin-jsx-a11y` or a custom reader security rule) that is not yet available in Biome.
