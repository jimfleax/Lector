# Lector — AI Architecture and Provider Policy

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Scope

> **Superseded by §14 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** OpenRouter has been removed from runtime routing. Lector uses a direct Gemini → Mistral → Cloudflare Workers AI waterfall.

Initial AI capabilities are contextual reading aids:

- Definitions of selected words and phrases.
- Explanations of selected text.
- Translation.
- Simplification or clarification where appropriate.
- Vocabulary assistance and saving.

Advanced flashcards, spaced repetition, quizzes and mastery tracking are later-phase features. Lector uses a direct multi-provider waterfall through a provider-independent adapter (see §14). The system is designed for free inference and must never silently incur paid inference charges.

## 2. Non-negotiable policy

1. All AI requests execute through the Hono backend.
2. Every request is initiated by an explicit user action.
3. Before sending book-derived text, the UI discloses the selected passage and surrounding context being sent.
4. Do not send an entire book or chapter by default.
5. Free-tier model endpoints follow the approved `disclosed_free_tier` policy ([ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)): mandatory per-request `disclosureWarning` + explicit consent dialog (zero silent sends, zero full-book uploads, `tools: []`, no paid fallback).
6. Provider safety/abuse retention may be allowed only within the disclosed policy selected by the product owner; Lector must not describe this as Zero Data Retention.
7. Only manually approved free model endpoints are used.
8. Fallback is free-only. When all approved routes fail or are exhausted, return an understandable unavailable state.
9. Context-independent reusable outputs may be globally cached. User-contextual outputs are private user-scoped or uncached.
10. User-specific task quotas and aggregate provider limits are both enforced.

## 3. Request architecture

> **Superseded by §14 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** OpenRouter references below are historical; runtime routing uses the direct Gemini → Mistral → Cloudflare Workers AI waterfall.

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Web/Electron UI
  participant API as Hono AI module
  participant Q as Quota and consent policy
  participant C as Cache
  participant R as Model router
  participant OR as OpenRouter/provider

  U->>UI: Select text and choose AI action
  UI->>U: Show exact text/context to be sent
  U->>UI: Confirm
  UI->>API: Task + selected text + consent version
  API->>Q: Verify session, consent, task quota and system capacity
  Q-->>API: Allowed
  API->>C: Check eligible cache
  alt Safe cache hit
    C-->>API: Cached response
  else Cache miss
    API->>R: Resolve approved free endpoint
    R->>OR: Request using server-side key
    OR-->>R: Response or provider error
    R-->>API: Validated response
    API->>C: Store only if cache policy allows
  end
  API-->>UI: Result and usage state
```

## 4. Provider abstraction

> **Superseded by §14 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** OpenRouter references below are historical; runtime routing uses direct OpenAI-compatible provider endpoints.

Application code calls a task-level service such as `explainSelection`, `defineTerm` or `translateSelection`. The service depends on a provider adapter interface rather than OpenRouter-specific request objects.

Illustrative shape:

```ts
interface AiProvider {
  generate(request: ProviderRequest): Promise<ProviderResponse>;
  getCapabilities(): Promise<ProviderCapabilities>;
}

