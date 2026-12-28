# 19 — Reader Experience Redesign PRD

**Status:** Ready for Implementation (Pending Review / Swarm Launch)
**Owner:** Lector Product & Frontend Engineering
**Created:** 2026-12-29
**Design Basis:** [DESIGN.md](../DESIGN.md) (Neo-Swiss Literary Minimalism)
**Related Docs:** `docs/06_READER_ARCHITECTURE.md`, `docs/09_SECURITY_PRIVACY.md`, `docs/11_TESTING_ACCEPTANCE.md`, `docs/13_DECISION_LOG.md`

---

## 1. Executive Summary

### Problem Statement
The current main reading screen (`apps/web/src/reader/ReaderShell.tsx`) stacks settings, pagination, full table of contents, AI actions, note forms, vocabulary forms, annotations, and book reviews vertically around `reader-surface` inside the workspace shell. It lacks a distraction-free Reader Mode, fullscreen reading, keyboard page navigation, customizable reading palettes, and programmatic Google Fonts discovery with local offline persistence.

### Proposed Solution
Replace the stacked reader layout with a **full-bleed, book-first Reading Studio** featuring:
1. **Minimal auto-dimming chrome** with popover-based controls (`Aa` Display & Theme, Font Picker, TOC drawer, Annotations drawer, AI actions on selection, Keyboard Shortcuts help).
2. **Configurable Reader Mode** (`R`) that hides the app sidebar, workspace top bar, and unpinned reader toolbars, with per-user pinning toggles (`Top bar`, `Bottom progress bar`, `Quick actions`).
3. **Fullscreen Mode** (`F`) using the standard Fullscreen API with graceful fallback when unsupported or denied.
4. **Full keyboard navigation & accessibility** (`ArrowLeft`/`ArrowRight`, `Space`/`Shift+Space`, `PageUp`/`PageDown`, `Home`/`End`, `R`, `F`, `T`, `A`, `B`, `[`/`]`, `?`, `Esc`, skip-to-content link, live announcements, focus trapping/restoration).
5. **6 calibrated reading themes** with exact canvas/text/UI/muted/accent tokens across both the reader chrome and embedded EPUB/HTML/TXT surfaces, backward-compatible with legacy `light`/`dark`/`sepia`/`system` preferences.
6. **Split-pane Google Fonts Picker popover** backed by the zero-key CORS-enabled **Fontsource v1 API** (`https://api.fontsource.org/v1/fonts`), live side-by-side preview, **IndexedDB `.woff2` persistence**, and `FontFace` registration across both the host document and EPUB/HTML iframes.

### Success Criteria (Measurable)
- **Chrome footprint:** Visible persistent chrome consumes **≤ 96px vertical height** in standard mode and **0px** in unpinned Reader Mode (`1280×720` viewport), giving **≥ 86%** vertical reading area in standard mode and **100%** in Reader Mode.
- **Font selection latency:** Font catalog search/filter updates locally in **≤ 50ms** (client-side over cached metadata); previously downloaded fonts load from IndexedDB in **≤ 100ms** with zero network requests when offline.
- **Accessibility:** **100%** of toolbar controls reachable by keyboard with visible focus rings, `aria-label` / `aria-pressed` semantics, and `aria-live="polite"` page/progress announcements; all 6 themes satisfy **≥ 8.7:1** body text contrast (exceeding WCAG AAA `7:1`).
- **Regression safety:** Existing reader contracts (`data-testid="reader-surface"`, EPUB/PDF/TXT/HTML engines, progress sync, annotations, vocabulary, AI consent flow, `BookReviewCard`) stay intact with zero new runtime errors, `biome check .` at 0/0/0, `typecheck`, `vitest`, `build`, and `check:boundaries` green.

---

## 2. User Experience & Functionality

### User Personas
- **Long-form fiction reader:** Wants warm, low-glare palettes (Warm Paper / Sepia Paper / Matte Charcoal / Night Amber), custom serif typography, hidden toolbars, and effortless Arrow-key page turns.
- **Technical / study reader:** Wants Crisp Daylight contrast, rapid TOC jumping (`T`), selection-anchored highlights/notes/vocabulary/AI lookups, and a pinned progress scrubber.
- **Low-vision / keyboard-first reader:** Needs high contrast (`Crisp Daylight` ~17.6:1), arbitrary font sizing & spacing, complete keyboard control without a mouse, and screen-reader announcements.

