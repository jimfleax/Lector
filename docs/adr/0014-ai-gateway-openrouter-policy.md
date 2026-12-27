# ADR 0014: AI Gateway and OpenRouter Free No-Training Policy

- **Status**: Accepted (`config/ai-allowlist.json` ships fail-closed with `entries: []` pending live `R-12`/`R-13` verification)
- **Date**: 2026-12-28
- **Linked D/T/R IDs**: `D-17`, `D-73`, `R-12`, `R-13`, `R-14`, `R-15`, `R-27`

## Context

Phase 6 introduces optional, contextual AI reading tools (`define`, `explain`, `translate`) without degrading offline-first reading, exposing user book text indiscriminately, or risking unexpected billing/training on user data. Key constraints:

- Free AI capacity and provider policies are volatile (`R-12`, `R-13`, `R-14`). No OpenRouter model ID is claimed verified free + no-training at design time.
- Account-level OpenRouter toggles cannot be assumed sufficient for free endpoints; enforcement must be explicit per request and backed by a version-controlled allowlist (`R-13`).
- Shared caching of contextual excerpts risks leaking one user's book passages to another user (`R-15`).
- Free-model quality varies (`R-27`), so AI features must be best-effort, clearly disclosed, and never block core reading, library, annotation, or vocabulary workflows (`D-73`).
- Vocabulary saving integrates an optional `aiDefinition` field while remaining non-SRS (`D-17`).

## Decision

### 1. Provider Port & OpenRouter Adapter Isolation

- Application use cases depend exclusively on a provider-agnostic `AiProvider` port (`packages/application/src/ai-ports.ts`).
- OpenRouter HTTP communication lives solely inside `apps/api/src/ai/openrouter-client.ts`. Swapping providers or gateways must not change `@lector/domain`, `@lector/application`, or `@lector/contracts`.

### 2. Fail-Closed Version-Controlled Allowlist (`config/ai-allowlist.json`)

- Default shipped allowlist is **empty / fail-closed**:
  ```json
  {
    "schemaVersion": 1,
    "policyVersion": "2026-12-28.v1",
    "entries": []
  }
  ```
- Pure validator `validateAiAllowlist(raw, now)` in `packages/domain/src/ai-allowlist.ts` rejects any entry that fails:
  1. `verified === true`
  2. `priceInputUsd === 0` and `priceOutputUsd === 0`
  3. `trainingPolicy === "no"`
  4. Valid `verifiedAt <= now` and `expiresAt > now` with `expiresAt > verifiedAt`
  5. Non-empty `supportedTasks` and positive integer `maxInputChars` / `maxOutputTokens`
  6. `https://` `sourceUrl`
  7. Strict key allowlist (unknown top-level or entry fields rejected)
- `retentionClass` distinguishes `"safety_only_disclosed"` from `"no_retention_documented"`. The UI must **not** claim Zero Data Retention unless explicitly documented.
- When zero valid entries support a requested task (or `OPENROUTER_API_KEY` is absent / circuit breaker open), the API fails closed with `503 AI_UNAVAILABLE`.

### 3. OpenRouter Request-Level Enforcement & Route Verification

- Every outgoing request sets:
  - `provider: { allow_fallbacks: false, data_collection: "deny", only: [entry.providerSlug] }`
  - `tools: []` (zero tool use, browsing, or function calling)
  - `max_tokens: min(taskMax, entry.maxOutputTokens)`
- Generic routers (`openrouter/auto`) and paid fallback models are forbidden.
- Response metadata (`model`, `provider`) is checked against the approved `(entry.modelId, entry.providerSlug)`. Missing/unverifiable or mismatched route metadata fails closed with `502 AI_PROVIDER_REJECTED`, is never returned to the client, and is never cached.
- Bounded retries (max 1 retry per alternate approved free entry on network/5xx only; honor `Retry-After` on `429`; hard timeout).

### 4. Consent, Input Ceilings & Prompt-Injection Hardening

- Endpoints under verified Lector session + CSRF on `POST`:
  - `POST /api/v1/ai/requests`
  - `GET /api/v1/ai/usage`
  - `GET /api/v1/ai/capabilities`
