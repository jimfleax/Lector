# Architecture Decision Records (ADRs)

Lightweight records capturing Phase 0 tooling, contract, deployment, and testing decisions for Lector.

## Index

| ADR | Title | Status | Linked IDs |
| --- | --- | --- | --- |
| [0001](./0001-linter-formatter.md) | Linter and Formatter (Biome) | Accepted | `D-06`, `T-01`, `T-52` |
| [0002](./0002-package-boundaries.md) | Package Boundary Enforcement (`dependency-cruiser`) | Accepted | `T-01`, `T-06`, `T-48` |
| [0003](./0003-openapi-generation.md) | OpenAPI Generation and Drift Check | Accepted | `T-04`, `T-05`, `T-09`, `T-48`, `T-52` |
| [0004](./0004-vercel-layout.md) | Vercel Services Layout (Single Project) | Accepted | `D-06`, `D-38`, `D-55`, `D-57`, `T-02`, `T-04`, `T-52`, `R-19`, `R-23` |
| [0005](./0005-playwright-e2e.md) | Playwright E2E Baseline | Accepted | `D-06`, `D-73`, `T-02`, `T-04`, `T-48`, `T-52` |
| [0006](./0006-google-id-token-verifier.md) | Google ID Token Verifier (`google-auth-library`) | Accepted | `D-06`, `D-36`, `D-38`, `D-62`, `T-06`, `T-28`, `T-48`, `R-23` |
| [0007](./0007-session-csrf-cookies.md) | Server-Side Sessions, Cookies, and CSRF Protection | Accepted | `D-38`, `D-41`, `T-04`, `T-28`, `T-41`, `T-44`, `T-45`, `T-46`, `R-23` |
| [0008](./0008-mongodb-test-strategy.md) | MongoDB Integration Test Strategy (CI `mongo:7` Service) | Accepted | `D-06`, `D-57`, `D-73`, `T-07`, `T-11`, `T-48`, `T-52`, `T-53` |

## Format

Each ADR contains: **Status**, **Context**, **Decision**, **Alternatives**, **Consequences**, **Revisit trigger**, and **Linked D/T/R IDs**.
