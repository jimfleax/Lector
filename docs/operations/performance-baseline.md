# Performance Baseline — Phase 8 (Local)

**Measured at:** `2026-12-28T04:02:25.446Z`
**Environment:** Node `v22.23.1`, `linux/x64`
**Script:** `pnpm exec tsx tooling/scripts/perf-baseline.ts` (zero external deps; gracefully marks `dist/` as `skipped` if unbuilt)

## 1. Bundle & Asset Sizes (Raw Bytes)

| Artifact | Status | Files | Raw Bytes | Notes |
| --- | --- | ---: | ---: | --- |
| `apps/web/dist` (total) | `measured` | 22 | 2,533,111 | Full built web output |
| `apps/web/dist` JS chunks | `measured` | 4 | 1,154,928 | Includes `index` (598.35 kB / 175.22 kB gzip), `pdf` (501.34 kB / 150.11 kB gzip), `epub` (29.59 kB / 11.07 kB gzip), `paginator` (25.66 kB / 8.36 kB gzip) |
| `apps/web/dist` CSS | `measured` | 0 | 0 | No standalone CSS emitted |
| `apps/web/dist` workers | `measured` | 1 | 1,271,915 | Local bundled `pdf.worker.min.mjs` (zero CDN, per ADR `0010`) |
| `apps/api/dist` (total) | `measured` | 224 | 1,372,076 | Includes `.d.ts`/maps/compiled output |
| `apps/api/dist` JS | `measured` | 56 | 674,263 | Server runtime JS |

> **Vite chunk observation:** `index` (598.35 kB) and `pdf` (501.34 kB) exceed Vite's default 500 kB minified chunk warning. Both are already split away from `epub` and `paginator`, with `pdf.worker.min` loaded locally. Consider further route-level dynamic splitting post-alpha if LCP regresses on low-end mobile devices.

## 2. Domain Micro-Benchmarks (1,000 Iterations Each)

Measured against real `config/ai-allowlist.json` and `config/discovery-catalog.json`:

| Benchmark | Iterations | Total (ms) | Avg (µs) |
| --- | ---: | ---: | ---: |
| `validateAiAllowlist` | 1,000 | 96.751 | 96.751 |
| `validateDiscoveryCatalog` | 1,000 | 63.457 | 63.457 |
| `escapeCsvCell` | 1,000 | 1.885 | 1.885 |
| `escapeHtml` | 1,000 | 3.342 | 3.342 |
| `rankDiscoverySuggestions` | 1,000 | 11.781 | 11.781 |

## 3. Mapping Against `docs/11_TESTING_ACCEPTANCE.md` §8

| §8 Category | Local Baseline Status | Post-Deploy / Live Prod Action |
| --- | --- | --- |
| Asset & bundle footprint | **Measured** (above) | Compare future builds in CI against `2,533,111` B web / `674,263` B API JS |
| Domain validation & export escaping | **Measured** (< 100 µs/op for config validation; < 4 µs/op for escaping) | Re-run on config growth |
| Discovery ranking | **Measured** (11.781 µs/op on current catalog) | Re-measure when catalog exceeds 100 entries |
| Cold/warm app startup & Core Web Vitals (LCP, INP, CLS) | **Not measured locally** | Measure against live Vercel deployment + representative low-end/modern devices |
| Book open to first readable content, EPUB reflow, PDF render latency | **Not measured locally** | Run Playwright/browser benchmark harness on small/medium/large EPUB, PDF, TXT/HTML fixtures |
| API TTFB & MongoDB Atlas latency | **Not measured locally** | Measure post-deploy against live Vercel API + Atlas M0/target cluster |
| Local persistence latency, sync backlog drain, backup/restore duration | **Not measured locally** | Measure on target browser IndexedDB and production restore rehearsal |
