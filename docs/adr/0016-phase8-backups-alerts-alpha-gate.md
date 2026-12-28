# ADR 0016: Phase 8 Backups, Alerts, Dependency Audit, and Alpha Gate

- **Status**: Accepted
- **Date**: 2026-12-28
- **Linked D/T/R IDs**: `D-06`, `D-55`, `D-57`, `D-63`, `D-64`, `D-66`, `D-67`, `D-68`, `D-69`, `D-72`, `D-73`, `T-11`, `T-46`, `T-47`, `T-52`, `T-53`, `T-54`, `T-55`, `R-16`, `R-17`, `R-18`, `R-19`, `R-23`, `R-24`, `R-25`

## Context

Phase 8 prepares Lector for public web alpha under strict solo-developer and zero-additional-cost constraints (`D-06`, `D-63`). Three operational decisions were locked before provisioning external cloud credentials:

1. **Backups:** Cloudflare R2 bucket credentials and production `BACKUP_ENCRYPTION_KEY` are not yet provisioned. We must still deliver verifiable, testable encryption/integrity/restore tooling now without blocking on external cloud accounts or fabricating production restore evidence (`R-16`, `R-17`, `R-18`).
2. **Operational alerts (`T-55`):** Email alerting is required for critical failures, but vendor choice must avoid SDK bloat, vendor lock-in, and surprise charges (`D-06`, `T-47`, `T-55`).
3. **Dependency audit & stale env cleanup:** Production `pnpm audit` currently surfaces upstream advisories blocked by transitive pins, and legacy `OPENROUTER_*` API env vars remain from pre-ADR 0014 routing.

## Decision

### 1. Backup Workflows Deferred Until R2 Credentials Ready (Option B)

- Build in-repo Node backup tooling now using `node:crypto` **AES-256-GCM** authenticated encryption, **SHA-256** checksum manifest, and verify/restore CLI with local drill tooling.
- Backup payloads cover Lector-owned MongoDB collections, schema/migration version manifest, creation timestamp, source deployment identifier, and checksum/encryption metadata — never Google Drive or device-local ebook binaries.
- **Defer** scheduled `.github/workflows/backup*.yml` workflows and S3/R2 SigV4 upload integration until the operator provisions the Cloudflare R2 bucket, scoped R2 credentials, and an escrowed `BACKUP_ENCRYPTION_KEY`.
- `R-17` (R2 quota/budget) and `R-18` (real Atlas isolated restore drill with measured RPO/RTO <= 24h) remain **OPEN — external** release blockers until executed against live credentials and recorded in the alpha checklist.

### 2. Vendor-Agnostic `AlertTransport` Interface (`T-55`, Option A)

- Define a minimal, vendor-agnostic `AlertTransport` port supporting `dry-run`, `resend`, `webhook`, and `smtp` modes.
- Use standard HTTPS `fetch` for HTTP transports (`resend`, `webhook`) with **zero** third-party email SDK bloat.
- Enforce metadata-only alert payloads (`T-46`): never include book content, selected text, AI prompts/responses, tokens, cookies, or raw credentials.
- Default to `dry-run` in local/CI environments so unconfigured alerts fail safely without leaking data or failing unrelated workflows.

### 3. Dependency Audit Policy & `OPENROUTER_*` Cleanup (Option A)

- Keep `pnpm audit --prod --audit-level=critical` **blocking** in CI.
- Explicitly document current non-critical upstream exceptions (do **not** silently suppress or bypass critical audits):
  - **High:** `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5`) — blocked upstream by `@hono/zod-openapi ^0.19.1` Zod v3 pin.
  - **Moderate:** `@hono/node-server <2.1.3` (`GHSA-rmxm-3fg6-px4f`).
- Remove stale `OPENROUTER_*` variables from `apps/api/src/env.ts` and `.env.example` (superseding the temporary backward-compatibility note in ADR 0014).
- **Keep** the forbidden-secret guard in `apps/web/src/env.ts` so `OPENROUTER_*` (and all other backend AI keys) remain blocked from client/renderer bundles.

## Alternatives Considered

- **Provision dummy/untested backup CI workflows now:** Rejected; unverified workflows create false confidence and fail without R2 credentials.
- **Bind directly to a single email SDK (e.g., Resend or Nodemailer SDK):** Rejected; adds dependency surface and vendor lock-in for a simple metadata-only notification.
- **Lower CI audit gate or suppress `zod` blindly:** Rejected; keeping `critical` blocking preserves supply-chain hygiene while explicitly tracking upstream blockers.
- **Remove `OPENROUTER_*` from `apps/web/src/env.ts` forbidden list:** Rejected; retaining the guard prevents accidental re-introduction of legacy keys into client builds.

## Consequences

- Local backup encryption, manifest verification, and restore drills can run deterministically without external cloud accounts.
- Public alpha remains gated on external operator actions tracked in [public-alpha-checklist.md](../alpha/public-alpha-checklist.md): R2 provisioning, Atlas restore drill (`R-18`), manual secret rotation, migrations `0001`–`0007`, and legal/terms reviews (`R-19`, `R-24`, `R-25`).
- Alert provider can be switched via configuration alone without changing domain or application code.
- Stale `OPENROUTER_*` runtime config is removed while client bundle protection stays intact.

## Revisit Trigger

- Cloudflare R2 bucket, R2 API tokens, and `BACKUP_ENCRYPTION_KEY` are provisioned (activate scheduled workflows & SigV4 upload).
- `@hono/zod-openapi` releases Zod v4 compatibility (upgrade `zod` >= `4.6.6` and re-evaluate audit exception).
- `@hono/node-server` >= `2.1.3` upgrade completes cleanly without breaking Hono runtime adapters.
- Product leaves free non-commercial alpha (`R-19`, `D-55`).
