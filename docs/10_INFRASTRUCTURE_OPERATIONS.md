# Lector — Infrastructure and Operations

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Operating constraints

- Solo-developer-friendly operational footprint.
- Zero additional monthly infrastructure spend is the target for the initial non-commercial alpha.
- Reliability and data protection are not optional cost-saving areas.
- Free-tier limits and terms are external constraints and can change.
- Quota exhaustion must fail closed rather than produce surprise charges.

## 2. Initial deployment map

| Component | Initial target | Qualification |
|---|---|---|
| Web app | Vercel | Confirm Hobby eligibility and usage limits |
| Hono API | Vercel Functions | Keep operations within function time/memory limits |
| MongoDB | MongoDB Atlas | Verify chosen cluster tier, availability and export behavior |
| Book binaries | User's Google Drive and local devices | No central Lector book-object store in initial architecture |
| Backup objects | Cloudflare R2 or validated equivalent | Free tier is quota-limited; enforce storage/operation budget |
| Source control | GitHub | Keep CI secrets protected |
| CI | GitHub Actions | Matrix builds for web and supported desktop OS targets |
| Alerts | Email provider chosen after deliverability/quota evaluation | Do not include user content |

## 3. Vercel considerations

Current Vercel documentation lists Hobby resource limits and describes the Hobby plan as free. Current terms restrict Hobby use to personal or non-commercial use. A public free alpha may be compatible only while the actual use remains non-commercial and within terms. Reassess before sponsorship, subscriptions, paid features or commercial promotion.