### Layout Concept (Wireframes)

**Standard Reading Mode (desktop `≥ 1024px`):**
```text
┌─────────────────────────────────────────────────────────────────────────┐
│ [← Library]   Book Title (EB Garamond, truncate)                        │
│                              [TOC] [Aa] [Font] [Annot] [Reader] [FS] [⋯]│  ← 48px translucent top bar
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│ ‹                     Book content (reader-surface)                   › │  ← subtle edge tap/hover zones
│                       Full-bleed canvas tinted to                       │     in paginated mode only
│                       selected reading theme                            │
│                                                                         │
├─────────────────────────────────────────────────────────────────────────┤
│ Ch. 3 · Page 14/280  ●━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  24%   [?][🔖]    │  ← 40px quiet bottom bar
└─────────────────────────────────────────────────────────────────────────┘
```
- **Left/right sidebars (`TOC`, `Annotations`, `Review`)** open as overlay `Sheet` drawers (never squeezing or reflowing the book unexpectedly unless user pins? No — overlay drawer keeps reading geometry calm and predictable).
- **Small controls (`Aa` Display/Theme, `Font` Split-Pane Picker, `More ⋯` Review/Info, `Shortcuts ?`)** open in Radix `Popover` / `Dialog` surfaces tinted with the active theme's **UI Surface** token.
- **Selection actions (`SelectionPopover` + AI actions)** appear cleanly near/below selection in one compact unified floating toolbar (highlights, Add Note, Save Word, Define, Explain, Translate, Summarize) instead of stacked `<fieldset>` bars above the book.

**Font Picker Popover (split left/right):**
```text
┌──────────────────────────────────┬──────────────────────────────────────┐
│ [ Search fonts...            ]   │  Selected: Literata                  │
│ [All] [Serif] [Sans] [Mono]      │  [Regular ▾] [Italic] [Preview sz]   │
│ ──────────────────────────────── │  ──────────────────────────────────  │
│ ● EB Garamond (Installed)        │  “It was a bright cold day in April, │
│ ○ Literata          [Cache ↓]    │   and the clocks were striking       │
│ ○ Lora                           │   thirteen. Winston Smith, his chin  │
│ ○ Merriweather                   │   nuzzled into his breast...”        │
│ ○ Newsreader                     │                                      │
│ ○ Source Serif 4                 │  The quick brown fox jumps over the  │
│   ...virtualized/windowed list   │  lazy dog. 0123456789                │
│                                  │                                      │
│                                  │  [Reset default]     [Apply & Save]  │
└──────────────────────────────────┴──────────────────────────────────────┘
```
- On narrow viewports (`< 640px`), the Font Picker adapts cleanly into a `Sheet` with stacked list/preview tabs so nothing overflows.

### Reading Theme Palette Specification

All 6 themes are first-class `ReaderTheme` values (replacing legacy hardcoded colors in reader chrome, EPUB iframe CSS, HTML engine, and TXT engine):

| ID | Label | Canvas (Page) | Body Text | UI Surface (Panels/Popovers) | Muted UI (Progress/Meta) | Accent | Approx. Contrast | Best Use Case |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `warm-paper` | Warm Paper *(default light)* | `#F7F4EE` | `#2D2B28` | `#EFECE4` | `#6B655D` | `#2E5E73` | ~12.9:1 | Everyday indoor daylight; cuts stark glare |
| `crisp-daylight` | Crisp Daylight | `#FFFFFF` | `#18181B` | `#F4F4F5` | `#52525B` | `#1D4ED8` | ~17.6:1 | Bright sunlight, technical reading, low vision |
| `sepia-paper` | Sepia Paper | `#F4ECD8` | `#433428` | `#EBE1C9` | `#6E5E4D` | `#7A4E2D` | ~10.1:1 | Long afternoon/evening fiction sessions |
| `soft-sage` | Soft Sage | `#E6EDE4` | `#243028` | `#DBE4D8` | `#526157` | `#2D5F4B` | ~11.6:1 | Extended desktop reading under cool LED lighting |
| `matte-charcoal` | Matte Charcoal *(default dark)* | `#1A1B1E` | `#CFCBC3` | `#23252A` | `#8F8B82` | `#7DA8C4` | ~10.6:1 | Dim rooms and night reading; avoids blooming |
| `night-amber` | Night Amber (OLED) | `#090909` | `#B8AA96` | `#141312` | `#82786B` | `#C48F5A` | ~8.7:1 | Pitch-dark rooms & OLED battery savings |

