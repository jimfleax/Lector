# Lector Design Principles

A reference guide distilled from the redesigned **Split-Screen Sign-In** page and **Authenticated Homepage (`#/home`)**, establishing the visual, typographic, and interaction language for future Lector screens.

---

## 1. Visual Philosophy: Neo-Swiss Literary Minimalism

Lector pairs **classic bookish warmth** with **modern Neo-Swiss utility**:

- **Literature carries the voice** — serif typography (`EB Garamond`), clothbound book-monogram posters, and unhurried whitespace evoke a quiet reading desk rather than a productivity dashboard.
- **Swiss restraint carries the chrome** — geometric sans (`Geist Sans`), subtle tinted surfaces, generous corner radii, and zero decorative clutter keep the interface calm and scannable.
- **No ornamental icons for the brand** — the `Lector` wordmark in `#395fa2` (`#7aa0e0` in dark mode) acts as both brand signature and focal anchor.

---

## 2. Core Principles

### I. Hierarchy Over Chrome

Remove structural boxes, borders, and cards unless they serve a clear grouping purpose.

- On **Sign-In**, the card wrapper was removed completely so the headline, Google action, and inline legal note sit directly on open canvas opposite the calm reading video.
- On **Home**, the left sidebar, `Library` shelf container, and book rows rely on **subtle tonal shifts** (`--sidebar`, `--surface-soft`, `--surface-hover`) instead of hard borders or drop shadows.
- Prefer **scale, weight, italics, and color contrast** over divider lines.

### II. Typographic Pairing & Inversion

Two self-hosted typefaces do distinct jobs:

| Role                   | Font                                             | Usage                                                                                             |
| :--------------------- | :----------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| **Voice & Literature** | `EB Garamond` (`--font-display`, `--font-serif`) | Brand wordmark, hero greetings/prompts, book titles, clothbound poster monograms                  |
| **UI & Data**          | `Geist Sans` (`--font-sans`)                     | Navigation labels, buttons, search, metrics (`tabular-nums`), author subtitles, inline legal copy |

Key expressive conventions:

- **Dynamic hero hierarchy**: On Home, the time-aware greeting is understated (`clamp(1.25rem, 1.8vw, 1.5rem)`, muted ink) with only the user's first name set in _italic Lector blue_ (`var(--ns-accent)`). The actionable continuation prompt (`Continue reading *Book*?` or `Let’s call it a day with a book?`) is the larger display headline (`clamp(2rem, 3.3vw, 2.75rem)`).
- **Numeric alignment**: Percentages, streaks, and reading counts always use `tabular-nums` so numbers stay calm and aligned.

### III. Calm, Honest Content (Hide Noise)

Every visible element must earn its space.

- **Hide empty states that say nothing**: When no reading metrics exist, omit the metrics block entirely instead of rendering filler copy like _"Your shelf is ready."_
- **No duplicate navigation**: On Home, the `Library` header button with its hover-revealed tilted arrow already navigates to the Library—do not add a redundant `Open Library` button inside the empty state.
- **Keep marketing/internal labels out of UI**: Do not place explicit alpha, non-commercial, regional, or eligibility notices inside the sign-in or workspace header chrome.
- **Contextual honesty**: Metrics only display real tracked data (`pages read today`, `min read today`, `vocab collected` / `vocab collected today` when `> 10`, `books on the shelf`, `day streak`). Never fabricate placeholder numbers.

### IV. Breathable Spatial Rhythm

Generous whitespace is a feature, not wasted space.

- **Comfortable padding & gaps**:
  - Main workspace canvas: `px-6 py-8 sm:px-10 sm:py-10 lg:px-16 lg:py-12`
  - Home vertical cadence: `gap-12 sm:gap-14` between major bands
  - Library container: `rounded-[20px] p-6 sm:p-8` with `gap-5`
  - List rows: generous touch/click targets (`px-3.5 py-3.5`, `rounded-[14px]`, `gap-4`–`gap-6`)
- **Constrained reading width**: Authenticated views cap at `max-w-[1000px]` centered within the main canvas so lines stay readable on wide monitors.
- **Responsive by composition**: Two-column sign-in collapses cleanly on narrow viewports; the desktop sidebar becomes a slide-over `Sheet` drawer below `lg`; metrics reflow from a right-aligned vertical stack to a horizontal wrapped row on mobile.

### V. Tactile Literary Details

Small, disciplined visual cues make a digital library feel physical:

