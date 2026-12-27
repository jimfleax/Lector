# ADR 0008: MongoDB Integration Test Strategy (CI `mongo:7` Service)

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-57`, `D-73`, `T-07`, `T-11`, `T-48`, `T-52`, `T-53`

## Context

Phase 1 introduces Mongoose 9 models, unique indexes (`users.publicId`, `external_identities.(provider, providerSubject)`, `sessions.tokenHash`, `sessions.publicId`), owner-scoped repositories, and a versioned migration runner with atomic lease locks (`T-07`, `T-11`, `T-53`). These behaviors cannot be verified with pure mocks alone (`T-48`, `D-73`), while CI must stay fast, reliable, and free-tier friendly (`D-06`, `T-52`).

## Decision

Use a **hybrid layered test strategy** backed by a real **`mongo:7`** service container in GitHub Actions and `TEST_MONGODB_URI` (no `mongodb-memory-server`):

- **`@lector/application` tests**: Pure in-memory fake repositories (zero DB, instant).
- **`@lector/api` route/contract tests**: `createApp({ deps })` with injected fake ports and repositories (zero DB, instant).
- **`@lector/persistence` integration tests**: Real `mongod` via `TEST_MONGODB_URI` (in CI: GitHub Actions `services.mongodb` with `image: mongo:7`, healthcheck `mongosh --eval 'db.adminCommand("ping")'`, port `27017:27017`, `TEST_MONGODB_URI=mongodb://127.0.0.1:27017/lector_test`).
  - When `CI === "true"` and `TEST_MONGODB_URI` is missing, tests **fail loudly** (never silently skip in CI).
  - When running locally without `TEST_MONGODB_URI` (`CI !== "true"`), persistence integration tests skip explicitly.
- **Readiness endpoint unconfigured behavior**:
  - `GET /api/v1/health/live` stays 100% DB-free and always returns `200`.
  - `GET /api/v1/health/ready` returns **`200` with `checks: { database: "unconfigured" }`** when `MONGODB_URI` is unset in non-production (`NODE_ENV !== "production"`), keeping Playwright E2E smoke tests green without requiring MongoDB in the E2E job.
  - In production (`NODE_ENV === "production"`), unset `MONGODB_URI` or DB failure/timeout (2,000 ms) fails closed with **`503`** (`status: "degraded"`, `checks: { database: "unavailable" }`) and zero DB detail leakage.

## Alternatives

- **`mongodb-memory-server`**: Rejected. Requires ~70–100 MB binary downloads, creates postinstall friction under `pnpm install --frozen-lockfile`, slows CI cold starts, and introduces Linux shared-library failure modes.
- **Pure mocks only**: Rejected. Cannot verify real `E11000` duplicate-key behavior, unique index enforcement, Mongoose 9 query semantics, `.lean()` outputs, or atomic migration lease races.

## Consequences

- Persistence and migration tests run against the real MongoDB wire protocol and Mongoose 9 driver with zero npm binary download overhead.
- CI `check` job validates database behavior on every PR while keeping E2E fast and isolated.
- Developers running persistence integration tests locally need a local `mongod` or Docker container pointed to by `TEST_MONGODB_URI`.

## Revisit trigger

Revisit when upgrading production Atlas beyond MongoDB 7.x (keep CI service image aligned with the production major version) or if future multi-document transaction tests require a single-node replica set (`--replSet`).
