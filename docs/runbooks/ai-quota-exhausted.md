# Runbook: AI Free Quota Exhausted

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0014](../adr/0014-ai-gateway-openrouter-policy.md), [Infra §7.4](../10_INFRASTRUCTURE_OPERATIONS.md), `D-34`, `D-56`, `T-38`, `T-40`, `R-12`
- **Scope:** Handling `429` / daily quota exhaustion across Lector's free-tier AI waterfall without incurring charges.

## 1. Expected Behavior (Zero Surprise Billing)

- Waterfall automatically falls back on `429`, `5xx`, timeout, or network errors across configured free-tier entries (`Google AI Studio` → `Mistral AI Experiment` → `Cloudflare Workers AI`).
- Cached responses still serve at `0` provider calls (client IndexedDB `ai_cache` + server MongoDB `ai_cache`).
- If all free-tier providers are exhausted, the API fails closed with a quota/unavailable response. **No paid tier or auto-upgrade is triggered (`T-38`).**
- Core reading, annotations, vocabulary saving, and offline library remain fully operational (`D-73`).

## 2. Triage Checklist

1. Inspect metadata-only AI metrics/logs (never log prompt content or responses):
   - Breakdown by `task`, `provider`, `model`, `status` (`429`, `5xx`, `timeout`).
   - Identify whether exhaustion is **per-user quota** (`T-40`) or **aggregate provider quota**.
   - Check cache hit ratio (unexpected drops increase upstream calls).
2. Confirm no abuse/loop from a single client or session.
3. Confirm all configured providers have valid API keys (`GEMINI_API_KEY`, `MISTRAL_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN`) — unconfigured providers are silently skipped.

## 3. Mitigation Options

- **Wait for quota reset:** Note daily reset windows (e.g., Cloudflare Neurons reset `00:00 UTC`; verify current provider reset windows in docs).
- **Tighten per-user quotas (`D-56` / `T-40`):** Lower per-task daily/minute caps temporarily if one tier is saturating early.
- **Check cache key normalization:** Ensure `shared_public` bare `define` requests hit server cache as expected without leaking contextual data (`R-15`).
- **Disable degraded model temporarily:** If a single entry returns persistent `429` and adds latency, reorder or remove it via [ai-endpoint-policy-change.md](./ai-endpoint-policy-change.md).

## 4. What NOT to Do

- **Do not** add a credit card, enable auto-pay, or route to a paid model to clear a free-tier spike.
- **Do not** weaken per-request explicit consent or cache scoping rules (`R-15`).
- **Do not** expose provider error bodies that echo request text or keys.
