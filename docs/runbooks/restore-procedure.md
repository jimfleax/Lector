# Runbook: Restore Procedure (`R-18`)

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [Infra §5.5](../10_INFRASTRUCTURE_OPERATIONS.md), `D-57`, `D-67`, `D-72`, `T-54`, `R-18`
- **Scope:** Restoring an encrypted Lector MongoDB backup into an isolated database for drills or disaster recovery.

## 1. Safety Preconditions

- Always restore into an **isolated target database** first (never overwrite production directly without a verified staging restore).
- Retrieve `BACKUP_ENCRYPTION_KEY` from the independent vault — use the **actual** key matching the manifest version, not a substitute.
- Ensure `BACKUP_ENCRYPTION_KEY` and `TARGET_MONGODB_URI` are injected via ephemeral environment variables, never shell history or git.

## 2. Step-by-Step Restore

1. **Select artifact:** Choose the latest verified backup object and its accompanying SHA-256 manifest. Record creation timestamp (determines `RPO` data age).
2. **Verify integrity before restore:**
   - Download encrypted archive and manifest.
   - Confirm file size and SHA-256 checksum match manifest.
   - Decrypt with AES-256-GCM and verify authentication tag passes.
   - Inspect manifest metadata: schema/migration version, source deployment ID, collection list.
3. **Start timer:** Record restore start UTC time to measure actual `RTO`.
4. **Restore into isolated DB:**
   - Run the Lector restore CLI (or `mongorestore` for matching MongoDB tools version) targeting the **isolated** database URI.
   - Confirm zero write errors and expected collection/index creation.
5. **Run migrations if needed:**
   - Apply any backward-compatible migrations newer than the backup's recorded schema version (`T-53`).
6. **Validate restored data:**
   - Check expected collections exist (`users`, `books`, `collections`, `annotations`, `vocabulary_entries`, `reading_progress`, `sync_state`, `drive_credentials`, `ai_cache`, `export_jobs`, `deletion_jobs`, etc.).
   - Verify indexes match current migrations `0001`–`0007`.
   - Compare representative document counts and owner-scoping invariants (metadata counts only; do not dump user content).
   - Run API health/readiness and critical-workflow smoke checks against the restored DB.
7. **Record evidence:** Stop timer and log: backup timestamp, restore elapsed time (`RTO`), data age (`RPO`), collection/index check result, and pass/fail status.
8. **Cleanup:** Destroy the isolated drill database and delete decrypted local temporary artifacts securely.

## 3. Cutover (Disaster Recovery Only)

1. Put API into maintenance / read-safe mode if needed to prevent split-brain writes.
2. Point production connection to the verified restored database (or execute controlled swap).
3. Verify `/health` readiness, login, library read, sync cursor, and Drive status.
4. Trigger a fresh encrypted backup immediately after cutover.
5. Communicate status per [incident-triage-comms.md](./incident-triage-comms.md).

## 4. Reminder on Book Binaries

Database restores recover metadata and user-generated reading data only. Book binaries live in users' Google Drive and local device storage (OPFS / desktop managed library).
