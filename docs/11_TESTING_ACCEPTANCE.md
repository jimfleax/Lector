# Lector — Testing Strategy and Acceptance Criteria

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Testing philosophy

Lector uses a layered testing strategy. The goal is not a vanity coverage percentage; the goal is to protect user trust in the workflows where failure is most damaging: account isolation, file safety, reading position, annotations, offline operation, synchronization, AI privacy, account deletion and backup recovery.

Test at the lowest layer that can prove a behavior, then add integration/end-to-end coverage for the boundaries where components interact.

## 2. Test layers

| Layer | Purpose | Typical tooling |
|---|---|---|
| Unit | Domain logic, pure transformations, validation and deterministic conflict rules | Vitest |
| Integration | Repository, ODM, service, storage adapter and provider adapter behavior | Vitest + isolated test DB/fakes |
| API contract | Zod validation, OpenAPI registration, error contracts and authorization | Hono test client + Vitest |
| Web E2E | Full workflows in browser | Playwright |
| Desktop integration/smoke | Electron main/preload/renderer and OS storage/session behavior | Electron test tooling + Playwright (TBD — select during Phase 9 implementation) |
| Regression corpus | Format parsing/rendering, navigation, selections and anchors | Versioned fixture corpus and automated assertions |
| Security | Dependency analysis, static checks, adversarial fixture tests and targeted manual review | TBD — select during implementation |
| Operational drills | Backups, restore, migration and incident workflows | Scripts and isolated infrastructure |

## 3. Unit test priorities

- Domain invariants for book/collection relationships.
- Progress normalization and last-progress-wins behavior.
- Format-aware location serialization and validation.
- Annotation revision/conflict decisions.
- Outbox state transitions and retry rules.
- Idempotency key generation/handling.
- AI cache-key generation and privacy classification.
- Quota accounting and no-paid-fallback policy.
- Account deletion state machine.
- Migration idempotency helpers.

## 4. Integration test priorities

- Mongoose repository ownership filtering.
- Unique constraints and duplicate handling.
- Mongoose lean/read models and schema validation.
- Transaction use only for defined multi-document invariants.
- Drive adapter token refresh, file access and revocation with mocked/controlled API responses.
- AI adapter route allowlist enforcement and provider failure classification.
- Local IndexedDB transaction: entity + outbox atomic write.
- OPFS/filesystem temporary download promotion and cleanup.
- Session creation, renewal, expiry and revocation.
- Data export and deletion workflow resumability.

Tests must use isolated databases/credentials. Never point CI at production data.

## 5. End-to-end critical workflows

### 5.1 Account and onboarding

- New user signs in with Google.
- Backend verifies ID token and creates Lector session.
- Minimal adult attestation and alpha policy are presented as applicable.
- User may skip Google Drive connection.
- User can connect Drive separately during onboarding or later in settings.

### 5.2 Library and reading

- User creates/opens a book record.
- Book opens in appropriate format engine.
- Reader restores position.
- Format-specific settings work.
- User can navigate and close/reopen without losing progress.

### 5.3 Annotation and vocabulary

- User selects text.
- Highlight/note/bookmark is created.
- Annotation survives restart.
- Vocabulary entry can be saved and edited.
- Annotation location is restored after reopening and after synchronization.

### 5.4 Offline-first

- User goes offline.
- User opens downloaded book and creates annotation.
- App restarts unexpectedly.
- Annotation remains locally visible and pending.
- Network returns.
- Operation syncs once.
- A lost acknowledgement/retry does not duplicate the item.

### 5.5 Conflict resolution

- Two devices make independent annotations offline; both synchronize.
- Two devices concurrently edit same note; both versions are preserved.
- User resolves conflict; new canonical version is created.
- Two devices update progress; server applies deterministic latest-progress policy.

### 5.6 Google Drive

- User explicitly connects Drive.
- Lector creates/ensures `Lector/Books/` folder.
- Picker allows selecting one file; unrelated Drive files are not scanned.
- Full file download verifies and becomes available offline.
- Drive disconnect blocks new operations immediately.
- Offline disconnect enters revocation-pending state and remote revocation retries when online.
- Local copies and Lector metadata remain intact.

### 5.7 AI

- User explicitly requests definition/explanation/translation.
- UI shows text/context before submission.
- Backend routes only to approved no-training free endpoint.
- Quota exhaustion produces correct unavailable message.
- Paid endpoint cannot be selected through fallback.
- Contextual result is not visible to another user through shared cache.

### 5.8 Export and deletion

- User requests ZIP export.
- Export includes JSON, CSV stats, Markdown/HTML notes and metadata.
- Original commercial binaries are excluded.
- User starts account deletion.
- Session and Drive authorization lifecycle are executed.
- Failure midway can resume without reactivating the account.
- Drive file deletion requires separate explicit confirmation.

## 6. Reader regression corpus

