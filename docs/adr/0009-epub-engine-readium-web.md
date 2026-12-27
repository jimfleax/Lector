# ADR 0009: EPUB Engine — Readium Web + Safe `fflate` ZIP→RWPM Bridge

- **Status**: Provisional (pending `T2-10` executable corpus spike gate)
- **Date**: 2026-12-27
- **Linked D/T/R IDs**: `D-06`, `D-07`, `D-20`, `D-40`, `D-42`, `T-14`, `T-17`, `T-19`, `T-20`, `T-42`, `T-43`, `T-49`, `T-51`, `R-02`, `R-23`

## Context

Lector requires a maintained, BSD/MIT-compatible EPUB 2/3 rendering engine supporting reflowable pagination, scroll mode, per-book layout preferences (`T-19`), theme/font adjustments, TOC navigation, text selection, and engine-resilient anchors (`T-17`), while strictly isolating untrusted publication content (`T-42`, `R-23`).

Legacy `epubjs` (`0.3.93`) is unmaintained and historically pairs with vulnerable `jszip` versions (`<3.10.1`, CVE-2022-48285 Zip Slip, CVE-2021-23413 prototype pollution).

## Decision

Adopt **Readium Web** paired with a thin client-side **`fflate` safe ZIP→RWPM bridge**:

- **EPUB packages** (`packages/reader-epub`):
  - `@readium/navigator@^2.19.1` (BSD-3-Clause)
  - `@readium/shared@^2.11.0` (BSD-3-Clause)
  - `@readium/css@^2.0.5` (BSD-3-Clause)
  - `@readium/decorator@^1.4.6` (BSD-3-Clause)
  - `@readium/navigator-html-injectables@^2.11.3` (BSD-3-Clause)
- **ZIP archive library** (`packages/reader-core`): `fflate@^0.8.4` (MIT, zero dependencies).
- **Explicitly forbidden**: `jszip <3.10.1` and `epubjs` must not be added to the workspace.
- **Zero-server Web bridge**: No `@readium/streamer` package exists on npm; implement a minimal client-side ZIP→OPF→RWPM manifest + Blob URL bridge over validated `fflate` entries (`ReadableBinarySource`). All Blob URLs must be revoked on `close()`.
- **Sandbox & CSP gate (`T2-10` Step A)**: Before promoting this ADR to **Accepted**, run an executable prototype over `fixtures/corpus/` verifying navigation, TOC, EPUB2/EPUB3, fixed-layout respect, paginated/scroll parity, `@readium/css` themes/fonts/margins/line-height, selection + RWPM `Locator` + `{ exact, prefix, suffix }` quote fallback round-trip, baseline timing (`T-51`), and **iframe sandbox isolation** (never combine `allow-scripts` + `allow-same-origin` on an untrusted publication origin; never enable `allowScriptedContent` or `allow-popups`).
- **Desktop parity**: `ReadableBinarySource` preserves a clean seam for future Electron main-process `protocol.handle("epub", ...)` streaming without a local HTTP server or Node APIs in renderer.

## Alternatives

- **`epubjs`**: Rejected. Stale release cadence and transitive `jszip` security exposure.
- **`foliate-js` (`1.0.1`, MIT)**: Retained as **contingency** if `T2-10` reveals that `@readium/navigator-html-injectables` cannot satisfy strict sandbox/CSP isolation or creates unacceptable solo-dev velocity risk.

## Consequences

- Strong Readium Ecosystem alignment and RWPM `Locator` foundation for Phase 3 annotations/highlights.
- Additional transitive footprint (`@readium/speech`, `@readium/helpers`, `@readium/guided-navigation`); monitor bundle size and `pnpm audit`.
- ADR remains **Provisional** until `T2-10` records corpus spike evidence and exact iframe sandbox flags.

## Revisit trigger

Revisit immediately if the `T2-10` spike fails strict sandbox/CSP isolation without `allow-scripts` + `allow-same-origin`, fails adversarial XSS/EPUB corpus checks, or stalls on RWPM bridge complexity — escalate to evaluate `foliate-js`.
