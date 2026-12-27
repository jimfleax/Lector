# ADR 0014: AI Multi-Provider Direct Waterfall Policy (Supersedes OpenRouter Gateway)

- **Status**: Accepted (Supersedes prior OpenRouter-only decision; `config/ai-allowlist.json` ships with the verified 5-entry direct waterfall and 30-day review window)
- **Date**: 2026-12-28
- **Linked D/T/R IDs**: `D-17`, `D-73`, `R-12`, `R-13`, `R-14`, `R-15`, `R-27`

## Context

Phase 6 introduces optional, contextual AI reading tools (`define`, `explain`, `translate`, `summarize`) without degrading offline-first reading, risking unexpected billing, or sending full books. Prior design routed through OpenRouter with an empty fail-closed allowlist. That decision is superseded because:

- OpenRouter free-tier account limits, automated data-policy routing restrictions, and model volatility make a single gateway brittle.
- Direct OpenAI-compatible free tiers across Google AI Studio, Mistral AI, and Cloudflare Workers AI provide independent quota buckets, better reliability, and zero gateway lock-in.
- Unpaid tiers have different data-retention/improvement policies than paid enterprise no-training tiers; those must be explicitly disclosed per request rather than misrepresented as Zero Data Retention.
- Shared caching of contextual excerpts risks leaking one user's book passages to another user (`R-15`).
- AI remains strictly optional and never blocks reading, library, annotations, or vocabulary (`D-73`).

## Decision

### 1. Provider Port & Single OpenAI-Compatible Waterfall Wrapper

- Application use cases depend exclusively on a provider-agnostic `AiProvider` port.
- A single backend OpenAI-compatible wrapper iterates ordered `{ baseURL, apiKey, model }` configs from the validated allowlist.
- OpenRouter is removed completely from runtime routing. Swapping or adding providers must not change `@lector/domain`, `@lector/application`, or `@lector/contracts`.

### 2. Two-Tier Cache & 4-Step Direct Waterfall

- **Step 0 — Two-tier cache (`0` API calls):**
  - Client local IndexedDB `ai_cache` (per-account `lector_v1_<accountId>`, keyed by normalized text + context + task + lang + promptVersion + policyVersion).
  - Server MongoDB `ai_cache` (`shared_public` 30d for bare `define` only; `user_private` 7d `ownerId`-scoped for `explain`, `translate`, `summarize`, and contextual `define`).
- **Step 1 — Google AI Studio (`gemma-4-31b-it`):** primary for `define`, `explain`, `translate`, short `summarize` (`GEMINI_API_KEY`, ~30 RPM / 14,400 RPD).
- **Step 2 — Google AI Studio (`gemma-4-26b-a4b-it`):** first fallback on `429`/`503` (separate 14,400 RPD bucket).
- **Long-passage route — Google AI Studio (`gemini-3.5-flash-lite`):** promoted first for `summarize` or `explain` when input `>= 1200` chars (`AI_LIMITS.longPassageThresholdChars`, ~15 RPM / 500 RPD), then falls through to Steps 3–4.
- **Step 3 — Mistral AI Experiment Plan (`mistral-small-latest`):** cross-provider fallback (`MISTRAL_API_KEY`, ~30 RPM / ~2,000 RPD).
- **Step 4 — Cloudflare Workers AI (`@cf/mistralai/mistral-small-3.1-24b-instruct`):** final edge-hosted fallback (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_API_TOKEN`, 10,000 free Neurons/day resetting 00:00 UTC).

### 3. Fail-Closed Allowlist & Strict Host Validation (`config/ai-allowlist.json`)

- Pure validator `validateAiAllowlist(raw, now)` in `packages/domain/src/ai-allowlist.ts` rejects any entry failing:
  1. `verified === true`
  2. `priceInputUsd === 0` and `priceOutputUsd === 0`
  3. `trainingPolicy` in `["no", "disclosed_free_tier"]` (`"yes"` rejected)
  4. Non-empty `disclosureWarning` required when `trainingPolicy === "disclosed_free_tier"`
  5. Valid `verifiedAt <= now` and `expiresAt > now` with `expiresAt > verifiedAt` (30-day review window: `2026-12-28` to `2027-01-27`)
  6. `baseUrl` strictly HTTPS on allowlisted hosts (`generativelanguage.googleapis.com`, `api.mistral.ai`, `api.cloudflare.com`; `{CLOUDFLARE_ACCOUNT_ID}` placeholder allowed only for Cloudflare)
  7. `sourceUrl` strictly HTTPS and strict key allowlist (unknown fields rejected)
- Pure helper `orderEligibleAiEntriesForTask(allowlist, task, inputChars, now)` orders entries by `priority` ascending and promotes `routingHint: "long_passage"` entries first for `summarize`/`explain` when `inputChars >= 1200`.

### 4. Fallback Rules & Zero Paid Fallback

- Fallback iterates on `429`, `5xx`, timeout, or network errors only.
- Unconfigured providers (missing API key / account ID) are skipped cleanly.
- **Never** falls back on `400` or `403` validation, consent, or policy errors.
- No paid fallback model or auto-upgrade path is permitted.

### 5. Consent, Limits, Privacy Disclosure & Prompt-Injection Hardening

- Endpoints under verified Lector session + CSRF on `POST`: `POST /api/v1/ai/requests`, `GET /api/v1/ai/usage`, `GET /api/v1/ai/capabilities`.
- Strict request schema rejects client-supplied `model`, `provider`, `ownerId`, or unknown keys.
- Explicit `consentVersion` (`"2026-12-v1"`) required on every request.
- Per-task ceilings: `define <= 120`, `explain <= 1500`, `translate <= 1500` (requires `targetLanguage`), `summarize <= 6000`, `contextBefore <= 400`, `contextAfter <= 400`, combined `<= 6800`.
- `GET /api/v1/ai/capabilities` returns `disclosureWarnings` so `AiConsentDialog` warns per request that unpaid tiers may retain/use submitted snippets to improve services.
- Book text is delimited as untrusted content; zero tools/browsing/function calling; outputs rendered as plain text only.
- Backend-only env vars: `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN` (never `VITE_`). `OPENROUTER_*` deprecated.

## Alternatives Considered

- **Retaining OpenRouter as sole gateway:** Rejected due to single-point free-tier limits, data-policy routing restrictions on free plans, and unnecessary indirection.
- **Claiming Zero Data Retention on free tiers:** Rejected; inaccurate for unpaid Google AI Studio, Mistral Experiment, and Cloudflare free plans.
- **Client-direct provider calls:** Rejected; exposes API keys and bypasses allowlist, quota, consent, and caching.

## Consequences

- Lector distributes free-tier load across 5 model entries and 3 independent providers with instant repeat lookups via client IndexedDB cache.
- Users receive explicit per-request privacy disclosures before any snippet leaves the device.
- Allowlist entries expire every 30 days and must be re-verified to stay active.
- Existing `OPENROUTER_*` env vars remain optional in `apps/api/src/env.ts` solely for backward compatibility with existing tests.

## Revisit Trigger

- Allowlist 30-day review window expires (`2027-01-27`).
- Google AI Studio, Mistral AI, or Cloudflare Workers AI changes free-tier quotas, endpoints, or data-handling terms.
- Product decision to add optional paid/BYOK/ZDR tiers.
