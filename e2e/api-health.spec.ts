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

const requiredOpenApiPaths = [
  "/api/v1/annotations",
  "/api/v1/annotations/{annotationId}",
  "/api/v1/auth/google",
  "/api/v1/auth/logout",
  "/api/v1/auth/session",
  "/api/v1/auth/session/refresh",
  "/api/v1/books",
  "/api/v1/books/{bookId}",
  "/api/v1/books/{bookId}/annotations",
  "/api/v1/books/{bookId}/preferences",
  "/api/v1/books/{bookId}/progress",
  "/api/v1/collections",
  "/api/v1/collections/{collectionId}",
  "/api/v1/collections/{collectionId}/books/{bookId}",
  "/api/v1/health",
  "/api/v1/health/live",
  "/api/v1/health/ready",
  "/api/v1/integrations/google-drive/books/{bookId}/download-ticket",
  "/api/v1/integrations/google-drive/books/{bookId}/upload",
  "/api/v1/integrations/google-drive/connect",
  "/api/v1/integrations/google-drive/connection",
  "/api/v1/integrations/google-drive/downloads/{ticket}",
  "/api/v1/integrations/google-drive/files/{fileId}",
  "/api/v1/integrations/google-drive/folder/ensure",
  "/api/v1/integrations/google-drive/imports",
  "/api/v1/integrations/google-drive/status",
  "/api/v1/reading-activity",
  "/api/v1/reading-goals",
  "/api/v1/reading-sessions",
  "/api/v1/reading-sessions/{sessionId}",
  "/api/v1/sync/conflicts",
  "/api/v1/sync/conflicts/{conflictId}/resolve",
  "/api/v1/sync/pull",
  "/api/v1/sync/push",
  "/api/v1/sync/status",
  "/api/v1/users/me",
  "/api/v1/vocabulary",
  "/api/v1/vocabulary/{entryId}",
] as const;

function assertNoLeaks(text: string): void {
  expect(text).not.toMatch(/\n\s+at\s+/);
  expect(text).not.toMatch(/mongodb(\+srv)?:\/\//i);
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
      const dbStatus = (body.data?.checks as { database?: unknown } | undefined)?.database;
      expect(["unconfigured", "ok"]).toContain(dbStatus);
    }

    expect(body.meta?.requestId).toMatch(UUID_REGEX);
    expect(body.meta?.requestId).toBe(requestIdHeader);
  });
}

test("GET /api/v1/openapi.json returns OpenAPI 3.1.0 with all Phase 1-5 paths and no /sync/ack", async ({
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
  for (const requiredPath of requiredOpenApiPaths) {
    expect(doc.paths).toHaveProperty(requiredPath);
  }
  expect(doc.paths).not.toHaveProperty("/api/v1/sync/ack");
});

test("POST /api/v1/sync/ack returns 404 ErrorEnvelope without stack trace or secrets", async ({
  request,
}) => {
  const response = await request.post(`${API_BASE_URL}/api/v1/sync/ack`, {
    data: { operationIds: [] },
  });
  expect(response.status()).toBe(404);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: { code?: unknown; stack?: unknown };
  };
  expect(body.error?.code).toBe("NOT_FOUND");
  expect(body.error?.stack).toBeUndefined();
});

test("POST /api/v1/sync/push fails closed when unauthenticated without leaking secrets", async ({
  request,
}) => {
  const response = await request.post(`${API_BASE_URL}/api/v1/sync/push`, {
    data: { operations: [] },
  });
  expect([401, 403, 503]).toContain(response.status());

  const requestIdHeader = response.headers()["x-request-id"];
  expect(requestIdHeader).toMatch(UUID_REGEX);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: { code?: unknown; requestId?: unknown; stack?: unknown };
  };
  expect(["UNAUTHENTICATED", "CSRF_REJECTED", "CONFIG_UNAVAILABLE"]).toContain(body.error?.code);
  expect(body.error?.requestId).toBe(requestIdHeader);
  expect(body.error?.stack).toBeUndefined();
});

test("GET /api/v1/users/me fails closed when unauthenticated without leaking secrets", async ({
  request,
}) => {
  const response = await request.get(`${API_BASE_URL}/api/v1/users/me`);
  expect([401, 503]).toContain(response.status());

  const requestIdHeader = response.headers()["x-request-id"];
  expect(requestIdHeader).toMatch(UUID_REGEX);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: { code?: unknown; message?: unknown; requestId?: unknown; stack?: unknown };
  };
  const expectedCode = response.status() === 401 ? "UNAUTHENTICATED" : "CONFIG_UNAVAILABLE";
  expect(body.error?.code).toBe(expectedCode);
  expect(body.error?.requestId).toBe(requestIdHeader);
  expect(body.error?.stack).toBeUndefined();
});

test("GET /api/v1/books fails closed when unauthenticated without leaking secrets", async ({
  request,
}) => {
  const response = await request.get(`${API_BASE_URL}/api/v1/books`);
  expect([401, 503]).toContain(response.status());

  const requestIdHeader = response.headers()["x-request-id"];
  expect(requestIdHeader).toMatch(UUID_REGEX);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: { code?: unknown; message?: unknown; requestId?: unknown; stack?: unknown };
  };
  const expectedCode = response.status() === 401 ? "UNAUTHENTICATED" : "CONFIG_UNAVAILABLE";
  expect(body.error?.code).toBe(expectedCode);
  expect(body.error?.requestId).toBe(requestIdHeader);
  expect(body.error?.stack).toBeUndefined();
});

test("GET /api/v1/users/me rejects Authorization Bearer fake Google ID token", async ({
  request,
}) => {
  const response = await request.get(`${API_BASE_URL}/api/v1/users/me`, {
    headers: {
      Authorization: "Bearer fake-google-id-token",
    },
  });
  expect([401, 503]).toContain(response.status());

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: { code?: unknown; stack?: unknown };
  };
  const expectedCode = response.status() === 401 ? "UNAUTHENTICATED" : "CONFIG_UNAVAILABLE";
  expect(body.error?.code).toBe(expectedCode);
  expect(body.error?.stack).toBeUndefined();
});

test("GET /api/v1/integrations/google-drive/status fails closed when unauthenticated without leaking secrets", async ({
  request,
}) => {
  const response = await request.get(`${API_BASE_URL}/api/v1/integrations/google-drive/status`);
  expect([401, 503]).toContain(response.status());

  const requestIdHeader = response.headers()["x-request-id"];
  expect(requestIdHeader).toMatch(UUID_REGEX);

  const rawText = await response.text();
  assertNoLeaks(rawText);

  const body = JSON.parse(rawText) as {
    error?: { code?: unknown; message?: unknown; requestId?: unknown; stack?: unknown };
  };
  const expectedCode = response.status() === 401 ? "UNAUTHENTICATED" : "CONFIG_UNAVAILABLE";
  expect(body.error?.code).toBe(expectedCode);
  expect(body.error?.requestId).toBe(requestIdHeader);
  expect(body.error?.stack).toBeUndefined();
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
