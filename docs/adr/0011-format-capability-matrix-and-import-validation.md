# ADR 0011: Format Capability Matrix and Untrusted Import Validation Limits

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-03`, `D-07`, `D-09`, `D-20`, `D-21`, `D-22`, `D-24`, `D-40`, `D-43`, `T-13`, `T-18`, `T-42`, `T-43`, `T-49`, `R-03`, `R-04`, `R-23`

## Context

Lector must accurately communicate supported ebook formats and reader capabilities (`R-03`), defend against malformed or adversarial files before parsing (`T-43`, `R-23`), reject DRM-protected files cleanly (`R-04`), and avoid premature central object storage in Phase 2.

## Decision

### 1. Format support tiers

- **Alpha**: `epub`, `pdf`, `txt`, `html`
- **Post-Alpha**: `docx`, `rtf`, `fb2`, `mobi`, `azw3`
- **Deferred**: `cbz`

Runtime capabilities are declared in `packages/domain` and exposed by `packages/reader-core` so UI controls strictly reflect what the active format/document supports:

| Format | Reflowable | Pagination | Font Adjust | Theme Adjust | Text Selection | Zoom | TOC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `epub` | `true` (false if fixed-layout) | `true` | `true` | `true` | `true` | `false` | `true` |
| `pdf` | `false` | `true` | `false` | `true` | `true` (false if no text layer) | `true` | `true` (if outline) |
| `txt` | `true` | `false` | `true` | `true` | `true` | `false` | `false` |
| `html` | `true` | `false` | `true` | `true` | `true` | `false` | `false` |

### 2. Import validation limits (`packages/reader-core/src/import-validator.ts`)

Run before any engine `open()` or `POST /api/v1/books`:

- **Extension + magic-byte sniffing** (never trust MIME/extension alone): PDF `%PDF-`, EPUB ZIP `PK\x03\x04` + `mimetype` (`application/epub+zip`) + `META-INF/container.xml`, TXT valid decoded text without binary null-byte/executable signatures (`MZ`, `\x7fELF`, Mach-O), HTML tag/DOCTYPE sniff rejecting binary headers.
- **File size caps**: `50 MB` max raw/compressed for EPUB/PDF; `10 MB` max for TXT/HTML.
- **ZIP/EPUB archive caps** (`fflate`): `150 MB` max total uncompressed, `25 MB` max single entry, `2000` max entries, `100:1` max compression ratio (after `1 MB` threshold), `12` max path depth.
- **Path safety**: reject absolute paths (`/`, `C:\`), `..` segments, backslashes, control characters, case-insensitive duplicate normalized paths, and symlink mode bits.
- **XML safety**: reject `<!DOCTYPE` containing `<!ENTITY` or external DTDs (XXE / billion-laughs protection) prior to DOM parsing `container.xml`, OPF, NCX, or nav documents.
- **DRM check**: detect `META-INF/encryption.xml` (reject encrypted content entries; allow font obfuscation-only Adobe/IDPF URIs) and PDF `/Encrypt` dictionaries → return explicit `DRM_PROTECTED` error.

### 3. Fingerprinting and local-binary session map (no central object storage)

- Compute **SHA-256 hex digest** (`crypto.subtle.digest`) as `contentFingerprint`; never persist absolute local file paths in MongoDB.
- Phase 2 keeps imported `File` objects in an **in-memory `Map<bookPublicId, File>`** for the active browser session only. Page reload preserves metadata, preferences, and progress in MongoDB and prompts the user to re-select the local file.
- `DELETE /api/v1/books/:bookId` removes canonical metadata/prefs/memberships/progress only and never touches local files.

## Alternatives

- **Trusting file extensions / browser MIME types**: Rejected. Trivially bypassed by disguised executables or HTML payloads.
- **Uploading ebook binaries to central object storage in Phase 2**: Rejected. Out of Alpha scope, adds cost/privacy overhead, and delays reader engine proof.

## Consequences

- Adversarial zip-bombs, path traversal, XXE, DRM, and disguised binaries fail deterministically before parser execution.
- Reloading the browser tab requires re-selecting the local file until Phase 4 introduces OPFS/IndexedDB offline storage.

## Revisit trigger

Revisit when adding Post-Alpha format parsers (`docx`, `rtf`, `fb2`, `mobi`, `azw3`), enabling CBZ, tuning import size caps from real-world corpus telemetry, or implementing Phase 4 local offline binary storage.
