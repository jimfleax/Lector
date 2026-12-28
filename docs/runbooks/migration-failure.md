# Runbook: Data Migration Failure

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [Infra §8](../10_INFRASTRUCTURE_OPERATIONS.md), `T-11`, `T-53`, `D-57`
- **Scope:** Recovering safely when a versioned MongoDB migration (`0001`–`0007` or newer) fails before or during deployment.

## 1. Pre-Deploy Rules (`T-53`)

- Confirm a recent verified backup exists before running any production migration.
- Run **backward-compatible** expand migrations **before** deploying new application code.
- Defer destructive contraction (dropping fields/collections/indexes) to a later release.
- Always test migrations against a local/staging MongoDB instance first.

## 2. Triage Steps

1. **Halt the production rollout** — do not deploy application code that depends on the failed migration.
2. Inspect migration runner output / error metadata:
   - Identify migration ID (e.g., `0007_phase7_indexes`), checksum mismatch, lock state, duplicate key error, or connectivity failure.
   - Verify whether any partial index or document change was already applied.
3. Classify root cause:
   - **Connectivity / timeout:** Transient Atlas issue or missing network access.
   - **Index build conflict / duplicate key:** Existing production documents violate a new unique constraint or index option mismatch.
   - **Checksum mismatch:** An already-applied migration file was edited after execution (never modify historical migration files in place — add a new migration ID instead).

## 3. Recovery Procedure

1. **Transient error:** Fix connectivity/timeout and re-run the idempotent migration runner.
2. **Duplicate key / data inconsistency:**
   - Do **not** blindly delete user data.
   - Inspect affected counts (metadata only), write a targeted backward-compatible cleanup script or migration, verify in staging, back up, then re-run.
3. **Index option mismatch:** Compare existing index spec vs migration definition. If safe, drop only the conflicting non-unique/stale index during a maintenance window and let the migration rebuild it.
4. **Checksum mismatch:** Revert the edit to the already-applied migration file and introduce a new sequential migration ID (`0008_...`).
5. **Catastrophic corruption:** Execute [restore-procedure.md](./restore-procedure.md) using the latest verified pre-migration backup.

## 4. Verification Before Resuming Rollout

- Confirm migration runner reports all migrations `0001`–`0007` (and latest) applied with matching checksums.
- Run API readiness check and smoke tests against the migrated database.
- Resume application deployment only after migration status is green.
