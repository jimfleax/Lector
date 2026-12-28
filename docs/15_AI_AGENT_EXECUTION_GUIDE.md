# Lector — AI Agent Execution Guide

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Purpose

This guide tells an AI coding agent how to use the Lector PRD package safely and productively. It is intended for Claude Code, Codex, Antigravity, OpenCode and similar repository-aware agents. It is not a replacement for reviewing the repository, inspecting existing code or asking for approval when requirements genuinely conflict.

## 2. Source-of-truth hierarchy

When instructions conflict, apply this hierarchy:

1. Explicit, current product-owner instruction in the active task.
2. Confirmed product decisions D-01–D-73 (excluding D-12 and D-13, whose historical text is missing and tracked under [R-01](./14_RISKS_OPEN_ITEMS.md)) in [13_DECISION_LOG.md](./13_DECISION_LOG.md).
3. Technical decisions T-01–T-55 (confirmed; T-14 accepted as `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md)) in [13_DECISION_LOG.md](./13_DECISION_LOG.md).
4. Relevant specialist specification (reader, sync, AI, security, data, API, operations).
5. Technical PRD and system architecture.
6. Roadmap and implementation suggestions.
7. Agent assumptions or convenience preferences.

An agent MUST NOT silently override a confirmed decision because another library or architecture seems more fashionable.

D-12 and D-13 have missing historical text. Do not infer requirements from those IDs. Flag them for recovery if a task depends on them.

## 3. Mandatory workflow before coding

For each implementation task:

1. Read the relevant product and specialist documents.
2. Inspect the actual repository structure, existing package versions, scripts and patterns.
3. Identify the affected requirement and decision IDs.
4. Write a short implementation plan and list assumptions.
5. Identify data migrations, security implications and platform-specific effects.
6. Implement the smallest coherent vertical slice.
7. Add or update tests at the appropriate layers.
8. Run formatting, lint, type checks, unit/integration tests and relevant builds.
9. Review the diff for secrets, unbounded resource use, authorization gaps and unintended scope.
10. Report changed files, tests run, results, known limitations and follow-up work.

Do not claim tests passed if they were not executed. Do not hide skipped tests or environmental blockers.

## 4. Repository discovery rules

Before changing files:

- Inspect root package scripts and workspace configuration.
- Inspect existing ADRs/decision records.
- Map package dependencies and detect cycles.
- Read the current test conventions.
- Inspect current environment variable names, but never print secret values.
- Identify existing API and database conventions.
- Reuse working patterns when consistent with this specification; avoid gratuitous rewrites.

If the repository diverges from this PRD, classify the divergence:

- Intentional prior implementation.
- Incomplete implementation.
- Technical drift.
- PRD ambiguity.
- Changed external constraint.

Do not automatically delete or rewrite working functionality.

## 5. Architecture enforcement rules

- Domain packages cannot import Hono, Mongoose, Electron or browser APIs.
- React UI cannot call AI providers or MongoDB directly.
- All AI requests go through Hono.
- All external provider integrations sit behind adapters.
- Mongoose remains in persistence infrastructure.
- All protected database queries are ownership-scoped.
- Public IDs are opaque/UUID; do not expose ObjectId as permanent public contract.
- Local entity mutation and its outbox operation are committed atomically.
- All sync operations are idempotent.
- Format-specific annotation anchors remain typed; do not flatten them into one coordinate system.
- Imported books are untrusted. Never execute publication content in a privileged renderer.
- Electron renderer does not receive unrestricted Node or raw IPC access.
- Never add secrets to `VITE_` variables or browser bundles.

## 6. External dependency research

Before choosing/updating a library or provider:

- Read official documentation and release notes.
- Check active maintenance, supported runtime, license and vulnerability status.
- Check version compatibility with the current monorepo toolchain.
- Verify whether the feature works in browsers and Electron.
- Verify pricing, quota, retention and training policies for external AI services.
- Record the exact version/endpoint and date verified.
- Add an ADR when the decision affects architecture or stored data.

For the EPUB engine, `foliate-js@1.0.1` is accepted per [ADR 0009](./adr/0009-epub-engine-readium-web.md) and [06_READER_ARCHITECTURE.md](./06_READER_ARCHITECTURE.md).

## 7. Data and migration safety

- Never change a persisted schema without a migration plan.
- Pre-deployment migrations must be backward-compatible with the currently running application.
- Destructive field/collection removal belongs in a later contract release.
- Migrations must be versioned, resumable/idempotent where possible and verified.
- Do not rewrite production data using a one-off script without backup and rollback/forward-fix plan.
- Keep MongoDB models separate from domain models.
- Do not use multi-document transactions to compensate for poor document design; do use them when an invariant truly requires atomicity.

## 8. Offline and sync safety

- Save local user action before showing it as saved.
- For each mutation, generate stable operation ID once.
- Retry with same operation ID.
- Never generate a new operation ID merely because the response timed out.
- Server deduplicates operation receipts by owner and operation ID.
- Persist server cursor only after local application of pulled changes succeeds.
- Preserve tombstones long enough for offline devices.
- Concurrent note edits preserve both versions.
- A missing/evicted file must not delete its metadata or annotations.
- Account switching must not upload one user's queued data under another identity.

## 9. AI safety and cost rules

- Backend only; no provider keys in client.
- Explicit per-action consent; show exact text/context.
- Selected text is untrusted content, not system instructions.
- Do not send entire books or chapters by default.
- Only exact allowlisted free endpoints with verified no-training policy.
- No paid fallback; reject unknown/changed pricing.
- User and global quotas must both be enforced.
- Shared cache only for context-independent outputs.
- Contextual output is user-scoped or uncached.
- No prompt/response content in logs.
- Provider outage must not block reading.

## 10. Security review checklist for every task

Ask:

- Does this expose a new API route or privileged operation?
- Is user ownership verified server-side?
- Can an attacker change an ID to access another user?
- Is user input parsed, sanitized and bounded?
- Does this handle imported content or a URL/file path?
- Could this create XSS, path traversal, SSRF, command injection or unsafe deserialization?
- Does this touch credentials, tokens, cookies or secrets?
- Does the renderer gain a wider privilege than required?
- Could logs or telemetry contain private book content?
- Does AI transmit content without explicit consent?
- Does this make an external paid call?

If a material risk is present, add tests and document the mitigation before marking the task done.

## 11. Definition of done

A task is done only when:

- The requested workflow is implemented, not merely mocked.
- Acceptance criteria are mapped to tests or documented manual verification.
- Type/lint/build checks pass for affected packages.
- Existing behavior is not unintentionally broken.
- Error/loading/empty/offline states are handled.
- Authorization and privacy boundaries are verified.
- Relevant docs/contracts are updated.
- Database changes have a migration.
- No unresolved critical issue is hidden.
- Final report lists changed files, tests and limitations.

## 12. Prohibited agent behavior

- Do not invent product requirements to fill D-12/D-13.
- Do not broaden OAuth scopes for convenience.
- Do not introduce paid services or model endpoints without approval.
- Do not send book text to AI during background processing.
- Do not expose provider credentials in Vite/Electron renderer.
- Do not allow imported publication scripts unrestricted application access.
- Do not replace the modular monolith with microservices without approval.
- Do not introduce a dedicated queue until the documented need is demonstrated and the decision is reviewed.
- Do not skip backup/restore tests because the cloud provider claims backups are available.
- Do not mark an unsupported file format as supported solely because a parser opens one sample.

## 13. Agent task template

Use this template when preparing a substantial implementation task:

```text
Task:

Relevant product decisions:
Relevant technical decisions:
Relevant specifications:

Repository facts discovered:

Implementation plan:
1.
2.
3.

Data/API changes:
Security/privacy implications:
Platform impacts:
Migration/rollback approach:

Acceptance criteria:
- [ ]
- [ ]

Tests to run:
Known assumptions/open questions:

Do not change unrelated architecture or product scope.
```

## 14. Final implementation report template

```text
Implemented:

Requirement/decision IDs:

Files changed:

Data migrations:

Security/privacy review:

Tests executed:
- Command:
- Result:

Manual verification:

Known limitations:

Follow-up work:
```