References:
- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby)
- [Vercel Terms of Service](https://vercel.com/legal/terms)
- [Hono on Vercel](https://hono.dev/docs/getting-started/vercel)
- [Vercel limits](https://vercel.com/docs/limits)

Design constraints:

- API handlers should be short and bounded.
- Avoid in-memory state assumptions between function invocations.
- Long imports/exports should be chunked or converted to durable bounded tasks.
- Keep scheduled operations within documented runtime limits.
- Keep preview and production resources separate.
- Verify current schedule invocation limits and plan eligibility before implementing backup scheduling.

## 4. MongoDB Atlas

MongoDB Atlas is the selected metadata database. Choose a region based on availability, data transfer, reliability, regulatory suitability and affordability. India is preferred if suitable and affordable; do not assume every free cluster tier supports every region.

Atlas free/shared tiers may not include managed backup features available in paid tiers. The project therefore needs an independently tested export/restore strategy. Verify current tier and backup terms immediately before launch.

Potential export path:

- Versioned scheduled job or independently scheduled workflow.
- `mongodump` if the runtime supports the Database Tools binary and fits limits; otherwise a carefully specified application-level export implementation.
- Compression.
- Strong encryption before object upload.
- Checksum and manifest.
- Timestamped immutable object key.
- Retention cleanup after a verified newer backup.
- Restore into isolated environment and validate.

MongoDB documents `mongodump` as a binary export tool and `mongorestore` as its restoration counterpart. Compatibility with MongoDB version/feature compatibility version must be checked. References: [mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) and [mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/).

## 5. Backup design and recovery objectives

### 5.1 Target

- RPO: no more than 24 hours.
- RTO: no more than 24 hours.
- Backup/restore verification is mandatory before public alpha.

These are targets to prove, not promises derived from architecture alone.

### 5.2 Recommended operational schedule

A proposed schedule is at least every 12 hours, with alerting if no verified backup completes within the defined threshold. The exact schedule must be checked against hosting schedule quotas and function runtime. A once-daily job can miss the 24-hour RPO after one failed run; a twice-daily schedule provides recovery margin.

### 5.3 Backup contents

- All Lector-owned MongoDB collections required to reconstruct account and user-generated data.
- Collection/index metadata as supported by export tool.
- Migration/schema version manifest.
- Backup creation time and source deployment identifier.
- Checksum and encryption format/version metadata.

Do not include user ebook binaries from Google Drive or device-local imported books in the database backup.

### 5.4 Encryption and key recovery

- Encrypt backup before uploading to object storage.
- Store key material outside the backup bucket and outside the database.
- Maintain an offline recovery copy or another independently secured key-recovery mechanism.
- Test restore with the actual key, not a test-only substitute.
- If the encryption key is lost, the backup is not recoverable; this must be treated as a critical risk.

### 5.5 Integrity and restoration tests

Backup verification:
- Object exists and has expected size.
- Decryption/authentication check succeeds.
- Checksum matches.
- Manifest and schema version are readable.

Restoration verification:
- Restore into an isolated database.
- Verify expected collections and indexes.
- Check representative document counts and ownership invariants.
- Run application-level smoke tests against the restored database.
- Record measured elapsed time and data age.
- Destroy isolated test database after verification.

### 5.6 Zero-cost caveat

Cloudflare R2 currently documents a free monthly allowance (including 10 GB-month standard storage, 1 million Class A requests and 10 million Class B requests), with charges above included usage. Egress is documented as free. This does not mean R2 is unconditionally free at any scale.

Reference: [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/).

Enforce a retention budget and storage alerts. Do not assume that a free-tier quota automatically prevents overage charges. If the strict $0 budget is at risk, stop nonessential backup uploads safely and alert rather than silently exceed the budget. However, never allow prolonged backup failure without escalating the release/operations decision.

## 6. Scheduled jobs without a queue

No dedicated job queue is planned initially. Use bounded scheduled functions and durable task state for recurring work such as backups. Important tasks must record status, start time, completion time, attempt count and error category.

Do not use fire-and-forget work after an HTTP response for operations that must complete. If a task outgrows the serverless execution model, revisit the no-queue decision with evidence rather than disguising the problem as a longer request timeout.

## 7. Observability

### 7.1 Health checks

- Liveness: API process/function can execute.
- Readiness: required database dependency is reachable within a bounded timeout.
- Scheduled-task health: last attempted/last successful run, duration and result.

Health endpoints must not reveal credentials, environment values, internal network addresses or database connection strings.

### 7.2 Metrics

Collect operational metrics:

- Request counts, status and latency by route group.
- Database operation latency and connection errors.
- Sync queue backlog, oldest pending age, retry count and conflict count.
- Drive import/download failures and transfer duration.
- AI requests by task/model/status, latency and quota state (no prompt content).
- Backup age, backup duration, object size, verification status and restore-test duration.
- Browser/desktop crash/error rates where safely collected.

### 7.3 Logging

Structured metadata-only logs. Do not log book content, selected text, AI prompts/responses, tokens, cookies or raw credentials.

### 7.4 Email alerts

Critical alerts:
- No verified backup within the required window.
- Backup verification or restoration test failure.
- API outage or sustained error spike.
- Database connectivity/health failure.
- Unexpected usage/quota limit approaching.
- Storage limit approaching.
- Repeated sync failures or unusually old pending operations.
- Security signals requiring intervention.

Medium alerts:
- AI free quota exhaustion.
- Drive provider errors.
- Noncritical performance regression.

Choose a provider whose free tier, sending limits, deliverability and policy are verified. Provide a webhook/email adapter so the notification vendor can change without modifying domain logic.

## 8. Deployment pipeline

### Pull request

- Install using lockfile.
- Lint and format check.
- Type check.
- Unit tests.
- Integration/API contract tests.
- Build web and API.
- Security/dependency checks.
- Targeted reader corpus tests.
- Preview deployment with isolated preview database and credentials.
- End-to-end smoke tests.

### Production release

1. Confirm backup age and health.
2. Run only backward-compatible pre-deploy migrations.
3. Verify migration result.
4. Deploy application.
5. Run health and critical workflow smoke checks.
6. Observe error rates and sync/AI/Drive health.
7. Defer destructive schema contraction to a later release.

Production deployment should be protected. Preview environments must not touch production data.

## 9. Data region and privacy

Prefer an India region for MongoDB and processing where technically suitable and affordable. If not available on the chosen free tier, select a reliable region after considering applicable transfer rules, contractual terms, data processing and latency. India-first availability does not automatically mean every component must physically reside in India; legal review must determine actual requirements.

The backend may store account and reading data. Google Drive stores cloud book binaries. AI providers receive only explicitly submitted selected text/context under the no-training policy. Privacy notices must describe these data flows accurately.

## 10. Operational runbooks required before alpha

- Backup failure and recovery.
- Restore procedure.
- Lost backup encryption key response.
- MongoDB credential rotation.
- Google Drive token encryption key rotation.
- Google Drive revocation failure/retry.
- AI provider endpoint removed or policy changed.
- AI free quota exhausted.
- Data migration failure.
- Account deletion failure.
- Sync backlog/conflict spike.
- Incident triage and user communication.
