# ADR 0010: PDF.js Local Worker and DOMPurify Sandboxed HTML

- **Status**: Accepted
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-07`, `D-20`, `D-40`, `T-15`, `T-17`, `T-20`, `T-42`, `T-43`, `T-49`, `R-23`

## Context

Lector renders untrusted user-supplied PDF and HTML files in the browser (`docs/06_READER_ARCHITECTURE.md`, `docs/09_SECURITY_PRIVACY.md` §6). Loading external CDN workers introduces supply-chain, privacy, and offline reliability risks, while rendering untrusted HTML directly in the application DOM exposes session/UI state to XSS.

## Decision

1. **PDF rendering (`packages/reader-pdf`)**:
   - Use **`pdfjs-dist@^6.5.438`** (Apache-2.0; upstream engine requirement `node >=22.13.0 || >=24`).
   - Use the **display layer only** inside Lector's own UI shell (no unmodified PDF.js viewer iframe).
   - Bundle the worker **locally via Vite `?url` import** in `apps/web` (`pdfjs-dist/build/pdf.worker.min.mjs?url`) and inject it into `reader-pdf` via options — **zero external CDN worker**.
   - Set **`isEvalSupported: false`**; never auto-launch external links, embedded files, or PDF JavaScript actions.
   - Store annotation/location rects normalized to **`(0–1)`** page space accounting for rotation and crop boxes.
   - Expose explicit `textSelection: false` state for image-only/scanned PDFs (no OCR in Alpha).

2. **HTML rendering (`packages/reader-text`)**:
   - Sanitize all HTML with **`dompurify@^3.5.2`** (with `@types/dompurify@^3.2.0`).
   - Strip `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, inline `on*` event handlers, dangerous URL schemes (`javascript:`, `vbscript:`, unsafe `data:`), and unsafe CSS (`url(...)`, `expression`, `@import`).
   - Render sanitized markup exclusively inside **`<iframe sandbox="" srcdoc=...>`** (no `allow-scripts`, no `allow-same-origin`, no `allow-popups`) with a restrictive `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:;">`.
   - Intercept link clicks via an allowlisted scheme check only (no automatic navigation).

3. **TXT rendering (`packages/reader-text`)**:
   - Support UTF-8/BOM (with UTF-16LE/BE fallback), normalize CRLF/CR to LF, and use incremental chunked/windowed rendering for large files with char-offset + quote fallback anchors.

## Alternatives

- **CDN-hosted PDF.js worker**: Rejected. Violates offline/privacy posture and adds external runtime dependency.
- **Unmodified PDF.js viewer iframe**: Rejected. Conflicts with unified Lector reader chrome and capability contract.
- **Direct DOM injection (`dangerouslySetInnerHTML`) for HTML**: Rejected. Unacceptable XSS blast radius even with sanitization alone.

## Consequences

- Zero external network requests during PDF or HTML reading; strict defense-in-depth for untrusted markup.
- `pdfjs-dist@^6.5.438` requires Node `>=22.13.0 || >=24` in development and CI environments.
- Bundled worker adds a static asset to `apps/web/dist/`; verified by build and E2E checks.

## Revisit trigger

Revisit if PDF.js major upgrades change worker entry paths, if `node` engine constraints conflict with CI/runtime environments, or if HTML reading requires safe interactive features beyond static content.
