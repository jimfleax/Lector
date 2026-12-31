import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  getAccountDeletionStatus,
  getSession,
  resumeAccountDeletion,
  startAccountDeletion,
} from "@lector/application";
import {
  DeletionStatusEnvelopeSchema,
  ErrorEnvelopeSchema,
  ResumeDeletionRequestSchema,
  StartDeletionEnvelopeSchema,
  StartDeletionRequestSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toDeletionStatusDataDto, toStartDeletionResponseDataDto } from "./phase7-mappers.js";
import { shouldUseSecureCookies } from "./runtime.js";
import {
  buildClearCsrfCookie,
  buildClearSessionCookie,
  getSessionCookieName,
  parseCookies,
} from "./security/index.js";
import { setNoStoreHeaders } from "./security/cache-headers.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const startDeletionRoute = createRoute({
  method: "delete",
  path: "/api/v1/users/me",
  tags: ["Deletion"],
  summary: "Initiate resumable account deletion",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: StartDeletionRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Deletion job started or completed",
      content: { "application/json": { schema: StartDeletionEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getDeletionStatusRoute = createRoute({
  method: "get",
  path: "/api/v1/users/me/deletion",
  tags: ["Deletion"],
  summary: "Get account deletion job status using session or resume token",
  responses: {
    200: {
      description: "Deletion job status",
      content: { "application/json": { schema: DeletionStatusEnvelopeSchema } },
    },
    401: { description: "Authentication or valid resume token required", content: errorContent },
    403: { description: "Forbidden", content: errorContent },
    404: { description: "Deletion job not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const resumeDeletionRoute = createRoute({
  method: "post",
  path: "/api/v1/users/me/deletion/resume",
  tags: ["Deletion"],
  summary: "Resume a failed or incomplete account deletion job",
  request: {
    body: {
      required: false,
      content: { "application/json": { schema: ResumeDeletionRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Deletion job status after resume attempt",
      content: { "application/json": { schema: DeletionStatusEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication or valid resume token required", content: errorContent },
    403: { description: "CSRF rejected or forbidden", content: errorContent },
    404: { description: "Deletion job not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

function unauthResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    { error: { code: "UNAUTHENTICATED" as const, message: "Please sign in to continue.", requestId } },
    401,
  );
}

function unconfiguredResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code: "CONFIG_UNAVAILABLE" as const,
        message: "Account deletion isn't available right now. Please try again later.",
        requestId,
      },
    },
    503,
  );
}

function normalizeNonEmptyToken(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function extractResumeTokenHeader(c: AppContext): string | undefined {
  return normalizeNonEmptyToken(c.req.header("x-deletion-resume-token"));
}

async function resolveOptionalSessionOwnerId(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<{
  readonly ownerId?: string | undefined;
  readonly cookies: Record<string, string>;
  readonly isSecure: boolean;
  readonly webOrigin: string;
}> {
  const config = helpers.runtime.getConfig();
  const isSecure = shouldUseSecureCookies(config);
  const cookies = parseCookies(c.req.header("cookie"));
  const rawToken = cookies[getSessionCookieName(isSecure)] ?? "";

  if (rawToken.length === 0) {
    return { cookies, isSecure, webOrigin: config.webOrigin };
  }

  const authDeps = await helpers.runtime.resolveAuthDeps();
  if (authDeps === null) {
    return { cookies, isSecure, webOrigin: config.webOrigin };
  }

  const active = await getSession(
    {
      users: authDeps.users,
      sessions: authDeps.sessions,
      sessionTokens: authDeps.sessionTokens,
      clock: helpers.runtime.clock,
    },
    rawToken,
  );
  if (active === null) {
    return { cookies, isSecure, webOrigin: config.webOrigin };
  }

  return {
    ownerId: active.actor.userId,
    cookies,
    isSecure,
    webOrigin: config.webOrigin,
  };
}

export function registerDeletionRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;
  const verifiedDeleteSession = new WeakMap<Request, SessionCheckSuccess>();

  instance.use(
    "/api/v1/users/me",
    async (c: AppContext, next: Next): Promise<Response | undefined> => {
      if (c.req.method !== "DELETE") {
        await next();
        return;
      }
      const sessionCheck = await helpers.requireActiveSession(c);
      if (!sessionCheck.ok) {
        return sessionCheck.response;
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
      verifiedDeleteSession.set(c.req.raw, sessionCheck);
      await next();
    },
  );

  instance.openapi(startDeletionRoute, async (c) => {
    setNoStoreHeaders(c);
    const sessionCheck = verifiedDeleteSession.get(c.req.raw);
    if (sessionCheck === undefined) {
      return unauthResponse(c, resolveRequestId);
    }

    const deps = await runtime.resolvePhase7Deps();
    if (deps === null) {
      return unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const result = await startAccountDeletion(
      {
        jobs: deps.deletionJobRepo,
        executor: deps.deletionExecutor,
        tokens: deps.deletionTokenPort,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
      },
      sessionCheck.active.actor.userId,
      {
        confirmAccountDeletion: body.confirmAccountDeletion,
        confirmDeleteManagedDriveFiles: body.confirmDeleteManagedDriveFiles,
      },
    );

    if (result.job.state === "completed") {
      c.header("Set-Cookie", buildClearSessionCookie(sessionCheck.isSecure), { append: true });
      c.header("Set-Cookie", buildClearCsrfCookie(sessionCheck.isSecure), { append: true });
    }

    const requestId = resolveRequestId(c);
    return c.json({ data: toStartDeletionResponseDataDto(result), meta: { requestId } }, 200);
  });

  instance.openapi(getDeletionStatusRoute, async (c) => {
    setNoStoreHeaders(c);
    const deps = await runtime.resolvePhase7Deps();
    if (deps === null) {
      return unconfiguredResponse(c, resolveRequestId);
    }

    const headerToken = extractResumeTokenHeader(c);
    const sessionInfo = await resolveOptionalSessionOwnerId(c, helpers);

    if (headerToken === undefined && sessionInfo.ownerId === undefined) {
      return unauthResponse(c, resolveRequestId);
    }

    const result = await getAccountDeletionStatus(
      {
        jobs: deps.deletionJobRepo,
        tokens: deps.deletionTokenPort,
        clock: runtime.clock,
      },
      {
        ownerId: sessionInfo.ownerId,
        resumeToken: headerToken,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json({ data: toDeletionStatusDataDto(result), meta: { requestId } }, 200);
  });

  instance.openapi(resumeDeletionRoute, async (c) => {
    setNoStoreHeaders(c);
    const deps = await runtime.resolvePhase7Deps();
    if (deps === null) {
      return unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const resumeToken = extractResumeTokenHeader(c) ?? normalizeNonEmptyToken(body?.resumeToken);
    const sessionInfo = await resolveOptionalSessionOwnerId(c, helpers);

    if (resumeToken === undefined) {
      if (sessionInfo.ownerId === undefined) {
        return unauthResponse(c, resolveRequestId);
      }
      const csrfResult = helpers.checkDoubleSubmitCsrf(
        c,
        sessionInfo.webOrigin,
        sessionInfo.isSecure,
        sessionInfo.cookies,
      );
      if (!csrfResult.ok) {
        const requestId = resolveRequestId(c);
        return c.json(
          {
            error: {
              code: "CSRF_REJECTED" as const,
              message: "Security check failed. Please refresh the page and try again.",
              requestId,
            },
          },
          403,
        );
      }
    }

    const result = await resumeAccountDeletion(
      {
        jobs: deps.deletionJobRepo,
        executor: deps.deletionExecutor,
        tokens: deps.deletionTokenPort,
        clock: runtime.clock,
      },
      {
        ownerId: sessionInfo.ownerId,
        resumeToken,
      },
    );

    if (result.job.state === "completed") {
      c.header("Set-Cookie", buildClearSessionCookie(sessionInfo.isSecure), { append: true });
      c.header("Set-Cookie", buildClearCsrfCookie(sessionInfo.isSecure), { append: true });
    }

    const requestId = resolveRequestId(c);
    return c.json({ data: toDeletionStatusDataDto(result), meta: { requestId } }, 200);
  });
}