**Legacy compatibility mapping:**
- `"light"` → `"warm-paper"`
- `"dark"` → `"matte-charcoal"`
- `"sepia"` → `"sepia-paper"`
- `"system"` → resolves dynamically via `prefers-color-scheme: dark` to `"matte-charcoal"` or `"warm-paper"`.

### User Stories & Acceptance Criteria

1. **Decluttered layout & popovers**
   - *Story:* As a reader, I want settings, TOC, annotations, and reviews tucked into popovers/drawers so the book dominates the screen.
   - *AC:* Top bar contains Back, truncated serif title, TOC trigger, `Aa` display popover, `Font` picker trigger, Annotations toggle, Bookmark button, Reader Mode toggle, Fullscreen toggle, and `⋯` overflow (Review, Shortcuts, Download/File info). Zero inline stacked settings/TOC/AI blocks above `reader-surface`.

2. **Configurable Reader Mode (`R`)**
   - *Story:* As a reader, I want a one-click distraction-free mode that hides toolbars and app sidebars while letting me pin specific bars.
   - *AC:* Entering Reader Mode hides workspace sidebar + top nav and hides unpinned reader bars (`topBar`, `bottomBar`, `quickActions` pin toggles persisted in `localStorage` under `lector:reader-mode-prefs:v1`). A subtle hover/focus-revealed corner exit pill (plus `Esc` / `R`) always lets the user exit safely.

3. **Fullscreen Mode (`F`)**
   - *Story:* As a reader, I want true fullscreen reading.
   - *AC:* Calls `document.documentElement.requestFullscreen()` (or reader root ref) / `document.exitFullscreen()`, listens to `fullscreenchange`, updates `aria-pressed` & icon label, and hides/disables gracefully when Fullscreen API is unavailable or rejected (no unhandled promise rejection).

