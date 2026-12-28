import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { buildAndRecordUserExport, listUserExportJobs } from "@lector/application";
import {
  CreateExportRequestSchema,
  ErrorEnvelopeSchema,
  ExportJobListEnvelopeSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toExportJobDto } from "./phase7-mappers.js";
import type { ResolvedPhase7Deps } from "./runtime.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const verifiedSessionByRequest = new WeakMap<Request, SessionCheckSuccess>();

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const createExportRoute = createRoute({
  method: "post",
  path: "/api/v1/users/me/export",
  tags: ["Export"],
  summary: "Generate and download a ZIP export of the authenticated user's data",
  request: {
    body: {
      required: false,
      content: { "application/json": { schema: CreateExportRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Export ZIP archive",
      content: {
        "application/zip": {
          schema: { type: "string", format: "binary" },
        },
      },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or account deleting", content: errorContent },
    404: { description: "User not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const listExportJobsRoute = createRoute({
  method: "get",
  path: "/api/v1/users/me/export",
  tags: ["Export"],
  summary: "List export job metadata for the authenticated user",
  responses: {
    200: {
      description: "User export job history",
      content: { "application/json": { schema: ExportJobListEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

function unauthResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    { error: { code: "UNAUTHENTICATED" as const, message: "Authentication required.", requestId } },
    401,
  );
}

function accountDeletingResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code: "ACCOUNT_UNAVAILABLE" as const,
        message: "Account is pending deletion.",
        requestId,
      },
    },
    403,
  );
}

function unconfiguredResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code: "CONFIG_UNAVAILABLE" as const,
        message: "Export service is not configured.",
        requestId,
      },
    },
    503,
  );
}

async function requirePhase7Context(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<
  | { readonly ok: true; readonly session: SessionCheckSuccess; readonly deps: ResolvedPhase7Deps }
  | { readonly ok: false; readonly status: 401 | 503 }
> {
  const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
  if (sessionCheck === undefined) {
    return { ok: false, status: 401 };
  }
  const deps = await helpers.runtime.resolvePhase7Deps();
  if (deps === null) {
    return { ok: false, status: 503 };
  }
  return { ok: true, session: sessionCheck, deps };
}

export function registerExportRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const exportGuard = async (c: AppContext, next: Next): Promise<Response | void> => {
    const sessionCheck = await helpers.requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }
    if (MUTATING_METHODS.has(c.req.method)) {
      if (sessionCheck.active.user.status === "deleting") {
        return accountDeletingResponse(c, resolveRequestId);
      }
      const csrfResult = helpers.checkDoubleSubmitCsrf(
        c,
        sessionCheck.config.webOrigin,
        sessionCheck.isSecure,
        sessionCheck.cookies,
      );
      if (!csrfResult.ok) {
        return helpers.csrfRejectedResponse(c);
      }
    }
    verifiedSessionByRequest.set(c.req.raw, sessionCheck);
    await next();
  };

  instance.use("/api/v1/users/me/export", exportGuard);

  instance.openapi(createExportRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const result = await buildAndRecordUserExport(
      {
        users: ctx.deps.users,
        jobs: ctx.deps.exportJobRepo,
        dataSource: ctx.deps.exportDataSource,
        archiveBuilder: ctx.deps.exportArchiveBuilder,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
      },
      ctx.session.active.actor.userId,
      body !== undefined ? { includeAiHistory: body.includeAiHistory } : undefined,
    );

    const requestId = resolveRequestId(c);
    const bodyBytes = new Uint8Array(result.zipBytes);
    return new Response(bodyBytes, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="lector-export.zip"',
        "Content-Length": String(bodyBytes.byteLength),
        "X-Export-Job-Id": result.job.publicId,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    });
  });

  instance.openapi(listExportJobsRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const jobs = await listUserExportJobs(
      { jobs: ctx.deps.exportJobRepo },
      ctx.session.active.actor.userId,
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: { jobs: jobs.map(toExportJobDto) },
        meta: { requestId },
      },
      200,
    );
  });
}