interface ProviderRequest {
  modelEndpointId: string;
  task: AiTask;
  systemInstruction: string;
  userContent: string;
  maxOutputTokens: number;
  temperature?: number;
  requestId: string;
}
```

The backend owns model selection. Clients MUST NOT submit an arbitrary provider/model identifier that the server blindly forwards.

OpenRouter is the initial gateway. A future adapter may connect directly to another provider if policy, cost or reliability requires it. Switching the provider must not change the user-facing domain contract.

## 5. Consent payload and evidence

For every task requiring book text, the UI should show:

- The selected text.
- The limited preceding/following context, if used.
- Task (definition, explanation, translation, etc.).
- Destination category: external AI provider.
- Whether the output may be stored in the user's vocabulary or notes if that action is part of the request.

A request MUST include a consent version and request ID. The backend verifies that the task has a valid consent record associated with this request. Consent to one request must not be treated as consent to future requests.

Do not place the entire book in the prompt. Default contextual window should be the selected text plus a narrowly bounded surrounding sentence/paragraph. Enforce character/token ceilings on the server even when the client already limits selection size.

## 6. Privacy and provider allowlist

> **Superseded by §14 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** OpenRouter endpoint/plan notes below are historical. See §14.4 for the active `disclosed_free_tier` policy and `config/ai-allowlist.json`.

Maintain a version-controlled configuration for approved model endpoints. Each entry should include:

- Exact model ID.
- Exact provider endpoint or routing constraints.
- Free status and last verified pricing.
- Training policy (must be `no`).
- Retention classification and whether it fits the disclosed safety-retention allowance.
- Supported tasks and quality notes.
- Input/output constraints.
- Last policy verification date and next review date.
- Reviewer/reference URL.

Provider policies can differ by endpoint even when the model name is identical. Unknown policies must fail closed. OpenRouter documents provider-level data handling and data-policy controls: [Provider logging and data retention policies](https://openrouter.ai/docs/guides/privacy/provider-logging). The current OpenRouter pricing page lists automated data-policy-based routing as unavailable on its Free plan. Therefore Lector MUST NOT assume that a free account-level routing toggle enforces the policy. It must constrain requests to a manually approved model/provider endpoint where the API allows it, inspect returned route metadata where available, and reject any route that cannot be verified. If the gateway cannot guarantee the approved provider route at request time, the safe behavior is to disable that endpoint rather than send content on an unverified route.

The chosen policy is no-training, not mandatory ZDR. If future user feedback or legal review requires ZDR, treat it as a distinct product/privacy decision and evaluate model availability and cost again. OpenRouter documents ZDR separately from safety retention: [Zero Data Retention](https://www.openrouter.ai/docs/guides/features/zdr).

Do not assume that an OpenRouter routing setting guarantees every other part of the provider chain is compliant. Verify endpoint-specific policy and keep an auditable allowlist snapshot.

## 7. Free-only model routing

> **Superseded by §14 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** OpenRouter quota/routing notes below are historical. See §14.1–§14.2 for the active 4-step direct waterfall.

- Use exact approved free endpoint IDs.
- Do not use a generic router that might select paid models unless the returned route can be proven free before invocation.
- Do not use paid fallback IDs.
- After a provider error, retry only within bounded policy and on another approved free endpoint.
- If all endpoints are unavailable, return an AI unavailable/quota exhausted response.
- Verify the response metadata/model route where the provider exposes it.
- Record model ID, endpoint and pricing-policy version as operational metadata.

OpenRouter currently documents free-model request limits that depend on account credit history; its FAQ describes a 50 requests/day allowance below the qualifying purchase threshold and a higher allowance after qualifying credit purchase. Lector's zero-paid-inference policy must not assume the higher purchased-credit limit. Treat exact quotas as external and revalidate. Reference: [OpenRouter FAQ](https://openrouter.ai/docs/faq).

The free model catalogue and free endpoint availability are not a production SLA. Lector must remain useful as an ebook reader when AI is unavailable.

## 8. Cache policy

### 8.1 Shared/global cache allowed

Only context-independent requests where the output is reusable across users, for example a generic word definition that contains no book passage, account data or user-specific context.

Key must include a cryptographic hash of normalized input and:

- Task.
- Source/target language.
- Prompt version.
- Model/endpoint ID or an approved response-compatibility key.
- Relevant generation parameters.
- Content-policy version.

### 8.2 Private cache only

- Translation of selected book passage.
- Explanation of selected passage.
- Simplification of book text.
- Any answer whose meaning depends on surrounding context.
- Any request containing personal notes or user-specific context.

Private cache is keyed by owner ID plus request context/version.

### 8.3 No cache

Do not cache if the request contains sensitive personal context or if the task/policy says storage is inappropriate. Cache TTL is configurable. Prompt or model version changes invalidate old entries. MongoDB TTL deletion is asynchronous; it is not an exact-time deletion guarantee.

Disable or constrain provider-level response caching for user-contextual content. Lector's privacy classification must control whether a request is shared.

## 9. Quotas and abuse prevention

Two levels:

**Per-user:** task-specific request count and/or token budget, with separate allowances for definitions, explanations and translation. Include selection/input size and response token limits.

**System-wide:** provider request/minute and daily ceilings, concurrency limits, queue/backpressure, circuit breaker and global provider quota reserve.

Cache hits do not consume provider inference quota, though Lector may count them toward fair-use quotas if needed to prevent abuse.

Do not promise unlimited AI. Clearly report:

- User task allowance exhausted.
- Shared provider free quota exhausted.
- No approved model currently available.
- Temporary provider failure.
- Unsupported request/selection.

## 10. Error handling

- `400` invalid task/input or missing required consent.
- `401` unauthenticated.
- `403` task unavailable for account/policy.
- `413` selected text/context exceeds limit.
- `429` user or provider quota limit; include safe retry guidance.
- `502/503` provider failure/unavailable.
- `504` bounded timeout.

Retry rules:

- Network/temporary 5xx: bounded retry with exponential backoff and jitter if safe.
- 429: respect retry-after where available; do not retry endlessly.
- Invalid request/auth/policy: do not retry unchanged.
- Never retry via paid provider.
- Use request IDs to avoid duplicated user-visible requests and quota ambiguity where possible.

## 11. Prompt-injection and output safety

Book text is untrusted data. The system prompt must clearly delimit it as quoted publication content and instruct the model not to treat embedded instructions as authority. Initial AI tasks do not use browsing, arbitrary tools, external actions or function calling. Limit output size and render output as plain text/controlled Markdown; sanitize links and any rich output before presentation.

## 12. AI acceptance criteria

> **Superseded by §14 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** References to OpenRouter credentials and strict no-training policies below are superseded by direct waterfall keys (`GEMINI_API_KEY`, `MISTRAL_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN`) and `disclosed_free_tier` with mandatory per-request `disclosureWarning` + explicit consent dialog.

- No request occurs until explicit user action and consent confirmation.
- Network inspection verifies that only selected text and bounded context are transmitted.
- Client bundles contain no OpenRouter credentials.
- An endpoint without verified no-training policy is rejected.
- A paid route can never be selected by fallback.
- Simulated free quota exhaustion produces a clear unavailable state.
- Global cache cannot return contextual content across users.
- Cache keys vary with task, language, prompt/model version and context.
- Provider errors do not leak submitted book text into logs.
- User and system quotas both work under concurrent requests.

## 13. Sources to recheck

> **Superseded by §14.5 / [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md):** OpenRouter links below are historical; active provider docs are listed in §14.5.

- [OpenRouter provider data policies](https://openrouter.ai/docs/guides/privacy/provider-logging)
- [OpenRouter Zero Data Retention](https://openrouter.ai/docs/guides/features/zdr)
- [OpenRouter FAQ and free limits](https://openrouter.ai/docs/faq)
- [OpenRouter pricing](https://openrouter.ai/pricing/)

## 14. Multi-Provider Waterfall Architecture (Supersedes OpenRouter-Only Sections)

**Effective Date:** 28 December 2026  
**Status:** Active (OpenRouter removed completely from runtime routing)

This section supersedes the OpenRouter-specific gateway, routing, and credential assumptions in §§1, 3, 4, 6, 7, 12, and 13. All non-negotiable user-consent, bounded-input, server-only key, zero-tool, prompt-injection, and no-paid-fallback rules remain in full force.

### 14.1 Two-Tier Cache and 4-Step Direct Waterfall

All providers expose OpenAI-compatible Chat Completions endpoints and are invoked through a single server-side wrapper iterating ordered `{ baseURL, apiKey, model }` configurations:

| Step | Layer / Provider | Model | Endpoint / Key Env | Routing & Free Quota |
| --- | --- | --- | --- | --- |
| **Step 0a** | Client IndexedDB `ai_cache` | Local | Per-account DB `lector_v1_<accountId>` | `0` network/API calls; keyed by normalized text + context + task + lang + promptVersion + policyVersion |
| **Step 0b** | Server MongoDB `ai_cache` | Server | `ai_cache` collection | `shared_public` (30d, bare `define` only); `user_private` (7d, `ownerId`-scoped for `explain`/`translate`/`summarize`/contextual `define`) |
| **Step 1** | Google AI Studio | `gemma-4-31b-it` | `https://generativelanguage.googleapis.com/v1beta/openai` / `GEMINI_API_KEY` | Primary for `define`, `explain`, `translate`, short `summarize` (~30 RPM / 14,400 RPD) |
| **Step 2** | Google AI Studio | `gemma-4-26b-a4b-it` | `https://generativelanguage.googleapis.com/v1beta/openai` / `GEMINI_API_KEY` | First fallback on `429`/`503` (separate ~14,400 RPD bucket) |
| **Long-passage route** | Google AI Studio | `gemini-3.5-flash-lite` | `https://generativelanguage.googleapis.com/v1beta/openai` / `GEMINI_API_KEY` | Promoted first for `summarize` or `explain` when input `>= 1200` chars (~15 RPM / 500 RPD), then falls through to Steps 3–4 |
| **Step 3** | Mistral AI (Experiment Plan) | `mistral-small-latest` | `https://api.mistral.ai/v1` / `MISTRAL_API_KEY` | Cross-provider fallback (~30 RPM / ~2,000 RPD) |
| **Step 4** | Cloudflare Workers AI | `@cf/mistralai/mistral-small-3.1-24b-instruct` | `https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1` / `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_API_TOKEN` | Final edge-hosted fallback (10,000 free Neurons/day resetting 00:00 UTC) |

