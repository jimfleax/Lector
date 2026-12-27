# ADR 0003: OpenAPI Generation and Drift Check

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `T-04`, `T-05`, `T-09`, `T-48`, `T-52`

## Context

Lector's API uses Hono (`T-04`) with REST + OpenAPI (`T-05`) and shared Zod schemas (`T-09`). The committed OpenAPI document must stay synchronized with runtime route definitions to prevent contract drift between the API, web client, and future desktop client.

## Decision

Generate a deterministic OpenAPI 3.1.0 document directly from the `@hono/zod-openapi` app using `tsx` with zero extra codegen dependencies:

- Stack: `@hono/zod-openapi` (`^0.19.1`), `zod` (`^3.24.2`), and `tsx` (`^4.23.16` at root / `^4.19.3` in `@lector/api`).
- Generator: `tooling/scripts/generate-openapi.ts`, importing `app` from `apps/api/src/app.ts`, calling `app.getOpenAPIDocument({ openapi: "3.1.0", info: ... })` using the shared metadata constant, recursively canonicalizing object keys, and formatting with 2-space indent plus a trailing newline.
- Committed artifact: `packages/contracts/openapi/openapi.json` (co-located with contract DTOs and excluded from Biome formatting).
- Root scripts:
  - `pnpm openapi:generate`: writes `packages/contracts/openapi/openapi.json`.
  - `pnpm openapi:check`: runs with `--check`, compares byte-for-byte against the committed artifact, and exits `1` on drift in CI (`T-52`).

## Alternatives

- **Separate OpenAPI YAML authored by hand**: Prone to drift from Zod validation and Hono route handlers.
- **Additional third-party schema-to-OpenAPI CLI**: Unnecessary dependency and config surface when `@hono/zod-openapi` already produces OpenAPI 3.1.0 natively.
- **Storing artifact at `apps/api/openapi.json`**: Less aligned with `@lector/contracts` ownership for future cross-client type generation and compatibility checks.

## Consequences

- Single source of truth for runtime validation, live `/api/v1/openapi.json`, and committed contract artifact.
- Diff-friendly canonical JSON makes PR contract review explicit and enables CI drift gating (`T-48`, `T-52`).
- Any route or schema change requires running `pnpm openapi:generate` and committing the updated artifact.

## Revisit trigger

Revisit if Zod v4 migration or client SDK typegen requires a different OpenAPI exporter or if schema generation needs split per-domain documents.
