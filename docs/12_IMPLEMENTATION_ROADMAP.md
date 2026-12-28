# Lector — Implementation Roadmap

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Proposed dependency order; estimate intentionally omitted

## 1. Roadmap principles

- Build web first; defer shipping Electron until the shared reader and domain logic are stable.
- Establish architecture boundaries and tests early, but do not overengineer abstractions before a real use case.
- Deliver end-to-end vertical slices.
- Validate risky external integrations through short prototypes before building dependent product features.
- Preserve data and test migration/backup mechanisms before public alpha.
- Do not start all product areas in parallel. Sequence foundational dependencies.

## 2. Phase 0 — Repository and engineering foundation

Deliverables:
- pnpm workspace + Turborepo.
- React/Vite web shell.
- Hono API shell and Vercel deployment proof.
- Shared package boundaries and TypeScript configuration.
- Zod/OpenAPI contract generation.
- Vitest and Playwright baseline.
- CI pull-request workflow.
- Environment/secrets conventions.
- Architecture decision records for any newly chosen implementation library.

Exit criteria:
- Web app and API deploy to isolated preview.
- Domain package imports no infrastructure/framework package.
- Lint, types, unit tests and build run in CI.
- Preview secrets/data are isolated from production.

## 3. Phase 1 — Identity, user and persistence foundations

Deliverables:
- MongoDB Atlas connection and Mongoose repository adapter.
- User and external identity models.
- Google Identity Services web sign-in.
- Backend ID token verification and Lector session lifecycle.
- Secure cookie/CSRF implementation.
- User preferences, account state, and minimal 18+ attestation / alpha policy onboarding entry point.
- Versioned migration runner and migration history.
- Centralized authorization policy and ownership-scoped repository patterns.

Exit criteria:
- New/existing user login works.
- Identity subject mapping is stable.
- Cross-user access tests pass.
- Account logout and session revocation work.
- First migration runs repeatably on empty and seeded test databases.

## 4. Phase 2 — Library, files and reader engine validation

EPUB engine decision: `foliate-js@1.0.1` accepted per [ADR 0009](./adr/0009-epub-engine-readium-web.md) (superseding the initial Readium Web vs `epub.js` spike):
- Verify web and Electron renderer feasibility.
- Verify navigation, reflow, selection, anchors, themes and performance.
- Confirm licensing and dependency health.

Then implement Alpha-supported formats (**TXT, PDF, EPUB, HTML**); legacy converted formats (**DOCX, RTF, FB2, MOBI, AZW3**) are **Post-Alpha**:
- Book metadata and library APIs.
- Collections and statuses.
- TXT reader.
- PDF.js adapter.
- Chosen EPUB adapter.
- Common reader shell and capability contract.
- Safe HTML path.
- Format capability matrix and import validator.

Exit criteria:
- User can add and open supported Alpha formats.
- Reader restores progress.
- Reader corpus tests run in CI.
- Untrusted fixtures fail safely.

## 5. Phase 3 — Annotations, vocabulary and reading activity

Deliverables:
- Format-aware anchor schema.
- Highlights, notes and bookmarks.
- Centralized annotation review surface.
- Vocabulary entries and saved-term flow.
- Reading sessions, progress history and basic statistics.
- Goals and personalized home surfaces.

Exit criteria:
- Annotation survives reload and reopen.
- Location anchor round-trip works for supported engines.
- Activity metrics are based on actual recorded events.
- Library, reader and annotations form a usable vertical slice.

## 6. Phase 4 — Offline storage and synchronization

Deliverables:
- IndexedDB repository adapter.
- OPFS binary adapter and persistent-storage request.
- Download lifecycle with temporary files, validation and promotion.
- Durable outbox and local transaction semantics.
- Sync push/pull protocol, cursor and server idempotency.
- Field-aware conflict policy.
- User-visible pending/synced/conflict states.

Exit criteria:
- Offline note/highlight survives forced application close.
- Retry after lost acknowledgement does not duplicate.
- Multi-device independent annotations merge.
- Same-note conflict preserves both versions.
- Browser storage eviction does not delete metadata.

