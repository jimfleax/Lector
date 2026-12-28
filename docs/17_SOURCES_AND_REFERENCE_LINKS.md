# Lector — External Sources and Reference Links

**Reviewed:** 27 December 2026  
**Purpose:** Central index of official technical and policy sources used while preparing the PRD. Each link must be rechecked before implementation because external policies and APIs change.

## Architecture and framework references

- [Hono — Vercel deployment](https://hono.dev/docs/getting-started/vercel) — deployment integration and runtime setup.
- [Hono — Zod OpenAPI](https://hono.dev/examples/zod-openapi) — route schemas, runtime validation and OpenAPI generation.
- [Vite environment variables and modes](https://vite.dev/guide/env-and-mode) — client-exposed environment variable behavior; never place secrets in `VITE_` values.
- [Turborepo documentation](https://turborepo.com/docs) — workspace task graph and caching.
- React documentation — TBD (verify official URL before pinning).
- Zod core documentation — TBD (verify official URL before pinning; see Hono Zod OpenAPI example above).

## Reader engines and format references

- [`foliate-js` repository](https://github.com/johnfactotum/foliate-js) — accepted EPUB engine (`foliate-js@1.0.1`, [ADR 0009](./adr/0009-epub-engine-readium-web.md)).
- [Readium Web repository](https://github.com/readium/web) — historical prototype candidate (superseded by `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md)).
- [epub.js repository](https://github.com/futurepress/epub.js/) — browser EPUB renderer; evaluate current v0.3 codebase and maintenance status.
- [PDF.js getting started](https://mozilla.github.io/pdf.js/getting_started/) — Core, Display and Viewer layers and custom viewer integration.
- [EPUB specification](https://www.w3.org/TR/epub-33/) — EPUB 3.3 publication standard and layout model.
- Legacy format conversion libraries (D-49: DOCX/RTF/FB2/MOBI/AZW3) — TBD (Post-Alpha; select and record official links after license/security review).

## Browser storage references

- [MDN — StorageManager.persist()](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist) — persistent-storage request behavior.
- [MDN — Origin Private File System](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) — OPFS behavior and access model.
- [MDN — Storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) — browser storage limits and eviction considerations.
- [MDN — IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) — browser structured storage.

## Database and API references

- [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/) — single-document atomicity and multi-document transactions.
- [MongoDB `mongodump`](https://www.mongodb.com/docs/database-tools/mongodump/) — logical database export tool.
- [MongoDB `mongorestore`](https://www.mongodb.com/docs/database-tools/mongorestore/) — restore compatibility and behavior.
- [MongoDB Atlas security](https://www.mongodb.com/docs/atlas/security/) — network, authentication and encryption controls.
- [Mongoose documentation](https://mongoosejs.com/docs/) — ODM schema, query and model behavior.

## Google identity and Drive references

- [Google Identity Services — verify ID token server-side](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) — token verification, audience, issuer, expiry and stable `sub` identifier.
- [Google Drive API — choose scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) — least-privilege scopes and `drive.file` semantics.
- [Google Picker API](https://developers.google.com/workspace/drive/picker/guides/overview) — user-selected Drive files.
- [Google OAuth 2.0 for native apps](https://developers.google.com/identity/protocols/oauth2/native-app) — native-app authorization and redirect patterns; validate the exact desktop client configuration used by Lector.
- [Google OAuth 2.0 web-server applications](https://developers.google.com/identity/protocols/oauth2/web-server) — authorization-code exchange and refresh-token handling.
- Google OAuth app verification policy — TBD (recheck official URL during legal/policy review referenced in `14_RISKS_OPEN_ITEMS.md`).

## Electron security and credentials

- [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security/) — context isolation, sandbox, CSP, navigation and IPC guidance.
- [Electron safeStorage API](https://www.electronjs.org/docs/latest/api/safe-storage/) — operating-system-backed credential storage and Linux backend behavior.

## AI provider references

- [Google AI Studio OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai) — active primary free-tier waterfall provider ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)).
- [Mistral AI documentation](https://docs.mistral.ai/) — active fallback provider ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)).
- [Cloudflare Workers AI documentation](https://developers.cloudflare.com/workers-ai/) — active final fallback provider ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)).
- Historical (superseded by [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)): [OpenRouter provider logging and data policies](https://openrouter.ai/docs/guides/privacy/provider-logging), [Zero Data Retention](https://openrouter.ai/docs/guides/features/zdr), [FAQ](https://openrouter.ai/docs/faq), [pricing](https://openrouter.ai/pricing/), [model catalogue](https://openrouter.ai/models).

## Hosting and backup references

- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby) — current usage limits and plan features.
- [Vercel Terms of Service](https://vercel.com/legal/terms) — Hobby plan personal/non-commercial use condition.
- [Vercel limits](https://vercel.com/docs/limits) — function and deployment limits.
- [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs) — scheduling behavior and plan constraints; check current successor/recommendation in product docs before implementation.
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/) — free allowances, request charges and storage pricing.
- Email alert provider (T-55) — TBD (select provider after deliverability and free-tier review).

## Legal and compliance references (TBD)

- India DPDP Act and Rules — TBD (verify official gazette/MeitY URL and commencement status during legal review referenced in `14_RISKS_OPEN_ITEMS.md`).

## Testing and secure engineering references

- [Vitest documentation](https://vitest.dev/guide/) — TypeScript/JavaScript test runner.
- [Playwright documentation](https://playwright.dev/docs/intro) — browser E2E testing.
- [GitHub Actions documentation](https://docs.github.com/en/actions) — CI workflows and platform matrix.
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) — upload validation and archive/file safety.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) — ownership checks and deny-by-default authorization.
- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) — exclude credentials and sensitive content from logs.
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) — secure session lifecycle.

## Use of sources

A consolidated single-file edition of the specification is stored at [LECTOR_COMPLETE_SPECIFICATION.md](./LECTOR_COMPLETE_SPECIFICATION.md).

These references support technical design, not legal certification or an assurance that a free tier is suitable for all future usage. Verify exact library versions, provider terms, OAuth policy, region availability, free quotas and commercial-use conditions at the moment of implementation and release.
