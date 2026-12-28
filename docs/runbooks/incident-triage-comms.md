# Runbook: Incident Triage and User Communication

- **Owner:** Solo Operator / Platform Ops
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [Infra §7](../10_INFRASTRUCTURE_OPERATIONS.md), `T-46`, `T-47`, `T-55`, `R-23`
- **Scope:** Consistent severity classification, triage loop, and metadata-safe user communication for alpha incidents.

## 1. Severity Levels

| Level | Examples | Response Target |
| --- | --- | --- |
| **SEV-1 (Critical)** | Suspected data loss, cross-account auth/isolation bug, secret compromise, complete API outage, backup gap > 24h | Immediate stop/mitigate; notify affected users promptly |
| **SEV-2 (High)** | Degraded sync/Drive/export, failed migration blocking deploy, persistent DB errors | Same day; mitigate or roll back |
| **SEV-3 (Medium)** | All free-tier AI providers exhausted, isolated Drive provider errors, non-critical UI regression | Next maintenance window; monitor |
| **SEV-4 (Low)** | Minor UX issue, flaky test, doc drift | Track in backlog |

## 2. Triage Loop

1. **Confirm & contain:** Verify the alert signal using health endpoints and metadata-only logs. Stop the bleeding first (rollback, disable affected feature/allowlist entry, rotate leaked key).
2. **Protect user data:** Never run destructive resets or drop collections to clear an error. Freeze writes only if active corruption or cross-account leak is suspected.
3. **Link specialized runbook:**
   - Backup/restore: [backup-failure.md](./backup-failure.md), [restore-procedure.md](./restore-procedure.md), [lost-backup-key.md](./lost-backup-key.md)
   - Credentials/keys: [mongodb-credential-rotation.md](./mongodb-credential-rotation.md), [drive-token-keys.md](./drive-token-keys.md)
   - Drive/deletion: [drive-revocation-retry.md](./drive-revocation-retry.md), [account-deletion-failure.md](./account-deletion-failure.md)
   - AI: [ai-endpoint-policy-change.md](./ai-endpoint-policy-change.md), [ai-quota-exhausted.md](./ai-quota-exhausted.md)
   - DB/sync: [migration-failure.md](./migration-failure.md), [sync-backlog-conflicts.md](./sync-backlog-conflicts.md)
4. **Verify recovery:** Confirm readiness endpoint, critical user flows, and alert clears.
5. **Post-incident note:** Record UTC timeline, root cause, user impact (count/scope only), mitigation, and follow-up test/guardrail.

## 3. User Communication Template (No Secrets / No Internal Stack Traces)

```text
Subject: [Lector Alpha] <Brief issue summary> — <Investigating | Mitigated | Resolved>

Status: <Investigating | Mitigated | Resolved>
Impact: <What users may experience, e.g., AI lookups temporarily unavailable; offline reading unaffected>
Data safety: <Plain factual statement — e.g., Your books, highlights, and notes remain safe>
Workaround: <Steps users can take now, if any>
Next update: <When users will hear back>
```

## 4. Communication & Privacy Rules

- State only verified facts; never speculate about root cause or promise unverified timelines.
- Never include stack traces, internal URLs, secrets, database details, or another user's data.
- For confirmed security/privacy incidents, evaluate legal/regulatory notification obligations (`R-24`, `R-25`).
- Alert emails (`T-55` `AlertTransport`) remain metadata-only (`T-46`).