- Request schema is `.strict()` — client-supplied `model`, `provider`, `ownerId`, or extra keys are rejected with `400 VALIDATION_ERROR`.
- Explicit `consentVersion` matching server `AI_CONSENT_VERSION` (`"2026-12-v1"`) is required; missing/mismatched returns `400 AI_CONSENT_REQUIRED`.
- Hard character ceilings: `define <= 120`, `explain <= 1500`, `translate <= 1500`, `contextBefore <= 400`, `contextAfter <= 400`, combined `<= 2300` (over limit -> `413 PAYLOAD_TOO_LARGE`). Full book/chapter payloads are never accepted.
- User text is wrapped inside `<UNTRUSTED_BOOK_TEXT>` delimiters with closing tag escaping. Outputs are returned and rendered as plain text only (no raw HTML injection / `dangerouslySetInnerHTML`).
- Per-action consent dialog in the UI displays exact text/context to be sent before any network call.

### 5. Two-Scope Cache (`ai_cache`, migration `0006_ai_indexes`)

- Pure domain helper `classifyAiCacheScope` enforces:
  - `shared_public` **only** for bare `define` with no non-empty `contextBefore` or `contextAfter` (30-day TTL).
  - `user_private` (`ownerId`-scoped) for all `explain`, all `translate`, and any `define` with surrounding context (7-day TTL).
- Cache reads always enforce `expiresAt > now` because MongoDB TTL sweeps are asynchronous.
- Cache keys hash scope, task, normalized input, languages, prompt version, model/provider, policy version, and `ownerId` (for `user_private`).

### 6. Two-Level Quota & Circuit Breaker (`ai_usage`, migration `0006_ai_indexes`)

- Atomic UTC bucket counters enforce conservative free-tier ceilings (`define: 20/day`, `explain: 10/day`, `translate: 10/day`, user token budget `12_000/day`, system `10 RPM`, system `40/day` below OpenRouter unpurchased ceiling per `R-14`).
- Quota is reserved atomically before dispatching to OpenRouter and fails closed with `429 AI_QUOTA_EXCEEDED` on exhaustion or store failure.
- Circuit breaker opens after consecutive upstream 5xx/policy rejections and returns `503 AI_UNAVAILABLE` during cooldown.

### 7. Zero Sensitive Logging & Vocabulary `aiDefinition`

- Logs allow only pseudonymous metadata (`requestId`, `event`, `task`, `cacheScope`, `cacheHit`, `modelId`, `providerSlug`, `statusCode`, `errorCode`, `latencyMs`, `tokenEstimate`, `ownerHash`).
- `selectedText`, context, prompts, `outputText`, `OPENROUTER_API_KEY`, and raw headers/cookies are strictly forbidden in logs and error envelopes.
- Vocabulary entries gain optional `aiDefinition` (`<= 2000` chars, control-char validated) without introducing SRS fields (`D-17`).

## Alternatives Considered

- **Pre-populating unverified `:free` OpenRouter model IDs:** Rejected; violates honesty/safety guarantees and risks shipping a paid or training-enabled endpoint (`R-13`).
- **Global cache across contextual selections:** Rejected; creates unacceptable cross-user book excerpt leakage risk (`R-15`).
- **Client-direct OpenRouter calls:** Rejected; would expose API keys and bypass allowlist, quota, consent, and route verification.
- **Auto-purchasing credits on free-tier exhaustion:** Rejected (`R-14`).

## Consequences

- Out of the box, AI endpoints safely return `503 AI_UNAVAILABLE` and the UI displays a non-blocking unavailable banner while reading, annotations, vocabulary, library, sync, and Drive remain fully functional.
- Enabling live AI in any environment requires completing the `R-12`/`R-13` verification checklist and adding dated, expiring, HTTPS-sourced entries to `config/ai-allowlist.json`.
- Adds one new additive migration (`0006_ai_indexes`) without modifying `0001`–`0005`.

## Revisit Trigger

- Live OpenRouter `/models` and endpoint data-policy verification (`R-12`/`R-13`) completes and populates `config/ai-allowlist.json`.
- OpenRouter alters free-tier quotas, headers, or `data_collection` enforcement semantics (`R-14`).
- Decision to add a secondary AI provider behind `AiProvider` or introduce opt-in paid tiers.
