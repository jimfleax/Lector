# Lector Public Web Alpha Launch Checklist

- **Date:** 2026-12-28
- **Status:** **NOT YET OPEN FOR PUBLIC ALPHA** — external human/legal/cloud gates remain open.
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [13_DECISION_LOG.md](../13_DECISION_LOG.md), [14_RISKS_OPEN_ITEMS.md](../14_RISKS_OPEN_ITEMS.md), [docs/runbooks/](../runbooks/incident-triage-comms.md)

Do **not** check off any box below without real evidence from the operator, legal reviewer, or live environment.

---

## 1. Policy, Legal & Age/Region Sign-Off (`D-64`, `D-66`, `D-68`, `D-69`, `R-24`, `R-25`)

- [ ] **OPEN — external:** Legal/counsel review of privacy notice, terms of use, and DPDP Act/Rules applicability at launch date (`R-24`, `R-25`).
- [ ] **OPEN — external:** Verify **18+ attestation** wording at alpha entry point (`D-64`, `D-68` — minimal attestation; no ID verification or separate child mode).
- [ ] **OPEN — external:** Verify **India-only / India-first** alpha availability wording in launch policy & onboarding (`D-66`, `D-69`).
- [ ] **OPEN — external:** Confirm privacy notice accurately discloses data flows:
  - MongoDB Atlas region & stored metadata (`D-70`, `R-25`).
  - Google Drive `drive.file` cloud book storage (`D-28`, `D-30`, `D-31`).
  - Explicit-consent AI snippets & free-tier improvement/retention disclosures (`D-37`, `D-71`, [ADR 0014](../adr/0014-ai-gateway-openrouter-policy.md)).
  - Resumable account deletion & `BACKUP_RETENTION_DISCLOSURE` ([ADR 0015](../adr/0015-phase7-export-discovery-deletion.md)).
- [ ] **OPEN — external:** Review copyright/DRM disclaimer and acceptable-use statement (`D-07`, `D-49`).

## 2. Third-Party Free-Tier Terms & Eligibility Review (`R-19`, `D-06`, `D-55`)