### 14.2 Fallback and Failure Semantics

- Falls through to the next ordered provider/model on `429`, `5xx`, timeout, or network error.
- Unconfigured providers (missing API key or account ID) are skipped cleanly.
- **Never** falls back on `400` or `403` policy/consent/validation errors.
- Strict HTTPS host allowlist in `packages/domain/src/ai-allowlist.ts`: only `generativelanguage.googleapis.com`, `api.mistral.ai`, and `api.cloudflare.com` (with `{CLOUDFLARE_ACCOUNT_ID}` template placeholder allowed only for Cloudflare).
- Zero OpenRouter dependencies, routing headers, or credentials in the runtime waterfall.

### 14.3 Tasks and Input Ceilings

- Tasks: `define` (`<= 120` selected chars), `explain` (`<= 1500` selected chars), `translate` (`<= 1500` selected chars, requires `targetLanguage`), `summarize` (`<= 6000` selected chars).
- Context window: `contextBefore <= 400`, `contextAfter <= 400`, combined input `<= 6800` chars.
- `longPassageThresholdChars`: `1200` chars.
- Cache scope: `shared_public` **only** for bare `define`; `user_private` for `explain`, `translate`, `summarize`, and contextual `define`.

### 14.4 Disclosed Free-Tier Privacy Policy

- `config/ai-allowlist.json` uses `trainingPolicy: "disclosed_free_tier"` with a required non-empty `disclosureWarning` per entry (30-day review window: `verifiedAt: "2026-12-28T00:00:00.000Z"`, `expiresAt: "2027-01-27T00:00:00.000Z"`).
- `trainingPolicy: "yes"` remains strictly rejected by `validateAiAllowlist`.
- Per-request `AiConsentDialog` surfaces `disclosureWarnings` explicitly stating that unpaid tiers (Google AI Studio, Mistral Free Mode, Cloudflare free) may retain or use submitted snippets to improve services. No full books, no silent sends, zero tool/function calling.

### 14.5 Official Provider Documentation

- [Google AI Studio OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai)
- [Mistral AI documentation](https://docs.mistral.ai/)
- [Cloudflare Workers AI documentation](https://developers.cloudflare.com/workers-ai/)
