# Lector — Requirements Traceability Matrix

**Version:** 1.0  
**Date:** 27 December 2026

This matrix links major product requirements to architecture documents and acceptance tests. It is a starting point for issue/epic creation. Detailed test case IDs should be added as the test suite is implemented.

| Requirement area | Product decision(s) | Design specification | Primary verification |
|---|---|---|---|
| General-purpose reading ecosystem | D-01, D-02 | 01, 02, 03 | End-to-end user workflows across library, reader, learning and discovery |
| Web and desktop shared core | D-03, D-24, D-42 | 02, 03, 12 | Shared package tests; web first; desktop parity tests |
| Offline reading | D-04, D-25, D-26 | 02, 03, 07 | Offline reopen/download/import tests |
| Broad format support | D-07, D-43, D-49 | 01, 06, 11 | Versioned regression corpus and capability matrix |
| Managed desktop imports | D-08 | 06, 07, 09 | Import copy/validation/original preservation tests |
| Annotations | D-11, D-25 | 04, 06, 07 | Anchor round-trip and conflict tests |
| Personalized home/navigation | D-19, D-20 | 01, 05 | Home/library E2E tests |
| Collections/status | D-10, D-21 | 01, 04, 05 | Multi-collection membership tests |
| Reader controls | D-09, D-22, D-23 | 06 | Format-specific UI/capability tests |
| AI context and consent | D-16, D-35, D-37 | 08, 09 | Network payload and consent tests |
| Vocabulary learning | D-17, D-45 | 01, 04, 05, 08 | Save/edit/sync vocabulary tests |
| Recommendations and reviews | D-18, D-46, D-51 | 01, 04, 05 | Interests, curated suggestion and private-review tests |
| Google Drive organization | D-28, D-30, D-31 | 03, 05, 09 | `drive.file` Picker import and folder lifecycle tests |
| Cross-device sync | D-32, D-52, D-58 | 04, 07 | Multi-device and conflict E2E tests |
| AI provider independence/free cost | D-33, D-34, D-71 | 08 | Allowlist, no-training and no-paid-fallback tests |
| Google sign-in | D-36, D-62 | 05, 09 | ID token verification and session tests |
| Security and deletion | D-38, D-39 | 04, 05, 09 | Authorization, revocation and resumable deletion tests |
| Responsiveness | D-40, D-47 | 02, 06, 11 | Benchmark suite and Core Web Vitals |
| Minimal telemetry | D-41 | 09, 10 | Log redaction tests |
| Data export | D-53, D-59 | 04, 05, 09 | Export archive content/format verification |
| Adult-only alpha | D-54, D-60, D-61, D-64, D-68 | 01, 09, 14 | Minimal attestation/terms checks; legal review |
| India-first alpha | D-66, D-69, D-70 | 01, 10, 14 | Launch policy and data-region review |
| Non-commercial alpha | D-55 | 01, 10, 14 | Hosting terms review before launch |
| Quotas/rate limits | D-56 | 05, 08, 10 | Rate-limit and abuse tests |
| Backup and recovery | D-57, D-63, D-67, D-72 | 10, 11 | Automated backup integrity and timed restoration drill |
| Full vertical slices | D-44, D-50, D-73 | 01, 11, 12 | Release checklist across every major product area |
| Common reader experience | D-29 and T-14–T-20 | 06 | Visual/interaction consistency and format-specific controls |
| Offline storage and sync | T-21–T-27 | 07 | Durable outbox, retry, eviction and conflict suite |
| Authentication/Drive | T-28–T-33, T-41 | 03, 05, 09 | Web GIS, desktop PKCE, token custody and revocation tests |
| AI backend | T-34–T-40 | 08 | Consent, privacy, free route, cache isolation and quotas |
| Security operations | T-42–T-47 | 09, 10 | Parser, IPC, authorization, logging and alert drills |
| Engineering quality | T-48–T-55 | 10, 11, 12 | CI gates, migration tests, OS matrix and recovery drills |

## Requirement change handling

When an issue is created, attach the relevant decision/requirement IDs. When a requirement changes, update this matrix and the acceptance criteria. A feature is not complete solely because the UI exists; its full workflow and verification must be traceable here.
