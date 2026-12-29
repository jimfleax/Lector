<div align="center">

<img src="./apps/web/public/favicon.svg" alt="Lector" width="64" height="64" />

# Lector

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://readme-typing-svg.demolab.com?font=EB+Garamond&weight=500&size=21&duration=3200&pause=1400&color=7AA0E0&center=true&vCenter=true&width=520&height=36&lines=A+calm%2C+cross-platform+ebook+reader.;EPUB+%C2%B7+PDF+%C2%B7+TXT+%C2%B7+HTML+%E2%80%94+offline-first.;Highlights%2C+vocabulary%2C+and+quiet+focus." />
  <source media="(prefers-color-scheme: light)" srcset="https://readme-typing-svg.demolab.com?font=EB+Garamond&weight=500&size=21&duration=3200&pause=1400&color=395FA2&center=true&vCenter=true&width=520&height=36&lines=A+calm%2C+cross-platform+ebook+reader.;EPUB+%C2%B7+PDF+%C2%B7+TXT+%C2%B7+HTML+%E2%80%94+offline-first.;Highlights%2C+vocabulary%2C+and+quiet+focus." />
  <img alt="A calm, cross-platform ebook reader." src="https://readme-typing-svg.demolab.com?font=EB+Garamond&weight=500&size=21&duration=3200&pause=1400&color=395FA2&center=true&vCenter=true&width=520&height=36&lines=A+calm%2C+cross-platform+ebook+reader.;EPUB+%C2%B7+PDF+%C2%B7+TXT+%C2%B7+HTML+%E2%80%94+offline-first.;Highlights%2C+vocabulary%2C+and+quiet+focus." />
</picture>

<p>
  <a href="https://github.com/jimfleax/Lector/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/jimfleax/Lector/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white" alt="CI" /></a>
  <a href="https://github.com/jimfleax/Lector/actions/workflows/desktop.yml"><img src="https://img.shields.io/github/actions/workflow/status/jimfleax/Lector/desktop.yml?branch=main&style=flat-square&label=Desktop&logo=electron&logoColor=white" alt="Desktop" /></a>
  <a href="https://github.com/jimfleax/Lector/commits/main"><img src="https://img.shields.io/github/last-commit/jimfleax/Lector?style=flat-square&color=395fa2&label=last%20commit" alt="Last commit" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-395fa2?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node >=22" />
  <img src="https://img.shields.io/badge/pnpm-%3E%3D9-395fa2?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm >=9" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-395fa2?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  <img src="https://img.shields.io/badge/status-alpha-526074?style=flat-square" alt="Alpha" />
</p>

<p>
  <a href="#overview">Overview</a> ·
  <a href="#features">Features</a> ·
  <a href="#tech-stack">Tech Stack</a> ·
  <a href="#project-structure">Structure</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#documentation">Docs</a>
</p>

</div>

---

## Overview

Lector is a cross-platform ebook reader and reading ecosystem built as a TypeScript monorepo. It brings your library, reading progress, annotations, vocabulary, and optional AI assistance together in a quiet, Neo-Swiss literary interface—starting on the web and extending to desktop.

Books stay yours: local files live in browser or desktop storage, cloud backups use your own Google Drive, and AI requests run only when you ask.

## Features

| Feature                        | Description                                                                                                       |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| **Multi-Format Reader**        | Read EPUB, PDF, TXT, and HTML through one consistent interface with format-aware rendering.                       |
| **Offline-First & Sync**       | Read and annotate offline; changes queue locally and sync cleanly once you reconnect.                             |
| **Annotations & Vocabulary**   | Save highlights, notes, bookmarks, vocabulary words, and reading activity across books.                           |
| **User-Owned Cloud Storage**   | Store ebook binaries in your own Google Drive (`drive.file` scope) with encrypted refresh tokens.                 |
| **Opt-In AI Assistance**       | Trigger contextual explanations through the API using a multi-provider free-tier waterfall—never silently billed. |
| **Discovery & Data Ownership** | Browse a curated public-domain catalog, export your data as a ZIP, or delete your account anytime.                |

## Tech Stack

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://skillicons.dev/icons?i=ts,react,vite,tailwind,electron,nodejs,mongodb,pnpm,playwright,vitest,vercel&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://skillicons.dev/icons?i=ts,react,vite,tailwind,electron,nodejs,mongodb,pnpm,playwright,vitest,vercel&theme=light" />
    <img src="https://skillicons.dev/icons?i=ts,react,vite,tailwind,electron,nodejs,mongodb,pnpm,playwright,vitest,vercel" alt="TypeScript, React, Vite, Tailwind CSS, Electron, Node.js, MongoDB, pnpm, Playwright, Vitest, Vercel" />
  </picture>
</p>