Maintain a versioned corpus with fixture metadata and known expected behavior. Include legal provenance/license information. Test valid, malformed, oversized and adversarial examples.

Minimum categories:

- EPUB2 and EPUB3.
- Reflowable and fixed-layout EPUB.
- Complex TOC, nested sections, footnotes, images, font embedding and unusual Unicode.
- PDF with text layer, scanned image-only pages, annotations, page rotation and large page count.
- TXT with UTF-8, BOM, UTF-16 where supported, unusual line endings and large files.
- HTML with unsafe scripts/events/URLs and external resources.
- DOCX/RTF/FB2/MOBI/AZW3 supported samples (**Post-Alpha**; Alpha formats are TXT/PDF/EPUB/HTML).
- ZIP/EPUB path traversal and archive bomb fixtures.
- Corrupted/truncated files.

Per-format assertions:
- Can parse/open or fail safely.
- Correct metadata/title/author extraction where available.
- Navigation works.
- Progress round-trip works.
- Selection/search capability matches declared matrix.
- Annotation anchors persist and restore where supported.
- Rendering and memory remain within benchmark limits.

Use public-domain, synthetic or explicitly licensed fixtures only. Visual regression tests must accommodate legitimate font/platform raster differences while detecting meaningful layout changes.

## 7. Desktop test matrix

Target Windows, macOS and Linux. CI should package/test on corresponding hosted or controlled runners. At least one manual test on each major desktop environment is required before initial desktop release.

Test:
- Installer/launch/uninstall.
- Managed directory creation and relocation.
- File import/copy/validation.
- Secure storage and session restore.
- Linux secure-storage backend detection, including `basic_text` behavior.
- OAuth system-browser callback flow.
- Update mechanism if included in the release.
- File associations and OS permission behavior where applicable.

Platform signing/notarization costs and developer account requirements must be tracked separately from monthly hosting cost.

## 8. Performance testing

Do not freeze arbitrary targets before measuring realistic workloads. Establish fixture profiles:

- Small EPUB, medium EPUB, large EPUB.
- PDF with moderate pages, large page count and high-resolution images.
- Large TXT/HTML.
- Typical annotation count and large annotation count.
- Small and large sync outbox batches.
- Low-end and representative modern devices.

Measure:
- Cold/warm app startup.
- Book open to first readable content.
- EPUB pagination/reflow time.
- PDF page render latency.
- Interaction/scroll responsiveness.
- Memory growth over a long reading session.
- Local persistence latency.
- Sync throughput and backlog drain.
- Backup and restore duration.

For web, use Core Web Vitals as reference signals (LCP, INP, CLS) but do not substitute them for reader benchmarks. After baseline measurement, document target percentiles, device/browser profile and workload. Regressions must be compared against the same controlled environment.

## 9. CI/CD gates

Pull-request gates:
- Formatting/lint.
- Type checking.
- Unit tests.
- Integration/API contract tests.
- Web/API build.
- Reader smoke tests on affected packages.
- Dependency/security checks.
- OpenAPI generation/validation.

Preview gates:
- Deploy preview with isolated data and credentials.
- Run critical Playwright workflows.
- Confirm no production secrets/data are used.

Production gates:
- Backup is recent and verified.
- Pre-deploy migrations are backward-compatible and pass verification.
- Deploy.
- Post-deploy health and critical smoke tests pass.
- Monitor errors and sync/Drive/AI/backup status.

## 10. Public alpha acceptance gates

All must pass:

### Product and workflow
- Every major product area has a usable end-to-end vertical slice.
- Web alpha is usable without requiring optional Drive connection.
- Core reading supports the declared Alpha format subset.
- Reading progress and annotations persist offline and synchronize.
- Vocabulary and essential AI workflows function under the selected privacy/cost policy.
- Library, collections, status, activity and initial discovery/review flows work.
- User export and account deletion workflows work.

### Security and privacy
- No unresolved critical/high-risk authorization defect.
- File import hardening tests pass.
- Electron boundary controls pass before desktop release.
- No secrets in client bundles or logs.
- AI provider policies verified.
- Consent UI and actual network payload match.

### Operations
- Automated backups run and verify.
- Isolated restoration drill passes.
- Demonstrated RPO <= 24 hours and RTO <= 24 hours under the tested procedure.
- Email critical alerts arrive.
- Migration/recovery runbooks exist.

### Quality
- Reader regression corpus passes for Alpha-supported formats.
- Performance targets are based on measured benchmarks and met on agreed reference devices.
- No unresolved critical data-loss, crash-loop or account isolation bugs.

## 11. Test data and privacy

- Synthetic accounts and test Drive files only in CI.
- Do not embed real user book content in logs or screenshots.
- Store only fixtures with verified provenance.
- Test AI providers with synthetic/public-domain content.
- Redact credentials in test reports and CI artifacts.
