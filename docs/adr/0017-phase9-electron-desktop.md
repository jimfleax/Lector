# ADR 0017: Phase 9 Electron Desktop Packaging, OAuth PKCE, Local Storage, and Signing

- **Status**: Accepted
- **Date**: 2026-12-28
- **Linked D/T/R IDs**: `D-06`, `D-38`, `D-40`, `D-55`, `T-32`, `R-09`, `R-21`, `R-22`, `R-28`

## Context

Phase 9 extends Lector to desktop platforms (Linux, Windows, macOS) while reusing the web renderer and staying within solo-developer and zero-additional-cost constraints (`D-06`, `D-55`). Four foundational decisions are required before scaffolding `apps/desktop` and `packages/platform-desktop`:

1. **Packager and bundler:** Must integrate cleanly with the repository's `"type": "module"` monorepo layout and pnpm workspace policies without heavy toolchain lock-in.
2. **OAuth + PKCE callback (`T-32`, `R-09`):** Desktop Google sign-in cannot rely on embedded WebViews or static custom-scheme handlers without security trade-offs.
3. **Local storage and credential store (`R-22`, `R-28`):** Imported books must live safely outside user-controlled traversal paths, and session credentials must never be written to disk in plaintext on environments lacking OS keyring encryption (notably Linux `basic_text`).
4. **Signing and auto-updater (`R-21`):** Paid code-signing certificates, Apple notarization, and hosted auto-update infrastructure exceed the `$0` alpha budget.

## Decision

### 1. Packager and Bundler (Option A)

- Use **`electron` + `electron-builder`** producing unsigned alpha artifacts:
  - Linux: `AppImage`, `tar.gz`
  - Windows: `dir`, `zip`
  - macOS: `dir`, `zip` (`arm64` + `x64`)
- Use plain **Vite / `tsc` ESM bundling** matching the repository `"type": "module"` configuration.
- Allow Electron install scripts via `pnpm-workspace.yaml` `allowBuilds.electron: true`.

### 2. OAuth + PKCE Loopback Callback (`T-32`, `R-09`, Option A)

- Launch Google OAuth in the **system browser** with **PKCE (`S256`)** and a single-use cryptographic `state` parameter.
- Bind an ephemeral loopback HTTP listener on **`127.0.0.1:<ephemeral>`** with a short timeout and immediate close after receiving the callback (or timing out/cancelling).
- Exchange the authorization code through the backend **`POST /api/v1/auth/google/desktop-exchange`** contract (`code`, `codeVerifier` length 43..128, strict loopback `redirectUri`, `state`, optional `deviceName`).
- Live server-side exchange remains optional/gated on Desktop OAuth client registration; the IPC contract returns `status: "unconfigured"` cleanly when not yet provisioned.

### 3. Local Storage and Credential Store (`R-22`, `R-28`, Option A)

- Store imported book binaries in a managed library directory: **`userData/library/<bookId>.<ext>`**.
- Write files using an **atomic temp → verify → rename** sequence.
- Persist `originalFilename` strictly as **metadata only** (never used to construct filesystem paths); enforce zero path traversal and null-byte rejection at IPC contract boundaries.
- Store session credentials using Electron **`safeStorage`**, with explicit **Linux `basic_text` detection falling back to memory-only (`session_only`) auth** so plaintext tokens are never written to disk.
- Reuse Chromium **IndexedDB / OPFS** in the renderer for offline cache and metadata — **zero** native `better-sqlite3` addon.

### 4. Signing and Auto-Updater (Option A)

- **Defer** code signing, macOS notarization, and auto-updater for unsigned alpha (`$0` budget).
- Label packaged builds explicitly with `signingStatus: "unsigned_alpha"`.
- Document expected OS warnings clearly in release notes and alpha install guidance (Windows SmartScreen, macOS Gatekeeper quarantine bypass).

## Alternatives Considered

- **Tauri / Rust desktop shell:** Rejected; introduces a second language toolchain and diverges from the existing TypeScript/Chromium renderer stack.
- **Custom URI scheme (`lector://`) OAuth callback:** Rejected; weaker hijack resistance across platforms than an ephemeral loopback listener (`127.0.0.1:<port>`) with PKCE `S256` and single-use `state`.
- **Native `better-sqlite3` in main process:** Rejected; adds native addon rebuild friction across Electron ABI versions and OS targets when Chromium IndexedDB/OPFS already serves offline storage.
- **Fallback plaintext credential file on Linux `basic_text`:** Rejected; violates `R-22` credential hygiene. Falling back to in-memory `session_only` keeps Linux usable without leaking tokens to disk.
- **Self-funded signing certs / auto-updater during alpha:** Rejected; violates the `$0` alpha budget (`D-06`, `R-21`).

## Consequences

- Desktop packaging stays pure TypeScript/ESM with minimal native build surface.
- OAuth contract and IPC allowlist can be implemented and tested independently of live Desktop OAuth client provisioning.
- Linux users without an encrypted keyring (`gnome-keyring` / `kwallet`) run safely in `session_only` mode with a visible warning rather than silent plaintext storage.
- Alpha testers on Windows and macOS will see OS unsigned-binary warnings until signing is funded.

## Revisit Trigger

- Desktop OAuth client credentials are registered in Google Cloud (enable live `POST /api/v1/auth/google/desktop-exchange` route).
- Project leaves `$0` alpha budget or distributes broadly (enable code signing, macOS notarization, and signed auto-updater).
- Renderer storage limits or desktop-specific indexing requirements outgrow Chromium IndexedDB/OPFS.