4. **Enhanced keyboard navigation & accessibility**
   - *Story:* As a keyboard or screen-reader user, I want fast, predictable shortcuts without hijacking text inputs.
   - *AC:* Global reader `keydown` handler ignores events originating in `input`, `textarea`, `select`, or `[contenteditable="true"]`, and ignores modifier combos (`Ctrl`/`Meta`/`Alt`) except `Shift+Space`.
     - `ArrowRight` / `PageDown` / `Space` → next page (paginated) or smooth scroll down (scroll mode)
     - `ArrowLeft` / `PageUp` / `Shift+Space` → previous page / scroll up
     - `Home` / `End` → start / end of book (if supported by engine)
     - `R` → toggle Reader Mode
     - `F` → toggle Fullscreen
     - `T` → toggle Table of Contents drawer
     - `A` → toggle Annotations drawer
     - `B` → bookmark current locator
     - `[` / `]` → decrease / increase font size by `1px` (clamped `10–40`)
     - `?` → open Keyboard Shortcuts dialog
     - `Esc` → close topmost open popover/drawer/dialog; otherwise exit Reader Mode
     - Includes visually hidden "Skip to book content" link, `aria-live="polite"` progress announcements (debounced so rapid flips don't spam), and focus-visible rings using the active theme's accent color.
   - *Suggested bonus accessibility enhancements (included as progressive toggles inside `Aa`):*
     - Reading measure / max line width slider (`52ch–85ch`)
     - Paragraph spacing / letter-spacing micro-controls
     - Dyslexia-friendly quick-filter preset in Font Picker (e.g. `Lexend`, `Atkinson Hyperlegible`, `OpenDyslexic` if in catalog)
     - Text alignment toggle (`Left` vs `Justify`)

5. **Google Fonts search, live preview & offline local persistence**
   - *Story:* As a reader, I want to search Google Fonts, preview any font live on real sample prose, and keep my chosen font cached locally so it works offline.
   - *AC:*
     - Catalog fetched from `https://api.fontsource.org/v1/fonts` (zero API key, CORS-enabled) and cached in IndexedDB (`lector-fonts-v1`, metadata TTL 7 days).
     - Split-pane popover: left side has debounced search input + category pills (`All`, `Serif`, `Sans-serif`, `Display`, `Handwriting`, `Monospace`) + "Downloaded" filter; right side shows live sample prose preview, weight/style selector, preview size toggle, and `Apply & Save` / `Reset default` actions.
     - Previewing a font dynamically loads the preview `.woff2` (regular + italic if available) via `FontFace` without blocking typing or mutating the active book until `Apply & Save` is clicked.
     - Applying a font persists its `.woff2` binary `Blob`(s) + metadata in IndexedDB, registers it in `document.fonts`, AND pushes the font into embedded EPUB/HTML iframes (via `contentDocument.fonts.add(...)` + `setStyles`).
     - Re-opening the app offline loads the persisted font directly from IndexedDB with zero network dependency.
     - Removing a cached font frees IndexedDB storage and falls back safely to default serif (`EB Garamond`).
     - When offline or fetch fails, displays calm inline status ("Offline — showing downloaded fonts") and never breaks reading.

6. **Personalized reading color themes**
   - *Story:* As a reader, I want to pick from 6 scientifically tuned reading themes that tint both the page and UI panels coherently.
   - *AC:* Clicking a theme swatch in the `Aa` popover immediately updates CSS custom properties scoped to the reader container (`--reader-canvas`, `--reader-ink`, `--reader-surface`, `--reader-muted`, `--reader-accent`) AND applies exact matching colors to EPUB iframe CSS, HTML reader container, TXT reader container, and PDF surrounding backdrop. Selected theme persists in `localStorage` and syncs with `ReaderPresentationSettings.theme`.

### Non-Goals
- No third-party CDN `<link>` tags added to `index.html` (all font binaries are fetched programmatically and cached in IndexedDB).
- No server-side font binary proxying or MongoDB storage of font files (browser-local per device).
- No PDF internal text-glyph re-rendering into custom fonts (PDFs keep embedded PDF fonts; theme backdrop + UI panels still adapt, and optional CSS invert/tint can remain out of scope for v1).
- No removal of existing `data-testid="reader-surface"`, annotation/vocab/AI contracts, or `BookReviewCard`.

---

## 3. Technical Specifications

### Architecture Overview

```mermaid
flowchart LR
  UI["ReaderShell.tsx"] --> TopBar["ReaderTopBar"]
  UI --> BottomBar["ReaderBottomBar"]
  UI --> DisplayPop["ReaderDisplayPopover (Aa)"]
  UI --> FontPop["FontPickerPopover"]
  UI --> Drawers["ReaderDrawers (TOC / Annotations / Review)"]
  UI --> Shortcuts["useReaderShortcuts + ShortcutsDialog"]
  UI --> Fullscreen["useFullscreen"]
  FontPop --> FontSvc["font-catalog-service.ts"]
  FontSvc --> IDB["IndexedDB: lector-fonts-v1"]
  FontSvc --> API["api.fontsource.org/v1/fonts + .woff2 CDN"]
  FontSvc --> Injector["FontFace -> document.fonts & iframe.contentDocument.fonts"]
  DisplayPop --> ThemeTokens["reader-themes.ts (6 palettes + legacy map)"]
  ThemeTokens --> Core["@lector/reader-core + epub/html/txt engines"]
```

### Data & Storage Contracts

1. **`packages/reader-core/src/contracts.ts`**
   - Extend `ReaderTheme`:
     ```ts
     export type ReaderTheme =
       | "warm-paper"
       | "crisp-daylight"
       | "sepia-paper"
       | "soft-sage"
       | "matte-charcoal"
       | "night-amber"
       | "light"
       | "dark"
       | "sepia"
       | "system";
     ```
   - Export canonical `READER_THEMES` palette map + `resolveReaderTheme(theme, prefersDark)` helper in `packages/reader-core/src/themes.ts` so `@lector/reader-epub`, `@lector/reader-text`, and `@lector/web` share one single source of truth (zero hex drift!).
   - Extend `ReaderPresentationSettings` with optional `measureCh?: number`, `letterSpacing?: number`, `textAlign?: "left" | "justify"`, `fontFamily?: string`.

2. **Browser Persistence (localStorage + IndexedDB)**
   - `localStorage["lector:reader-mode-prefs:v1"]`: `{ pinTopBar: boolean; pinBottomBar: boolean; pinQuickActions: boolean }`
   - `localStorage["lector:reader-theme:v1"]`: canonical theme ID (fallback to book/user preference)
   - `localStorage["lector:reader-font:v1"]`: `{ id: string; family: string; category: string } | null`
   - IndexedDB database `lector-fonts-v1`:
     - Store `catalog`: key `"fontsource-v1"`, value `{ fetchedAt: number; items: FontCatalogEntry[] }` (7-day TTL)
     - Store `binaries`: key `${fontId}:${weight}:${style}:${subset}`, value `{ blob: Blob; family: string; weight: string; style: string; byteLength: number; savedAt: number }`
   - **Font binary URL resolution:** From Fontsource entry metadata (`id`, `defSubset` preferring `"latin"`, `weights`, `styles`), fetch WOFF2 from `https://cdn.jsdelivr.net/fontsource/fonts/${id}@latest/${subset}-${weight}-${style}.woff2` (CORS `*`), falling back to Google Fonts CSS2 API parse only if needed. Verify `content-type` (`font/woff2` or `application/octet-stream`), enforce max single-file size guard (**≤ 4 MiB**), and reject non-HTTPS URLs.

3. **Security, Privacy & CSP**
   - **Desktop CSP (`apps/desktop/src/main/security.ts`):** Update `buildDesktopCspHeader()` to add:
     - `font-src 'self' data: blob:`
     - Allowlist `https://api.fontsource.org` and `https://cdn.jsdelivr.net` in `connect-src` (keeping `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` untouched).
   - **Safe font-family CSS quoting:** Escape/validate `family` strictly against `/^[A-Za-z0-9 _-]+$/` (max 80 chars) before injecting into `setStyles` CSS strings or inline styles — prevents CSS injection in EPUB/HTML iframes.
   - **Privacy:** Zero user/book data is sent when fetching fonts; font catalog and `.woff2` fetches carry zero cookies (`credentials: "omit"`).
   - **Zero `<img>` or tracking scripts:** Font previews render real typography in DOM nodes.

4. **EPUB / HTML / TXT Engine Updates**
   - `packages/reader-epub/src/epub-engine.ts`: use `resolveReaderTheme` for iframe `body` CSS; expose `registerFontFace(family, blob, descriptors)` / forward active custom font into `foliateView` iframe `contentDocument.fonts`; preserve `setStyles` safe escaping; handle `ArrowLeft`/`ArrowRight` forwarding from inside same-origin/srcdoc iframe `keydown` if foliate captures focus.
   - `packages/reader-text/src/txt-engine.ts` and `html-engine.ts`: use `resolveReaderTheme` + safe `fontFamily`, `measureCh`, `letterSpacing`, `textAlign` application.

5. **Component Breakdown (`apps/web/src/reader/`)**
   - `reader-themes.ts` — CSS variable builder wrapping `@lector/reader-core` `READER_THEMES`
   - `font-catalog-service.ts` — Fontsource fetch, 7-day IDB metadata cache, `.woff2` blob download/cache/evict, `FontFace` loader + CSS escaping
   - `useReaderFonts.ts` — React hook for search, category/installed filters, preview loading state, apply/reset/remove, offline handling
   - `useReaderPreferences.ts` — React hook for Reader Mode pin toggles, theme persistence, typography settings
   - `useReaderShortcuts.ts` — Accessible keyboard binding hook + input-target guard + iframe keydown forwarding
   - `useFullscreen.ts` — Fullscreen API hook w/ graceful unsupported fallback
   - `FontPickerPopover.tsx` — Split-pane popover (desktop) / `Sheet` (mobile) with search, filters, live sample preview, apply/reset/delete
   - `ReaderDisplayPopover.tsx` — `Aa` popover with 6 visual theme swatches + contrast labels, font size/line height/margins/measure sliders, layout toggle, text align, PDF zoom (capability-gated)
   - `ReaderTopBar.tsx` — Minimal 48px translucent bar (`Back`, title, `TOC`, `Aa`, `Font`, `Annotations`, `Bookmark`, `Reader Mode`, `Fullscreen`, `More ⋯`)
   - `ReaderBottomBar.tsx` — Quiet 40px scrubber/progress bar (`Previous`/`Next`, progress bar, chapter/percent `tabular-nums`, `Shortcuts ?`)
   - `ReaderShortcutsDialog.tsx` — Clean modal listing all keybindings
   - `ReaderShell.tsx` — Orchestrates layout, Reader Mode state, pin preferences, fullscreen wrapper, overlay `Sheet` drawers (`TOC`, `Annotations`, `Review`), unified floating selection/AI popover, and isolated `data-testid="reader-surface"`.

---

## 4. Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **Iframe focus swallows Arrow keys in EPUB** | Attach `keydown` listener on both window AND active EPUB iframe `contentDocument` (via engine event hook or ref observer). |
| **Large/corrupt font downloads bloat IndexedDB** | Cap single `.woff2` at 4 MiB, download only `latin` regular (plus italic on apply), show per-font byte size & Delete action in Font Picker. |
| **Offline font catalog unavailable** | Serve cached IDB catalog; if never cached, show installed fonts + bundled `EB Garamond` / `Geist Sans` with calm offline status. |
| **CSS injection via font family name** | Strict regex allowlist (`/^[A-Za-z0-9 _-]+$/`) and safe JSON/CSS quoting helper. |
| **Breaking existing reader/E2E tests** | Keep `data-testid="reader-surface"`, `aria-label` contracts (`Reader: <title>`, `Pagination`, `Table of contents`, `Reader settings`, `AI actions`, `Add note`, `Re-select local book file`), and capability-gated control visibility. |
| **Desktop Electron CSP blocking fonts** | Update `buildDesktopCspHeader()` explicitly in its own scoped branch + update `security.test.ts`. |

---

## 5. Swarm Execution Plan (Zero-Collision Branches)

| Wave | Branch | Owned Paths | Scope |
| :--- | :--- | :--- | :--- |
| **W1** | `feat/reader-core-themes` | `packages/reader-core/src/{contracts,themes,index}.ts`, `packages/reader-epub/src/epub-engine.ts`, `packages/reader-text/src/{txt,html}-engine.ts`, `apps/desktop/src/main/{security,security.test}.ts` + engine tests | 6 theme palettes, legacy mapping, `measureCh`/`letterSpacing`/`textAlign`, safe CSS font helper, iframe `FontFace` hook, Desktop CSP update. |
| **W2 (par)** | `feat/reader-font-picker` | `apps/web/src/reader/{font-catalog-service,useReaderFonts,FontPickerPopover}.ts/.tsx` + `font-picker.test.ts` | Fontsource v1 catalog, IDB cache (`lector-fonts-v1`), `.woff2` blob storage, `FontFace` loader, split-pane preview popover / mobile `Sheet`. |
| **W2 (par)** | `feat/reader-chrome-controls` | `apps/web/src/reader/{reader-themes,useReaderPreferences,useReaderShortcuts,useFullscreen,ReaderTopBar,ReaderBottomBar,ReaderDisplayPopover,ReaderShortcutsDialog}.ts/.tsx` + tests | 6-theme CSS var applier, `Aa` popover, top/bottom bars, Reader Mode pin prefs, Fullscreen hook, keyboard shortcuts + dialog. |
| **W3** | `feat/reader-shell-v2` | `apps/web/src/reader/{ReaderShell,ReaderSettingsPanel}.tsx`, `apps/web/src/reader/reader-controller.test.ts`, `e2e/library-reader.spec.ts` | Wire full Reader Studio layout, Reader Mode hiding app shell (coordinated w/ minimal prop/class hook in `App.tsx` if needed), overlay `Sheet` drawers, unified selection toolbar, E2E selector updates. |

**Every wave completion gate:** `npx biome check .` (0/0/0), `pnpm --filter @lector/web typecheck`, targeted + full `vitest` suites, `pnpm --filter @lector/web build`, `pnpm check:boundaries`.