- [ ] **OPEN — external:** **Vercel Hobby** — confirm non-commercial alpha eligibility and current function/bandwidth/cron limits before opening registration (`R-19`).
- [ ] **OPEN — external:** **MongoDB Atlas M0** — confirm chosen region, storage/connection limits, and backup limitations (no managed backup assumed).
- [ ] **OPEN — external:** **Google AI Studio** (`GEMINI_API_KEY`) — re-verify free-tier RPM/RPD, zero pricing, and data-improvement policy (`config/ai-allowlist.json` expires `2027-01-27`).
- [ ] **OPEN — external:** **Mistral Experiment** (`MISTRAL_API_KEY`) — re-verify free-tier quota, zero pricing, and data policy.
- [ ] **OPEN — external:** **Cloudflare Workers AI** (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN`) — re-verify daily Neurons quota and terms (if enabled).
- [ ] **OPEN — external:** **Google Drive / OAuth** — verify OAuth consent screen configuration, `drive.file` scope status, and test/production publishing state.

## 3. Manual Secret Rotation Checklist (Pre-Alpha Mandatory)

Rotate **all** pre-alpha/development credentials before inviting external alpha users:

- [ ] **Rotate `GEMINI_API_KEY`** — revoke old key in Google AI Studio; store new key in Vercel prod secrets & vault only.
- [ ] **Rotate `MISTRAL_API_KEY`** — revoke old key in Mistral console; store new key in Vercel prod secrets & vault only.
- [ ] **Rotate `GOOGLE_CLIENT_SECRET`** — rotate in Google Cloud Console; update Vercel prod secrets & verify sign-in + Drive OAuth flow.
- [ ] **Rotate MongoDB Atlas DB password** — follow [mongodb-credential-rotation.md](../runbooks/mongodb-credential-rotation.md) (create least-privilege user, deploy new `MONGODB_URI`, delete old user).
- [ ] Confirm `DRIVE_TOKEN_ENCRYPTION_KEY` is a unique prod 32-byte key escrowed separately ([drive-token-keys.md](../runbooks/drive-token-keys.md)).
- [ ] Confirm `SESSION_SECRET` is a unique prod secret (never reused for Drive or backups).
- [ ] Confirm zero secrets are present in `VITE_*` variables or client bundles (`apps/web/src/env.ts` guard active).
- [ ] Confirm stale `OPENROUTER_*` vars are removed from production environment config ([ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md)).

## 4. Production Migrations (`0001`–`0007`) Execution Checklist

Execute in order against production Atlas **before** deploying matching release (`T-11`, `T-53`):

- [ ] Confirm rollback plan & Atlas snapshot/backup safety ([migration-failure.md](../runbooks/migration-failure.md)).
- [ ] Confirm `0001_identity_indexes` applied & checksum verified.
- [ ] Confirm `0002_library_indexes` applied & checksum verified.
- [ ] Confirm `0003_annotations_vocab_activity_indexes` applied & checksum verified.
- [ ] Confirm `0004_sync_indexes` applied & checksum verified.
- [ ] Confirm `0005_drive_credentials_indexes` applied & checksum verified.
- [ ] Confirm `0006_ai_indexes` applied & checksum verified.
- [ ] Confirm `0007_phase7_indexes` applied & checksum verified.
- [ ] Verify API `/health` readiness and smoke-test sign-in, library read, annotation sync, AI capabilities, discovery, export, and deletion status.

## 5. Deferred R2 Backup Activation & Restore Drill (`R-16`, `R-17`, `R-18`, `D-67`, `D-72`)

In-repo AES-256-GCM + SHA-256 manifest + verify/restore CLI tooling is implemented; external R2 automation is deferred per [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md):

- [ ] **OPEN — external:** Provision Cloudflare R2 bucket and scoped R2 API token (enforce retention budget against 10 GB-month free allowance; `R-17`).
- [ ] **OPEN — external:** Generate & escrow production `BACKUP_ENCRYPTION_KEY` (32 bytes, separate vault + offline recovery copy; never inside R2 or MongoDB).
- [ ] **OPEN — external:** Add scheduled `.github/workflows/backup*.yml` + S3/R2 SigV4 upload integration using escrowed secrets (recommend every 12h for 24h RPO margin).
- [ ] **OPEN — external (RELEASE BLOCKER):** Execute real isolated restore drill against a live encrypted backup using [restore-procedure.md](../runbooks/restore-procedure.md) (`R-18`).
  - Record measured `RPO` data age: `________` (target `<= 24h`).
  - Record measured `RTO` elapsed restore time: `________` (target `<= 24h`).
  - Destroy isolated drill DB and record pass/fail date: `________`.

## 6. Operational Alert Activation (`T-55`, `T-47`)

`AlertTransport` supports `dry-run`, `resend`, `webhook`, and `smtp` with zero SDK bloat ([ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md)):

- [ ] **OPEN — external:** Select transport provider (`resend`, `webhook`, or `smtp`) and verify free-tier limits & deliverability.
- [ ] **OPEN — external:** Configure transport credentials in CI/API secrets (never commit or log).
- [ ] **OPEN — external:** Send one metadata-only synthetic test alert (confirm delivery and zero user content/secrets in payload).
- [ ] Confirm alert routing covers critical conditions: backup age > 12h/24h, backup/restore failure, API/DB outage, quota/storage warning.

## 7. Final Technical Gate Verification

- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm check:boundaries`, `pnpm openapi:check`, `pnpm test`, `pnpm build` green on release commit.
- [ ] `pnpm audit --prod --audit-level=critical` green (documented exceptions: `zod` high via `@hono/zod-openapi ^0.19.1`, `@hono/node-server` moderate).
- [ ] No unresolved critical auth/isolation, parser security (`R-23`), or offline sync data-loss defects (`D-73`).
