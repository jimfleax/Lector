import { expect, test } from "@playwright/test";

const API_BASE_URL = "http://127.0.0.1:3001";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mirrors SERVER_SECRET_KEY_NAMES in apps/web/src/env.ts.
const SERVER_SECRET_KEY_NAMES = [
  "BACKUP_ENCRYPTION_KEY",
  "DRIVE_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_CLIENT_SECRET",
  "MONGODB_URI",
  "OPENROUTER_API_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "SESSION_SECRET",
] as const;

const healthPaths = ["/api/v1/health/live", "/api/v1/health/ready", "/api/v1/health"] as const;

function assertNoLeaks(text: string): void {
  expect(text).not.toMatch(/\n\s+at\s+/);
  for (const key of SERVER_SECRET_KEY_NAMES) {
    expect(text, `response must not leak ${key}`).not.toContain(key);
  }
}

for (const healthPath of healthPaths) {
  test(`GET ${healthPath} returns A2 health envelope with matching requestId`, async ({
    request,
  }) => {
    const response = await request.get(`${API_BASE_URL}${healthPath}`);
    expect(response.status()).toBe(200);

    const requestIdHeader = response.headers()["x-request-id"];
    expect(requestIdHeader).toMatch(UUID_REGEX);

    const rawText = await response.text();
    assertNoLeaks(rawText);

    const body = JSON.parse(rawText) as {
      data?: {
        status?: unknown;
        service?: unknown;
        version?: unknown;
        timestamp?: unknown;
        checks?: unknown;
      };
      meta?: {
        requestId?: unknown;
      };
    };

    expect(body.data).toBeDefined();
    expect(["ok", "degraded"]).toContain(body.data?.status);
    expect(body.data?.service).toBe("lector-api");
    expect(typeof body.data?.version).toBe("string");
    expect(typeof body.data?.timestamp).toBe("string");
    expect(Number.isNaN(Date.parse(String(body.data?.timestamp)))).toBe(false);

    if (healthPath === "/api/v1/health/ready") {
      expect(body.data?.checks).toBeDefined();
      expect(typeof body.data?.checks).toBe("object");
      expect(body.data?.checks).not.toBeNull();
    }

    expect(body.meta?.requestId).toMatch(UUID_REGEX);
    expect(body.meta?.requestId).toBe(requestIdHeader);
  });
}

test("GET /api/v1/openapi.json returns OpenAPI 3.1.0 with all health paths", async ({
  request,
}) => {
  const response = await request.get(`${API_BASE_URL}/api/v1/openapi.json`);
  expect(response.status()).toBe(200);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const doc = JSON.parse(rawText) as {
    openapi?: unknown;
    paths?: Record<string, unknown>;
  };

  expect(doc.openapi).toBe("3.1.0");
  expect(doc.paths).toBeDefined();
  for (const healthPath of healthPaths) {
    expect(doc.paths).toHaveProperty(healthPath);
  }
});

test("unknown API route returns 404 ErrorEnvelope without stack trace or secrets", async ({
  request,
}) => {
  const response = await request.get(`${API_BASE_URL}/api/v1/does-not-exist-e2e`);
  expect(response.status()).toBe(404);

  const requestIdHeader = response.headers()["x-request-id"];
  expect(requestIdHeader).toMatch(UUID_REGEX);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: {
      code?: unknown;
      message?: unknown;
      requestId?: unknown;
      stack?: unknown;
    };
  };

  expect(body.error).toBeDefined();
  expect(body.error?.code).toBe("NOT_FOUND");
  expect(typeof body.error?.message).toBe("string");
  expect(String(body.error?.message).length).toBeGreaterThan(0);
  expect(body.error?.requestId).toMatch(UUID_REGEX);
  expect(body.error?.requestId).toBe(requestIdHeader);
  expect(body.error?.stack).toBeUndefined();
});