| Layer        | Technologies                                                              |
| :----------- | :------------------------------------------------------------------------ |
| **Web App**  | React 19, Vite, Tailwind CSS v4, Radix UI, Motion                         |
| **Desktop**  | Electron (unsigned alpha shell), shared web renderer                      |
| **API**      | Hono, OpenAPI (`@hono/zod-openapi`), Zod                                  |
| **Database** | MongoDB, Mongoose                                                         |
| **Readers**  | `foliate-js` (EPUB), `pdfjs-dist` (PDF), TXT/HTML adapter                 |
| **Tooling**  | pnpm workspaces, Turborepo, Biome, Vitest, Playwright, dependency-cruiser |

## Project Structure

```text
Lector/
├── apps/
│   ├── web/            # React + Vite browser app (launch platform)
│   ├── api/            # Hono REST + OpenAPI backend
│   └── desktop/        # Electron desktop shell (unsigned alpha)
├── packages/
│   ├── domain/         # Pure entities, value objects, and invariants
│   ├── application/    # Use cases and port interfaces
│   ├── contracts/      # Shared Zod schemas and OpenAPI specs
│   ├── persistence/    # Mongoose models, repositories, and migrations
│   ├── reader-*/       # Core reader interface plus EPUB, PDF, and text adapters
│   ├── sync-core/      # Offline outbox, cursors, and conflict handling
│   ├── platform-*/     # Web (IndexedDB/OPFS) and desktop (FS/safeStorage) adapters
│   ├── ui/             # Shared components and design tokens
│   └── config/         # Shared TypeScript configs
├── config/             # AI allowlist and curated discovery catalog
├── e2e/                # Playwright end-to-end tests
├── tooling/            # Backup utilities, OpenAPI generation, and scripts
└── docs/               # PRDs, architecture specs, ADRs, and runbooks
```

## Quick Start

Requires **Node.js `>= 22`** and **pnpm `>= 9`**.

```bash
# 1. Install dependencies
pnpm install

# 2. Configure local environment variables
cp .env.example .env.local

# 3. Start the API and web dev servers together
./run.sh
# Or run them separately:
pnpm dev:api   # http://localhost:3001
pnpm dev:web   # http://localhost:5173
```

<details>
<summary><b>Common commands &amp; desktop build</b></summary>

<br />

```bash
pnpm build                  # Build all apps and packages
pnpm lint                   # Run Biome checks
pnpm format:check           # Verify formatting
pnpm typecheck              # Typecheck all workspaces
pnpm check:boundaries       # Enforce package import rules
pnpm openapi:check          # Verify generated OpenAPI spec
pnpm test                   # Run unit & integration tests
pnpm test:e2e               # Run Playwright E2E tests

# Desktop shell (Linux headless smoke test)
pnpm --filter @lector/desktop build
pnpm --filter @lector/desktop smoke
```

See [`.env.example`](./.env.example) for required environment variables (MongoDB, session secret, Google OAuth/Drive, and optional AI keys). Pass `-l` or `-p` to `./run.sh` to lint or format before starting.

</details>

## Status

- **Web & API:** Core reading, auth/sessions, offline sync, Google Drive integration, AI assistance, export, discovery, and account deletion are implemented.
- **Desktop:** Hardened Electron alpha shell with local library storage, encrypted secrets fallback, and a 3-OS unsigned build workflow. Code signing and live desktop OAuth remain open external items.
- **Operations:** Backup tooling, runbooks, and alpha launch checklists are in place; external production backups and live restore drills remain open.

## Documentation

| Document                                                                         | Purpose                                          |
| :------------------------------------------------------------------------------- | :----------------------------------------------- |
| [`docs/00_README.md`](./docs/00_README.md)                                       | Documentation index and reading order            |
| [`DESIGN.md`](./DESIGN.md)                                                       | Visual philosophy, typography, and design tokens |
| [`docs/01_PRODUCT_PRD.md`](./docs/01_PRODUCT_PRD.md)                             | Product vision, scope, and principles            |
| [`docs/03_SYSTEM_ARCHITECTURE.md`](./docs/03_SYSTEM_ARCHITECTURE.md)             | Topology, monorepo boundaries, and data flows    |
| [`docs/adr/README.md`](./docs/adr/README.md)                                     | Architecture Decision Records                    |
| [`docs/alpha/public-alpha-checklist.md`](./docs/alpha/public-alpha-checklist.md) | Public alpha readiness checklist                 |
| [`docs/runbooks/`](./docs/runbooks/incident-triage-comms.md)                     | Operational runbooks                             |

## Insights

<details>
<summary><b>Star History &amp; Contributors</b></summary>

<br />

<p align="center">
  <a href="https://star-history.com/#jimfleax/Lector&Date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=jimfleax/Lector&type=Date&theme=dark" />
      <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=jimfleax/Lector&type=Date" />
      <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=jimfleax/Lector&type=Date" width="600" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://github.com/jimfleax/Lector/graphs/contributors">
    <img src="https://contrib.rocks/image?repo=jimfleax/Lector" alt="Contributors" />
  </a>
</p>

</details>

---

<p align="center">
  <sub>Private alpha · Built with restraint and curiosity.</sub>
</p>

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:395fa2,100:7aa0e0&height=70&section=footer" width="100%" alt="" />
