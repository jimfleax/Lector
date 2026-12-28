# Runbook: MongoDB Credential Rotation

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0016](../adr/0016-phase8-backups-alerts-alpha-gate.md), [Infra §4](../10_INFRASTRUCTURE_OPERATIONS.md), `D-38`, `T-44`, `T-46`
- **Scope:** Rotating MongoDB Atlas database user passwords and connection strings with minimal downtime.

## 1. Pre-Checks

- Confirm current environment targets (`staging` / `production` — never reuse credentials across environments).
- Confirm Atlas admin access is protected with MFA.
- Keep current `MONGODB_URI` intact until the new user is verified live.

## 2. Zero-Downtime Dual-User Rotation

1. **Create a new database user** in MongoDB Atlas with **least-privilege** roles (read/write only to the target Lector database; avoid `atlasAdmin` for runtime API):
   - Generate a strong random password locally (no shell history, no git).
   - Store the new password in the independent secret vault with rotation date.
2. **Build the new `MONGODB_URI`** using the new user credentials and verify it connects cleanly to the target cluster from a trusted environment (never print the full URI to logs).
3. **Update deployment secrets:**
   - Update `MONGODB_URI` in Vercel project environment variables (production/preview separately).
   - Update `MONGODB_URI` in GitHub Actions / backup / migration runner secrets if used.
4. **Deploy / redeploy API** and verify:
   - Readiness health check succeeds.
   - Login, library read, and sync endpoints return expected status codes.
   - Zero authentication errors (`MongoServerError: Authentication failed`) in metadata logs.
5. **Run a backup/migration smoke check** using the new credentials (read-only status or dry check).
6. **Delete the old database user** in MongoDB Atlas only after all live instances and CI jobs have moved to the new user.
7. **Mark old credentials retired** in the secret vault.

## 3. Compromised Credential Response

If an Atlas password or `MONGODB_URI` is suspected exposed (e.g. git leak, screenshot, log):

1. Rotate immediately using the steps above (prioritize revoking the leaked user as soon as the replacement deploys).
2. Audit Atlas Network Access list (remove overly broad entries where feasible).
3. Review Atlas activity/audit logs available on your cluster tier for unexpected reads/writes.
4. Remove leaked value from git/ticket/chat history where possible (note: treat any committed secret as permanently compromised).
5. Notify stakeholders per [incident-triage-comms.md](./incident-triage-comms.md) if unauthorized access cannot be ruled out.

## 4. Secret Hygiene

- Never log, echo, or return `MONGODB_URI`, passwords, or connection strings.
- Never place MongoDB credentials in `VITE_*` variables or client bundles.
