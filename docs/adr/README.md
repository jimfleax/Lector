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
| [0009](./0009-epub-engine-readium-web.md) | EPUB Engine — `foliate-js@1.0.1` (supersedes initial Readium Web prototype) | Accepted | `D-06`, `D-07`, `D-20`, `D-40`, `D-42`, `T-14`, `T-17`, `T-19`, `T-20`, `T-42`, `T-43`, `T-49`, `T-51`, `R-02`, `R-23` |
| [0010](./0010-pdfjs-and-html-sanitization.md) | PDF.js Local Worker and DOMPurify Sandboxed HTML | Accepted | `D-06`, `D-07`, `D-20`, `D-40`, `T-15`, `T-17`, `T-20`, `T-42`, `T-43`, `T-49`, `R-23` |
| [0011](./0011-format-capability-matrix-and-import-validation.md) | Format Capability Matrix and Untrusted Import Validation Limits | Accepted | `D-03`, `D-07`, `D-09`, `D-20`, `D-21`, `D-22`, `D-24`, `D-40`, `D-43`, `T-13`, `T-18`, `T-42`, `T-43`, `T-49`, `R-03`, `R-04`, `R-23` |
| [0012](./0012-offline-storage-and-sync-protocol.md) | Offline Storage and Synchronization Protocol | Accepted | `D-25`, `D-32`, `D-40`, `D-52`, `D-58`, `T-10`, `T-13`, `T-21`, `T-24`, `T-25`, `T-26`, `T-27`, `R-05`, `R-06`, `R-07`, `R-08`, `R-28` |
| [0013](./0013-google-drive-integration.md) | Google Drive Integration | Accepted | `D-28`, `D-30`, `D-31`, `D-38`, `D-39`, `D-56`, `T-04`, `T-05`, `T-09`, `T-10`, `T-11`, `T-13`, `T-23`, `T-29`, `T-30`, `T-31`, `T-32`, `T-33`, `T-43`, `T-44`, `T-45`, `T-46`, `T-48`, `T-53`, `R-09`, `R-10`, `R-11` |
| [0014](./0014-ai-gateway-openrouter-policy.md) | AI Multi-Provider Direct Waterfall Policy (Supersedes OpenRouter Gateway) | Accepted | `D-17`, `D-73`, `R-12`, `R-13`, `R-14`, `R-15`, `R-27` |
| [0015](./0015-phase7-export-discovery-deletion.md) | Phase 7 Data Export, Curated Discovery Catalog, and Resumable Account Deletion | Accepted | `D-39`, `D-46`, `D-51`, `D-53`, `D-59`, `T-12`, `T-13`, `R-26` |
| [0016](./0016-phase8-backups-alerts-alpha-gate.md) | Phase 8 Backups, Alerts, Dependency Audit, and Alpha Gate | Accepted | `D-06`, `D-55`, `D-57`, `D-63`, `D-64`, `D-66`, `D-67`, `D-68`, `D-69`, `D-72`, `D-73`, `T-11`, `T-46`, `T-47`, `T-52`, `T-53`, `T-54`, `T-55`, `R-16`, `R-17`, `R-18`, `R-19`, `R-23`, `R-24`, `R-25` |
| [0017](./0017-phase9-electron-desktop.md) | Phase 9 Electron Desktop Packaging, OAuth PKCE, Local Storage, and Signing | Accepted | `D-06`, `D-38`, `D-40`, `D-55`, `T-32`, `R-09`, `R-21`, `R-22`, `R-28` |
| [0018](./0018-open-catalog-integration.md) | Open-Source Ebook Catalog Integration | Accepted | `PD-CAT-01`–`PD-CAT-06`, `TD-CAT-01`–`TD-CAT-07`, `T-04`, `T-05`, `T-09`, `T-21`–`T-27`, `T-30`, `T-42`, `T-43`, `T-45`, `T-46`, `T-53`, `T-54`, `R-19`, `R-24` |

## Format

Each ADR contains: **Status**, **Context**, **Decision**, **Alternatives**, **Consequences**, **Revisit trigger**, and **Linked D/T/R IDs**.