- **Clothbound typographic posters (`BookPoster`)**: Deterministic muted-palette book covers (`40×56px` on the shelf, `28×40px` thumbnails in curated suggestions) with serif monograms derived from significant title words. They create warm color variety while respecting strict zero-external-image privacy/CSP rules.
- **Proportional dotted progress (`DottedProgressBar`)**: Dot count scales logarithmically with `fileSizeBytes` (`10–28` dots) so books subtly communicate both _length_ and _completion_ at a glance.
- **Progressive affordances**: Actions like the tilted `ArrowUpRight` next to `Library` or the subtle arrow beside `Continue reading` reward focus/hover without shouting at rest.

### VI. Quiet, Purposeful Motion

Motion confirms spatial relationships and never distracts from reading:

- Root wrapped in `<MotionConfig reducedMotion="user">` (`motion/react`).
- Short, gentle cubic-bezier entrances (`[0.22, 1, 0.36, 1]`, ~`0.32–0.36s`, small `6–8px` y-offset).
- Ambient motion is deliberately slow and calm (e.g., the sign-in reading video plays at `0.5×` speed with an accessible pause/mute control).
- Scrollbars are locked during the typewriter splash screen so startup feels uninterrupted.

### VII. Privacy-First, Offline-Ready Foundations

Design decisions stay aligned with Lector's technical and privacy constraints:

- **Self-hosted fonts & local media**: `EB Garamond`, `Geist Sans`, and `/media/*` assets work offline and satisfy Electron/web CSP.
- **No third-party hotlinked covers** in curated suggestions (`DiscoverView` and Home's `Curated for you` strip render zero `<img>` tags).
- **Safe external links**: Outbound public-domain links validate `https://` and use `rel="noopener noreferrer"`.
- **Single-action authentication**: Minimal sign-in with inline `Terms of Service` and `Privacy Policy` links inside one quiet sentence.

---

## 3. Token Reference

From [apps/web/src/index.css](apps/web/src/index.css):

| Token                          | Light                 | Dark                     | Purpose                                                    |
| :----------------------------- | :-------------------- | :----------------------- | :--------------------------------------------------------- |
| `--background`                 | `#ffffff`             | `#0b101b`                | Primary canvas                                             |
| `--foreground`                 | `#182235`             | `#f1f5f9`                | Primary ink (deep slate-navy, softer than pure black)      |
| `--muted-foreground`           | `#526074`             | `#94a3b8`                | Secondary labels, greetings, metadata                      |
| `--ns-accent` / `--primary`    | `#395fa2`             | `#7aa0e0`                | Lector blue (wordmark, italic name, focus accents, arrows) |
| `--sidebar` / `--surface-soft` | `#f6f7f9`             | `#0f1624` / `#111827`    | Subtle borderless tinted containers                        |
| `--surface-hover`              | `#eceff4`             | `#182235`                | Interactive row hover tint                                 |
| `--sidebar-active`             | `#e9eef6`             | `#1a2538`                | Active nav destination background                          |
| `--dot-inactive`               | `rgba(24,34,53,0.14)` | `rgba(241,245,249,0.18)` | Unread progress dots                                       |
| `--border`                     | `rgba(24,34,53,0.08)` | `rgba(148,163,184,0.14)` | Hairline structural edge (used sparingly)                  |
| `--radius`                     | `1.25rem` (`20px`)    | `1.25rem` (`20px`)       | Primary container corner radius                            |

---

## 4. Do / Don't Checklist for New Screens

| Do                                                                                | Don't                                                          |
| :-------------------------------------------------------------------------------- | :------------------------------------------------------------- |
| Use `EB Garamond` for titles, prompts, and book identities                        | Use serif for dense UI labels, tables, or settings inputs      |
| Group sections with subtle tonal surfaces (`--surface-soft`) and generous spacing | Wrap every widget in bordered boxes or heavy drop shadows      |
| Omit empty metrics or redundant CTAs                                              | Render placeholder filler copy or duplicate navigation buttons |
| Cap list/home previews cleanly and link to full views                             | Dump unbounded lists onto calm entry screens                   |
| Use `BookPoster` monograms for books without local covers                         | Hotlink untrusted external cover `<img>` URLs                  |
| Keep blue (`--ns-accent`) as a deliberate accent                                  | Saturate entire headers or backgrounds with brand blue         |
| Test both light and dark themes with `reducedMotion="user"`                       | Hardcode colors that break `.dark` contrast                    |