## 7. Phase 5 — Google Drive integration

Deliverables:
- Optional onboarding connection step.
- Drive OAuth credential lifecycle.
- `drive.file` scope and Google Picker.
- Lector-managed folder creation.
- Drive file registration/import.
- Full binary download lifecycle.
- Drive disconnect and revocation-pending behavior.
- Upload of eligible local files if product flow is included in initial scope.

Exit criteria:
- Picker-selected file is accessible; unrelated Drive files are not scanned.
- Book download is verified before marked offline.
- Refresh tokens never reach clients.
- Disconnect disables actions and retries remote revoke when needed.

## 8. Phase 6 — AI and contextual reading tools

Deliverables:
- Backend AI adapter abstraction.
- Direct Gemini → Mistral → Cloudflare Workers AI waterfall ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md); supersedes OpenRouter).
- Version-controlled verified free endpoint allowlist.
- Per-action consent UI and payload audit tests.
- Definition, explanation and translation tasks.
- Vocabulary save integration.
- Global safe cache and private contextual cache.
- Per-task quotas and aggregate provider limits.
- No paid fallback and graceful quota failure.

Exit criteria:
- Network tests prove only the intended selected text/context leaves the client.
- Only approved free endpoints are reachable.
- No contextual output crosses user boundaries.
- AI failure does not impair reading/library operations.

## 9. Phase 7 — Complete product vertical slices

Deliverables:
- Curated discovery and selected interests.
- Private ratings and reviews.
- Detailed activity/reading statistics.
- Reading goals and home personalization.
- Data export ZIP.
- Account deletion workflow.
- Data-management and privacy settings.

Exit criteria:
- Each major product area has a usable end-to-end path.
- Export contains required formats and excludes original commercial binaries by default.
- Deletion is resumable and Drive file deletion is separately confirmed.

## 10. Phase 8 — Reliability, backups and public web alpha

Deliverables:
- Encrypted scheduled backups.
- Backup verification and isolated restore test.
- Email alert delivery.
- Restore and incident runbooks.
- Performance baseline and acceptance targets.
- Security review of auth, file imports, authorization and AI routing.
- Final verification of public alpha onboarding/18+ attestation (introduced in Phase 1) and India-first launch policy handling.
- Product and technical documentation.

Exit criteria:
- All public-alpha gates in [11_TESTING_ACCEPTANCE.md](./11_TESTING_ACCEPTANCE.md) pass.
- RPO/RTO targets demonstrated by a recovery drill.
- No unresolved critical security/data-loss defects.
- Hosting and third-party provider terms reviewed for non-commercial alpha.

## 11. Phase 9 — Electron desktop release

Begin after shared web reader stability and offline protocol validation.

Deliverables:
- Electron main/preload/renderer integration.
- Dedicated library directory and import/copy pipeline.
- Main-process credential/session handling.
- System-browser OAuth + PKCE callback proof.
- Windows/macOS/Linux package matrix.
- Safe storage fallback for Linux.
- Desktop updater/signing strategy where included.
- Desktop-specific test corpus and smoke tests.

Exit criteria:
- Same core reader workflow as web for supported formats.
- Desktop local library works without Drive.
- No privileged Node APIs exposed to renderer.
- Supported OS packaging, file import and session lifecycle pass.

## 12. Later roadmap (not initial alpha)

- Advanced flashcards, spaced repetition, quizzes and mastery tracking.
- CBZ/comics reader.
- OCR for scanned PDFs.
- Additional book storage providers.
- Additional AI providers/models and optional paid capability only after explicit product decision.
- International expansion.
- Under-18 support after applicable safeguards/consent mechanisms are implemented and reviewed.
- Commercial plans after hosting, privacy, legal and billing architecture are revisited.

## 13. Dependency order and critical path

The critical path is:

`repo foundation → identity/session + data model → reader prototype → reader/library → annotations → local persistence/outbox → sync → Drive → AI → full vertical slices → backup/restore → web alpha → Electron`

Some work can proceed in parallel (design system, test corpus preparation, legal/privacy drafting, CI setup), but do not build dependent features on an unvalidated reader or sync abstraction.
