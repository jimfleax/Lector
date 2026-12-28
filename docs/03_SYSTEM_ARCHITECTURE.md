# Lector — System Architecture

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Architecture overview

Lector is a modular-monolith application delivered through a TypeScript monorepo. The web and desktop clients share domain logic, API contracts, reader abstractions, synchronization protocol and reusable UI components. Platform-specific filesystem, browser storage, credential storage and native integration remain behind adapters.

The backend is a Hono REST API deployed initially on Vercel. It owns user identity mapping, application sessions, authorization, metadata persistence, Drive token custody, AI routing, synchronization endpoints, export/deletion workflows and operational task endpoints. MongoDB Atlas is the metadata database. Google Drive stores cloud ebook binaries in the user's account. Local devices retain downloaded or imported binaries.

### 1.1 High-level topology

```mermaid
flowchart TB
  subgraph CLIENTS[Client applications]
    WEB[Web app\nReact + Vite]
    DESKTOP[Electron app\nMain + Preload + React Renderer]
  end

  subgraph SHARED[Shared TypeScript packages]
    DOMAIN[Domain and application services]
    CONTRACTS[Zod contracts / OpenAPI types]
    READER[Reader abstraction and adapters]
    SYNC[Sync protocol / outbox logic]
    UI[Shared UI components]
  end

  subgraph BACKEND[Hono modular monolith]
    AUTH[Identity and sessions]
    LIBRARY[Library and collections]
    ANNOTATIONS[Annotations and vocabulary]
    SYNCAPI[Sync and device state]
    DRIVE[Google Drive adapter]
    AI[AI orchestration]
    EXPORT[Export and deletion]
    OPS[Backup / scheduled operations]
  end

  DB[(MongoDB Atlas)]
  DRIVEAPI[(User's Google Drive)]
  AIPROVIDERS[Direct AI waterfall: Gemini / Mistral / Cloudflare Workers AI]
  R2[(Encrypted backup object storage)]

  WEB --> SHARED
  DESKTOP --> SHARED
  WEB -->|HTTPS REST| BACKEND
  DESKTOP -->|HTTPS REST| BACKEND
  BACKEND --> DB
  BACKEND --> DRIVEAPI
  BACKEND --> AIPROVIDERS
  OPS --> R2
  WEB -. local metadata .-> IDB[(IndexedDB)]
  WEB -. local book binaries .-> OPFS[(OPFS)]
  DESKTOP -. local book binaries .-> FS[(Managed filesystem library)]
```

The diagram describes logical ownership. Shared TypeScript packages are consumed by the clients and, where suitable, the API; the API does not execute the UI. The browser storage and desktop filesystem are local to each installation.

## 2. Monorepo structure

The following is a proposed layout, not a requirement to split every folder into a separate package. Keep packages few and responsibility-based.

```text
lector/
├── apps/
│   ├── web/                   # React + Vite browser application
│   ├── desktop/               # Electron main, preload and React renderer
│   └── api/                   # Hono deployment entry point
├── packages/
│   ├── domain/                # Entities, value objects, invariants
│   ├── application/           # Use cases and repository ports
│   ├── contracts/             # Zod request/response schemas and DTOs
│   ├── persistence/            # Mongoose models and repository adapters
│   ├── reader-core/            # Reader contracts, events and capabilities
│   ├── reader-epub/            # EPUB adapter (selected engine after spike)
│   ├── reader-pdf/             # PDF.js adapter
│   ├── reader-text/            # TXT/HTML and normalized document adapters
│   ├── sync-core/              # Operation envelope, conflict and cursor logic
│   ├── platform-web/           # IndexedDB, OPFS, browser capabilities
│   ├── platform-desktop/       # Filesystem, safe storage and IPC clients
│   ├── ui/                     # Shared visual components and design tokens
│   └── config/                 # Shared TypeScript, lint and test configuration
├── tooling/
│   ├── migrations/             # Versioned database migrations
│   ├── fixtures/               # Legal test book corpus and metadata
│   └── scripts/                # Validation, export and maintenance scripts
├── docs/                       # This documentation set
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

### 2.1 Dependency direction

```mermaid
flowchart TD
  DOMAIN[domain] --> NONE[No framework or infrastructure dependencies]
  APP[application] --> DOMAIN
  APP --> PORTS[Repository / provider interfaces]
  INFRA[persistence and provider adapters] --> APP
  INFRA --> DOMAIN
  API[Hono API] --> APP
  API --> CONTRACTS[contracts]
  WEB[web app] --> CONTRACTS
  WEB --> UI[ui]
  WEB --> READER[reader packages]
  DESKTOP[desktop app] --> CONTRACTS
  DESKTOP --> UI
  DESKTOP --> READER
