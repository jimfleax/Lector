import aiAllowlistJson from "./config/ai-allowlist.json" with { type: "json" };
import discoveryCatalogJson from "./config/discovery-catalog.json" with { type: "json" };

/**
 * Statically bundled config payloads copied from repository root `config/*.json`.
 * Using static JSON imports ensures Vercel serverless bundles include the files
 * without relying on `readFileSync` + `import.meta.url` relative paths outside `apps/api`.
 */
export const bundledDiscoveryCatalogJson: unknown = discoveryCatalogJson;
export const bundledAiAllowlistJson: unknown = aiAllowlistJson;
