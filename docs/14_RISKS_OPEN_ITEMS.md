# Lector — Risks, Open Questions and Validation Backlog

**Version:** 1.0  
**Date:** 27 December 2026

## 1. How to use this register

Discovery is complete, but implementation readiness does not mean every library, endpoint, quota or operational assumption has been proven. This register converts remaining uncertainty into explicit work. Items marked as a **release blocker** must be resolved before public alpha. Others must be resolved before the relevant feature ships.

## 2. High-priority risks

| ID | Risk | Impact | Required mitigation / evidence | Gate |
|---|---|---|---|---|
| R-01 | D-12 and D-13 historical statements are missing from the consolidated record | Potential lost product requirement | Recover exact text from original discovery transcript; do not infer | Before final product baseline is treated as complete source archive |
| R-02 | EPUB engine maturity/compatibility is not proven | Reader instability or rework | **Resolved:** standardized on `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md) | Closed ([ADR 0009](./adr/0009-epub-engine-readium-web.md)) |
| R-03 | Broad format list may overstate real compatibility | User disappointment, data/annotation issues | Build per-format capability matrix and declare Alpha subset | Before public alpha |
| R-04 | MOBI/AZW3 DRM and variants | Unsupported files may appear to be broken | Explicitly reject DRM-protected files; test DRM-free variants | Before claiming MOBI/AZW3 support |
| R-05 | Browser OPFS/IndexedDB quota/eviction | Offline book binary may disappear | Persist-storage request, quota UX, missing-file recovery; preserve metadata | Before web offline alpha |
| R-06 | Browser Background Sync is not universally available or continuous | Pending operations may wait until app resumes | Foreground recovery triggers; Background Sync is optional enhancement | Before web alpha |
| R-07 | Durable outbox and server idempotency not yet implemented/proven | Duplicate or lost annotations | Atomic local entity+outbox write and retry/ack tests | Before offline alpha |
| R-08 | Conflict resolution can silently discard note edits if base revisions are wrong | Data loss | Same-note dual-device conflict test; preserve both versions | Before sync alpha |
| R-09 | Google desktop PKCE-to-backend token exchange may have OAuth client/redirect constraints | Desktop Drive connection may fail or leak tokens | Loopback PKCE + `state` check wired in `@lector/platform-desktop` + `apps/desktop` ([ADR 0017](./adr/0017-phase9-electron-desktop.md)); live proof with real Google Desktop OAuth client + server `desktop-exchange` route pending | **OPEN — external** |
| R-10 | `drive.file` and Picker behavior for Lector-managed folders/files needs end-to-end proof | User files may be inaccessible after reconnect | Test create, select, read, update and revoke with narrow scope | Before Drive alpha |
| R-11 | Refresh token encryption key loss | Drive access and account disconnect/revocation may fail | Key backup/rotation/runbook; test recovery | Before Drive public alpha |
| R-12 | Free AI capacity is too small or volatile for public demand | AI feature frequently unavailable | Treat as best effort; cache safe definitions; enforce quotas; monitor | Before public alpha |
| R-13 | A model endpoint changes price or data policy | Surprise cost or privacy breach | Versioned allowlist, endpoint policy revalidation and fail-closed routing | Continuous; release blocker if unresolved endpoint |
| R-14 | OpenRouter free allowance changes | AI downtime or cost pressure | **Mitigated (superseded):** OpenRouter removed from runtime routing per [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md); stale `OPENROUTER_*` API env cleanup per [ADR 0016](./adr/0016-phase8-backups-alerts-alpha-gate.md) | Closed (design superseded) |
| R-15 | Global cache leaks contextual data | Cross-user privacy breach | Strict shared-cache classification (`shared_public` bare `define` only) & cross-user cache tests ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)) | Mitigated — keep tests green |
| R-16 | Serverless backup export cannot fit function package/runtime | Backup failure and missed RPO | In-repo Node AES-256-GCM + SHA-256 manifest + verify/restore CLI built ([ADR 0016](./adr/0016-phase8-backups-alerts-alpha-gate.md)); scheduled workflow deferred until R2 creds ready | **OPEN — external** (prove under live schedule) |
| R-17 | R2 free quota exceeded | Unexpected cost or backup storage failure | Retention caps, usage checks, alerts; deferred until R2 bucket & credentials provisioned ([ADR 0016](./adr/0016-phase8-backups-alerts-alpha-gate.md)) | **OPEN — external** |
| R-18 | RPO/RTO assumed rather than demonstrated | Data may be unrecoverable within target | Local drill tooling ready; **real Atlas isolated restore drill with measured RPO/RTO <= 24h not yet executed** ([public-alpha-checklist.md](./alpha/public-alpha-checklist.md)) | **OPEN — external (Release blocker)** |
| R-19 | Vercel Hobby terms restrict commercial use | Hosting-policy breach if product monetizes | Maintain non-commercial alpha; verify Vercel Hobby, Atlas M0, AI free-tier & Drive terms before launch ([public-alpha-checklist.md](./alpha/public-alpha-checklist.md)) | **OPEN — external** |
| R-20 | Three-OS desktop support expands testing/release burden | Desktop delays or inconsistent behavior | Linux Electron smoke + unsigned 3-OS build matrix in `.github/workflows/desktop.yml` ([ADR 0017](./adr/0017-phase9-electron-desktop.md)); physical 3-OS QA & OS version matrix pending | **OPEN — external** |
| R-21 | macOS/Windows signing and notarization may incur costs | Distribution friction and $0-budget conflict | Unsigned alpha artifacts flagged (`signingStatus: "unsigned_alpha"`, `forceCodeSigning: false`) per [ADR 0017](./adr/0017-phase9-electron-desktop.md); signing/notarization/auto-updater certs require budget | **OPEN — external** |
| R-22 | Linux safeStorage may fall back to `basic_text` | Credential exposure | **Mitigated:** `createDesktopCredentialStore` detects Linux `basic_text` and falls back to `session_only` in-memory storage with warning ([ADR 0017](./adr/0017-phase9-electron-desktop.md)); tested in `desktop-wiring.test.ts` | Mitigated — keep tests green |
| R-23 | Imported publications can exploit parsers/renderers | XSS, path traversal, resource exhaustion | Hardened pipeline, sandboxing, adversarial corpus and dependency updates | Public alpha blocker |
| R-24 | India-only policy and age policy may imply legal obligations not fully covered by UX | Compliance risk | Counsel review; minimal 18+ attestation and launch-policy wording ([public-alpha-checklist.md](./alpha/public-alpha-checklist.md)) | **OPEN — external** |
| R-25 | Data region and third-party processing choices may conflict with privacy/transfer requirements | Compliance risk | Map data flows and verify region/processor terms; legal review ([public-alpha-checklist.md](./alpha/public-alpha-checklist.md)) | **OPEN — external** |
| R-26 | Account deletion is difficult across database, Drive and backups | Incomplete deletion/false user promise | **Mitigated:** Resumable 7-step `deletion_jobs` state machine, hashed resume token & backup-retention disclosure ([ADR 0015](./adr/0015-phase7-export-discovery-deletion.md)); runbook [account-deletion-failure.md](./runbooks/account-deletion-failure.md) | Mitigated — verify prod execution |
| R-27 | AI response quality varies widely across free models | Inconsistent reading aid | Task-specific eval corpus and safe unavailable behavior | Before AI launch |
| R-28 | Local database/metadata strategy in Electron is not frozen | Platform divergence/rework | Prototype IndexedDB/OPFS versus alternative local persistence adapter | Before desktop sync implementation |

## 3. Open validation items grouped by domain

### Reader

- ~~Readium Web versus epub.js prototype and final choice.~~ Resolved: `foliate-js@1.0.1` accepted per [ADR 0009](./adr/0009-epub-engine-readium-web.md).
- Validate EPUB fixed-layout and scripted publication behavior.
- Choose conversion libraries for DOCX/RTF/FB2/MOBI/AZW3 after license/security/quality checks.
- Define Alpha format subset and capability matrix.
- Define annotation re-anchoring confidence/fallback UX.
- Decide whether internal text search is first-alpha capability for every format or a per-format capability.

### Data and sync

- Finalize collection schemas and indexes from API query patterns.
- Decide local metadata adapter for Electron.
- Define outbox receipt retention and tombstone lifetime.
- Define device registration/session semantics and behavior for lost devices.
- Confirm conflict retention and note revision history.

### Google integration

- Verify Web GIS flow and token verification.
- Prove desktop PKCE flow and callback handling.
- Verify Google Picker with `drive.file` for supported browser/desktop contexts.
- Decide backend-mediated versus short-lived direct binary transfer.
- Verify refresh token issuance, reconnect, expiry and revocation behavior.

### AI

- Re-verify free endpoints, pricing, training policy, retention policy and rate limits immediately before use.
- Establish model evaluation samples for definitions, explanations and translations.
- Decide initial per-user quotas and system-wide thresholds.
- Decide cache TTL and data retention windows.
- Validate provider output parsing and prompt-injection resistance.

### Operations

- Prove scheduled backup export within selected serverless limits.
- Confirm Atlas tier and export consistency behavior.
- Define backup retention within R2 free allowance and strict no-overage policy.
- Establish independent encryption-key recovery.
- Choose email sender and verify delivery.
- Establish incident response owner/runbooks.

### Legal and policy

- Review DPDP Act/Rules commencement applicable at actual launch date and data processing.
- Review Google OAuth consent screen/app verification.
- Review age attestation wording and adult-only alpha terms.
- Review India-only availability wording and any required operational controls.
- Review copyright/DRM policy and acceptable-use statement.
- Reassess non-commercial hosting terms before any monetization.

## 4. Assumptions to avoid

Do not assume:

- Every EPUB engine feature works identically in Chrome, Firefox, Safari and Electron.
- The listed formats are all fully supported in the first alpha.
- Every Drive file is accessible under `drive.file` without explicit selection/creation.
- Electron `safeStorage` provides secure persistence on every Linux configuration.
- OPFS can never be evicted or cleared.
- Service workers run continuously in the background.
- A backup existing in object storage proves that restoration works.
- A provider model named `:free` has permanent zero pricing or a no-training endpoint.
- A no-training policy means zero data retention.
- Vercel Hobby is suitable for commercial operation.
- India-first launch automatically requires or satisfies all hosting-location rules.
- A client timestamp is a reliable global ordering authority.

## 5. Release blockers

Public web alpha MUST NOT proceed while any of the following remains unresolved:

1. Critical authorization or cross-account isolation defect.
2. Critical file-import/parser security issue.
3. Data-loss defect in local persistence, outbox or sync conflict handling.
4. Backup and restoration drill not demonstrated.
5. RPO/RTO target not evidenced by a real restore test.
6. AI endpoint `disclosed_free_tier` policy (`disclosureWarning` + explicit per-request consent dialog; zero silent sends, zero full-book uploads, `tools: []`, no paid fallback) not enforced per [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md).
7. AI route can silently choose a paid model.
8. No clear account deletion/export behavior.
9. Required legal/privacy review not completed.
10. Any major product area lacks the usable vertical slice required by D-73.
