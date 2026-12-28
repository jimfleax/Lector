# Runbook: Sync Backlog / Conflict Spike

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0012](../adr/0012-offline-storage-and-sync-protocol.md), [Infra §7](../10_INFRASTRUCTURE_OPERATIONS.md), `D-32`, `D-52`, `D-58`, `T-24`, `T-25`, `T-26`, `R-06`, `R-07`, `R-08`
- **Scope:** Investigating elevated offline outbox backlog, retry loops, old pending operations, or note-edit conflict spikes.

## 1. Alert Triggers

- Sustained rise in sync endpoint `4xx`/`5xx` error rates or latency.
- Growing sync backlog, unusually old pending operations, or repeated retry counts.
- Sudden spike in note/annotation conflict counts (`D-58`).

## 2. Triage Checklist

1. Inspect metadata-only sync metrics (never log annotation text, book titles, or note bodies):
   - Sync route status codes (`401`, `403`, `409`, `429`, `5xx`).
   - Database latency / Atlas connection pool errors.
   - Whether spike affects **one account** (client bug, clock skew, stale cursor, offline reconnect burst) or **many accounts** (API deploy regression, DB outage, schema mismatch).
2. Check recent deployments/migrations (`0004_sync_indexes`).
3. Verify idempotency receipt handling: duplicate retries with the same `operationId` must return ack without creating duplicate annotations (`T-26`, `R-07`).

## 3. Mitigation Steps

- **Atlas / API latency spike:** Confirm Atlas cluster health and check indexes on sync collections; pause non-essential scheduled tasks if competing for free-tier DB capacity.
- **Bad deploy / regression:** Roll back the API deployment if sync contract or cursor regression is confirmed. Keep backward-compatible migrations untouched (`T-53`).
- **Single-account retry loop:** Inspect error category for that opaque account ID; verify client is not sending malformed schema (`400`) repeatedly without backoff.
- **Genuine conflict spike (`D-58`):**
  - Confirm server preserves **both** versions of conflicting note edits — **never** auto-discard user text to clear a metric.
  - Check whether a client bug is sending stale base revisions.
  - Verify conflict UI lets affected users inspect and resolve both copies.

## 4. Verification & Follow-Up

- Confirm sync latency and error rates return to baseline.
- Confirm zero duplicate records and zero lost note edits (counts/metadata checks).
- Note client or protocol bugs for regression tests (`R-07`, `R-08`).
