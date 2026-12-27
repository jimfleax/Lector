import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HealthEnvelopeSchema, PublicIdSchema } from "@lector/contracts";
import { describe, expect, it } from "vitest";
import vercelApp from "./app.js";

interface VercelRewrite {
  source: string;
  destination: { service?: string } | string;
}

interface VercelServiceConfig {
  root?: string;
  framework?: string;
  entrypoint?: string;
  installCommand?: string;
  buildCommand?: string;
  outputDirectory?: string;
  bindings?: unknown;
}

interface VercelConfig {
  $schema?: string;
  services?: Record<string, VercelServiceConfig>;
  rewrites?: VercelRewrite[];
  [key: string]: unknown;
}

const DISALLOWED_TOP_LEVEL_KEYS = [
  "functions",
  "installCommand",
  "buildCommand",
  "devCommand",
  "ignoreCommand",
  "outputDirectory",
  "framework",
];

describe("vercel.json services configuration", () => {
  const configPath = resolve(import.meta.dirname, "../../../vercel.json");

  it("is valid JSON with api and web services and ordered rewrites", () => {
    const raw = readFileSync(configPath, "utf8");
    const config = JSON.parse(raw) as VercelConfig;

    expect(config.services).toBeDefined();
    expect(config.services?.api).toBeDefined();
    expect(config.services?.web).toBeDefined();

    for (const key of DISALLOWED_TOP_LEVEL_KEYS) {
      expect(Object.hasOwn(config, key)).toBe(false);
    }

    expect(config.services?.api?.bindings).toBeUndefined();
    expect(config.services?.web?.bindings).toBeUndefined();

    expect(config.rewrites).toBeDefined();
    const rewrites = config.rewrites ?? [];
    const apiIndex = rewrites.findIndex(
      (r) =>
        r.source === "/api/(.*)" &&
        typeof r.destination === "object" &&
        r.destination?.service === "api",
    );
    const webIndex = rewrites.findIndex(
      (r) =>
        r.source === "/(.*)" &&
        typeof r.destination === "object" &&
        r.destination?.service === "web",
    );

    expect(apiIndex).toBeGreaterThanOrEqual(0);
    expect(webIndex).toBeGreaterThan(apiIndex);
  });
});

describe("vercel default Hono app export", () => {
  it("handles GET /api/v1/health/live with A2 envelope via default export", async () => {
    expect(vercelApp).toBeDefined();
    const res = await vercelApp.request("/api/v1/health/live");
    expect(res.status).toBe(200);
    const headerId = res.headers.get("X-Request-Id");
    expect(PublicIdSchema.safeParse(headerId).success).toBe(true);

    const body = HealthEnvelopeSchema.parse(await res.json());
    expect(body.data.status).toBe("ok");
    expect(body.data.service).toBe("lector-api");
    expect(body.meta?.requestId).toBe(headerId);
  });
});