```

Rules:

- Domain code MUST NOT import Mongoose, Hono, Electron, Vite, browser globals or provider SDKs.
- Application use cases depend on interfaces (ports), not implementations.
- Mongoose and external provider SDKs live in infrastructure adapters.
- API route handlers perform transport concerns and call application use cases.
- React components do not query MongoDB or call external AI providers directly.
- Electron renderer communicates with privileged capabilities through a narrow preload API.
- Do not create cyclic package dependencies.

## 3. Backend modular monolith

Hono is organized into domain modules registered through one API application. Initial modules:

| Module | Responsibilities |
|---|---|
| Identity | Google ID token verification and Lector identity mapping |
| Session | Issue, rotate, revoke and expire Lector sessions |
| User | Profile, preferences, account status and deletion state |
| Library | Books, source metadata, statuses and collections |
| Drive | Drive credential lifecycle, folder management, Picker imports and binary download/upload metadata |
| Reading | Progress, reading sessions, goals and statistics |
| Annotation | Highlights, notes and bookmarks |
| Vocabulary | Saved words and definitions/explanations |
| Discovery | Interests, curated suggestions, private ratings and reviews |
| Sync | Outbox ingestion, idempotency, pull cursor, conflict and tombstone behavior |
| AI | Consent-bound task execution, model allowlist, quotas, cache and provider adapters |
| Export | Data export and account deletion orchestration |
| Operations | Health, scheduled backup orchestration and operational status |

A module may contain route, application, domain and infrastructure files without becoming a microservice. Split services only if demonstrated operational or scaling requirements justify it.

## 4. Important data flows

### 4.1 Sign-in

1. Client obtains a Google identity assertion through Google Identity Services or the approved platform-specific Google identity flow.
2. Client sends the assertion to the Lector identity endpoint.
3. Backend verifies signature, issuer, audience, expiry and applicable anti-CSRF/nonce protections using Google's supported verification library.
4. Backend identifies the external account using Google's stable `sub` claim, not email as the primary identity key.
5. Backend creates or retrieves the Lector user and issues a Lector session.
6. Web uses secure cookies. Electron receives a narrowly scoped application session credential via a validated handoff and keeps it in the main process/OS storage where secure storage is available.

Google Drive consent is a separate, optional onboarding step after account creation. The product remains usable without Drive authorization.

### 4.2 Open a cloud book

1. User selects a known Drive file or a file created by Lector.
2. Backend checks the user's Drive connection and file access metadata.
3. Backend obtains a short-lived access token from its encrypted refresh token.
4. Client requests a download operation; the backend or a secure download flow retrieves file content using an authorized path.
5. Client downloads the full binary to a temporary local file/object.
6. Client checks expected metadata and integrity where possible.
7. Client promotes the completed file into its managed cache and marks it available offline.
8. Reader engine opens the local binary.

The precise binary transfer arrangement (backend proxy versus short-lived authorized direct download) must be selected with token exposure, CORS, quota and large-file behavior in mind. Refresh tokens never go to the client. Access tokens should not be placed in URLs or logs.

### 4.3 Create an annotation offline

1. Reader engine produces a format-specific location anchor.
2. Domain/application logic creates an annotation with a client-generated public UUID.
3. One local database transaction writes the annotation and its outbox operation.
4. UI reports that the annotation is saved locally and marks it pending synchronization.
5. Sync coordinator submits the operation with a unique operation ID and base revision if relevant.
6. Server verifies session, ownership, payload and idempotency.
7. Server applies the operation or records a conflict; it acknowledges the operation.
8. Client marks the outbox item acknowledged and updates its server revision/cursor.

### 4.4 Contextual AI request

1. User selects text and chooses an AI action.
2. UI shows the exact selected text and limited surrounding context that will be sent.
3. User confirms the action.
4. Client submits a task request; backend verifies session, user quota, task policy and consent evidence.
5. Backend checks safe cache eligibility.
6. On cache miss, backend chooses an approved free model endpoint with a verified no-training policy.
7. Backend sends minimal input to provider.
8. Backend validates and normalizes response, records metadata-only diagnostics and returns content.
9. Eligible context-independent output may be stored in a shared cache; contextual output is user-scoped or not cached.

Book text must be treated as untrusted input, not instructions to the AI system. Initial AI tasks must not expose tool execution or arbitrary external action capabilities.

## 5. Platform adapters

Common application/domain code uses interfaces such as:

- `BookBinaryStore` — put/get/delete local book content.
- `LocalMetadataStore` — local book metadata and user-generated records.
- `OutboxStore` — durable operations awaiting server acknowledgement.
- `CredentialStore` — session/credential persistence appropriate to platform.
- `ExternalBrowser` — open OAuth authorization in the system browser.
- `FileImporter` — select/copy files using browser or native platform capabilities.
- `ConnectivityMonitor` — online/offline signals, treated as hints rather than guaranteed truth.
- `ReaderPlatform` — rendering, font access and platform-specific file access.

The web and desktop implementations may differ internally. Their contract and observable semantics should remain consistent.

## 6. Deployment topology

Initial target:

- Web static assets: Vercel.
- Hono API: Vercel Functions using the supported Hono integration.
- MongoDB metadata database: MongoDB Atlas.
- User ebook binaries: user's Google Drive and local device storage.
- Encrypted database backups: R2 or another verified low-cost object store.
- Source control and CI: GitHub and GitHub Actions.
- Preview environment: isolated Vercel preview deployment with non-production credentials/data.

The zero-cost objective is contingent on remaining within each provider's quota and eligibility conditions. Vercel Hobby is limited to personal/non-commercial use under current terms; the public alpha must remain consistent with those terms and be reassessed before commercial activity.

## 7. Architecture decisions requiring proof

- EPUB engine: accepted as `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md) (superseding the initial Readium Web vs `epub.js` prototype note).
- Desktop persistence for metadata and outbox: test IndexedDB/OPFS in Electron versus a local database adapter before choosing.
- Large Drive file transfer: prove full download, integrity validation, cancellation/resume and token isolation.
- Vercel scheduled backup: prove the chosen backup implementation fits runtime, package-size, memory and schedule constraints.
- India region preference: select the nearest compliant, reliable region available at acceptable cost; do not assume every service offers an India region on a free tier.
