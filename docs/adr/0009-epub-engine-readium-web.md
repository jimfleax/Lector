# ADR 0009: EPUB Engine — `foliate-js` + Validated `fflate` Loader + DOMPurify XHTML Sanitization

- **Status**: Accepted (pivoted from Readium Web to `foliate-js@1.0.1` after `T2-10` Step A spike)
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-07`, `D-20`, `D-40`, `D-42`, `T-14`, `T-17`, `T-19`, `T-20`, `T-42`, `T-43`, `T-49`, `T-51`, `R-02`, `R-23`

## Context

Lector requires a maintained, MIT/BSD-compatible EPUB 2/3 rendering engine supporting reflowable pagination, scroll mode, per-book layout preferences (`T-19`), theme/font adjustments, TOC navigation, text selection, and engine-resilient anchors (`T-17`), while strictly isolating untrusted publication content (`T-42`, `R-23`).

Legacy `epubjs` (`0.3.93`) is unmaintained and historically pairs with vulnerable `jszip` versions (`<3.10.1`, CVE-2022-48285 Zip Slip, CVE-2021-23413 prototype pollution).

The initial candidate (Readium Web, `@readium/navigator@2.19.1`) failed the `T2-10` Step A sandbox/CSP gate and compatibility checks (recorded below).

## Decision

Adopt **`foliate-js@1.0.1`** (MIT) paired with a validated **`fflate` archive loader** and **mandatory DOMPurify XHTML pre-sanitization**:

- **EPUB packages** (`packages/reader-epub`):
  - `foliate-js@1.0.1` (MIT, 366.8 KB unpacked, 1 runtime dep: `construct-style-sheets-polyfill@^3.1.0`)
  - `fflate@^0.8.4` (MIT, zero dependencies) — used to extract entries from archives already validated by `@lector/reader-core` `validateImportFile`
  - `dompurify@^3.5.2` (MPL-2.0/Apache-2.0) + dev `@types/dompurify@^3.2.0` (MIT)
- **Explicitly forbidden**: `jszip <3.10.1`, `epubjs`, and `@readium/*` must not be added to the workspace.
- **Pluggable safe loader (`zip-loader.ts`)**: Bypass `foliate-js`'s bundled `vendor/zip.js`. Run `@lector/reader-core` `validateImportFile` *before* inflating any archive entries. Pre-sanitize every XHTML/HTML/SVG spine item with DOMPurify (or deterministic headless sanitizer in Node tests without `window`), stripping `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, inline `on*` handlers, `javascript:`/`vbscript:`/`data:` URLs, and external resource URLs. Track and revoke all Blob URLs on `close()`.
- **Iframe CSP**: Inject `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:;">` into every sanitized spine document. Keep `allowScript = false` in `foliate-js` so external JS manifest entries are dropped.
- **Documented WebKit sandbox exception**: `foliate-js` sets `sandbox="allow-same-origin allow-scripts"` in `paginator.js:234` and `fixed-layout.js:87` to work around WebKit bug 218086 (event dispatch inside sandboxed iframes) and to read `iframe.contentDocument`. Because:
  1. `foliate-js` injects **zero scripts** into spine frames (unlike Readium Web),
  2. every spine document is **pre-sanitized** via DOMPurify before rendering,
  3. `script-src 'none'` is enforced inside every spine document, and
  4. `allowScript = false` drops all JS manifest items,
  no untrusted publication script can execute.
- **Desktop parity**: `ReadableBinarySource` preserves a clean seam for future Electron main-process `protocol.handle("epub", ...)` streaming without a local HTTP server or Node APIs in renderer.

## T2-10 Step A Rejection Evidence — Readium Web (`@readium/navigator@2.19.1`)

Readium Web failed the `T2-10` Step A gate for the following concrete reasons:

- **Hardcoded unsafe sandbox (no config override)**:
  - `FrameManager.ts:34` (reflowable): `this.frame.sandbox.value = "allow-same-origin allow-scripts";`
  - `FXLFrameManager.ts:48` (fixed-layout): `this.frame.sandbox.value = "allow-same-origin allow-scripts";`
  - `FrameManager.ts:69-78`: calls `contentWindow!.location.replace(this.source)` and mounts `new Loader(wnd, modules)` directly onto the iframe `Window` — cannot drop either flag.
- **Permissive injected CSP (`FrameBlobBuilder.ts:48-56`)**:
  - Injects `script-src ${d} blob: 'unsafe-inline'; style-src ${d} blob: 'unsafe-inline'` into same-origin `blob:` URLs.
- **Footprint & Node engine mismatch**:
  - ~5.2 MB direct / ~11 MB total unpacked across 8 `@readium/*` packages (`guided-navigation` 4.4M, `navigator` 2.3M, `shared` 1.6M, `speech` 1.1M, `navigator-html-injectables` 1004K).
  - `@readium/navigator@2.19.1` declares `"engines": { "node": ">=24" }` (repo runs Node 22.23.1).

## `foliate-js@1.0.1` Spike Measurements (2026-12-27)

- **License / size**: MIT, 366.8 KB unpacked (36 files), 1 runtime dep (`construct-style-sheets-polyfill@^3.1.0`).
- **Node compatibility**: No `engines` restriction; works on Node 22.23.1.
- **API coverage**: EPUB2 (NCX) & EPUB3 (`nav.xhtml`), fixed-layout (`fixed-layout.js`), paginated & scroll (`paginator.js`), SVG highlights (`overlayer.js`), full CFI (`epubcfi.js`), `search.js`.
- **CSP**: `reader.html:5` uses `script-src 'self'` (zero `'unsafe-inline'`, zero `blob:`). Tightened to `script-src 'none'` inside Lector's pre-sanitized spine documents.
- **TypeScript**: No bundled `.d.ts`; covered by minimal ambient facade `packages/reader-epub/src/foliate-types.d.ts`.

## Alternatives

- **Readium Web (`@readium/navigator@2.19.1`)**: Rejected due to hardcoded `allow-same-origin allow-scripts` + `'unsafe-inline' blob:` CSP, injected spine scripts, Node `>=24` requirement, and ~11 MB footprint.
- **`epubjs` (`0.3.93`)**: Rejected. Unmaintained and transitive `jszip` security exposure.
- **Custom `fflate` + DOMPurify + `<iframe sandbox="" srcdoc=...>`**: Achieves literal empty `sandbox=""` without the WebKit exception, retained as fallback if WebKit or future security audits disallow `foliate-js`'s `allow-same-origin allow-scripts`. Tradeoff is higher maintenance for pagination, FXL, and CFI.

## Consequences

- ~97% smaller unpacked footprint (367 KB vs ~11 MB) and zero Node `>=24` lock.
- Mandatory pre-sanitization in `zip-loader.ts` + `script-src 'none'` CSP keeps publication scripts non-executable.
- Revisit immediately if a browser/security audit finds a bypass past DOMPurify + `script-src 'none'` or if `foliate-js` becomes unmaintained.
