import { randomUUID } from "node:crypto";
import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { HealthEnvelopeSchema, PublicIdSchema } from "@lector/contracts";
import type { Context } from "hono";

const SERVICE_NAME = "lector-api" as const;
const API_VERSION = "0.1.0";

export const OPENAPI_DOCUMENT_CONFIG = {
  openapi: "3.1.0",
  info: {
    title: "Lector API",
    version: API_VERSION,
    description: "Modular monolith REST API for Lector",
  },
} as const;

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

function resolveRequestId(c: AppContext): string {
  const existing = c.get("requestId");
  if (existing) {
    c.header("X-Request-Id", existing);
    return existing;
  }
  const incoming = c.req.header("x-request-id");
  const parsed = PublicIdSchema.safeParse(incoming);
  const requestId = parsed.success ? parsed.data : randomUUID();
  c.set("requestId", requestId);
  c.header("X-Request-Id", requestId);
  return requestId;
}

export function createApp(): OpenAPIHono<{ Variables: AppVariables }> {
  const instance = new OpenAPIHono<{ Variables: AppVariables }>();

  instance.use("*", async (c, next) => {
    const requestId = resolveRequestId(c);
    await next();
    c.header("X-Request-Id", requestId);
  });

  instance.notFound((c) => {
    const requestId = resolveRequestId(c);
    return c.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "The requested resource was not found.",
          requestId,
        },
      },
      404,
    );
  });

  instance.onError((err, c) => {
    const requestId = resolveRequestId(c);
    console.error(
      JSON.stringify({
        level: "error",
        event: "unhandled_error",
        requestId,
        method: c.req.method,
        path: c.req.path,
        errorName: err.name,
      }),
    );
    return c.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred.",
          requestId,
        },
      },
      500,
    );
  });

  return instance;
}

export const app = createApp();

const healthEnvelopeResponses = {
  200: {
    description: "API health status",
    content: {
      "application/json": {
        schema: HealthEnvelopeSchema,
      },
    },
  },
};

const healthLiveRoute = createRoute({
  method: "get",
  path: "/api/v1/health/live",
  tags: ["Operations"],
  summary: "Liveness check",
  responses: healthEnvelopeResponses,
});

const healthReadyRoute = createRoute({
  method: "get",
  path: "/api/v1/health/ready",
  tags: ["Operations"],
  summary: "Readiness check",
  responses: healthEnvelopeResponses,
});

const healthAliasRoute = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["Operations"],
  summary: "Legacy health alias",
  deprecated: true,
  responses: healthEnvelopeResponses,
});

app.openapi(healthLiveRoute, (c) => {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      data: {
        status: "ok" as const,
        service: SERVICE_NAME,
        version: API_VERSION,
        timestamp: new Date().toISOString(),
      },
      meta: { requestId },
    },
    200,
  );
});

app.openapi(healthReadyRoute, (c) => {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      data: {
        status: "ok" as const,
        service: SERVICE_NAME,
        version: API_VERSION,
        timestamp: new Date().toISOString(),
        checks: {},
      },
      meta: { requestId },
    },
    200,
  );
});

app.openapi(healthAliasRoute, (c) => {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      data: {
        status: "ok" as const,
        service: SERVICE_NAME,
        version: API_VERSION,
        timestamp: new Date().toISOString(),
      },
      meta: { requestId },
    },
    200,
  );
});

app.doc("/api/v1/openapi.json", OPENAPI_DOCUMENT_CONFIG);

export default app;
