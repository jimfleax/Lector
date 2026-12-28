# Runbook: AI Provider Endpoint Removed or Policy Changed

- **Owner:** Platform / Backend Ops
- **Linked records:** [ADR 0014](../adr/0014-ai-gateway-openrouter-policy.md), `D-37`, `D-71`, `T-36`, `T-37`, `T-38`, `R-12`, `R-13`, `R-27`
- **Scope:** Responding to deprecated/removed models, pricing changes, HTTPS host changes, expiring 30-day review windows, or data-policy changes in `config/ai-allowlist.json`.

## 1. Fail-Closed Principle

- `validateAiAllowlist(raw, now)` rejects entries that are unverified, non-free (`priceInputUsd !== 0` or `priceOutputUsd !== 0`), missing `disclosureWarning` for `disclosed_free_tier`, using `"yes"` training policy, past `expiresAt`, or pointing to non-allowlisted HTTPS hosts.
- **Zero paid fallback is permitted (`T-38`).** Removing an entry degrades AI availability gracefully without affecting reading, library, annotations, or vocabulary (`D-73`).

## 2. Trigger Events

- 30-day review window approaching or expired (`expiresAt` in `config/ai-allowlist.json`).
- Provider returns persistent `404`/`410` (model removed) or `402` (free tier ended).
- Provider updates terms of service, data retention, or model-training policy (`R-13`).

## 3. Response Procedure

1. **Disable immediately if unsafe:** If pricing becomes non-zero or training policy degrades to unapproved use, remove the entry from `config/ai-allowlist.json` (or set `verified: false` to fail closed) via PR and deploy immediately.
2. **Verify replacement/updated entry:**
   - Check the provider's official documentation URL (`sourceUrl`, HTTPS) for pricing, RPM/RPD limits, retention, and training policy.
   - Confirm `baseUrl` uses HTTPS on an allowlisted host (`generativelanguage.googleapis.com`, `api.mistral.ai`, `api.cloudflare.com`).
   - Confirm `priceInputUsd: 0` and `priceOutputUsd: 0`.
   - Set `trainingPolicy` accurately (`"no"` or `"disclosed_free_tier"` with clear `disclosureWarning`).
   - Update `verifiedAt` and `expiresAt` (max 30-day review window).
3. **Validate & ship:**
   - Run domain/API AI tests (allowlist validator + waterfall routing + consent disclosure tests).
   - Check `GET /api/v1/ai/capabilities` returns accurate `disclosureWarnings` and available providers.
   - Deploy and confirm fallback waterfall routes cleanly without `400`/`403` fallback loops.
4. **Update documentation:** Note the provider/model change in an ADR amendment or decision record if waterfall order or providers change.

## 4. Safety Rules

- Never enable a model just to restore uptime if pricing or training policy is unverified.
- Never log book passages, user prompts, AI responses, or API keys during debugging (`T-46`).
