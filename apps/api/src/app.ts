import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { HealthResponseSchema } from "@lector/contracts";

export const app = new OpenAPIHono();

const healthRoute = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["Operations"],
  responses: {
    200: {
      description: "API health status",
      content: {
        "application/json": {
          schema: HealthResponseSchema,
        },
      },
    },
  },
});

app.openapi(healthRoute, (c) => {
  return c.json({
    status: "ok" as const,
    service: "lector-api" as const,
    version: "0.1.0",
    timestamp: new Date().toISOString(),
  });
});

app.doc("/api/v1/openapi.json", {
  openapi: "3.1.0",
  info: {
    title: "Lector API",
    version: "0.1.0",
    description: "Modular monolith REST API for Lector",
  },
});

export default app;
