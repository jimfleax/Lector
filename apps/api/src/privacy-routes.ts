import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { getPrivacySettings, updatePrivacySettings } from "@lector/application";
import {
  ErrorEnvelopeSchema,
  PrivacySettingsEnvelopeSchema,
  UpdatePrivacySettingsRequestSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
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

const getPrivacyRoute = createRoute({
  method: "get",
  path: "/api/v1/users/me/privacy",
  tags: ["Privacy"],
  summary: "Get privacy settings for the authenticated user",
  responses: {
    200: {
      description: "Current privacy settings",
      content: { "application/json": { schema: PrivacySettingsEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "User not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchPrivacyRoute = createRoute({
  method: "patch",
  path: "/api/v1/users/me/privacy",
  tags: ["Privacy"],
  summary: "Update privacy settings for the authenticated user",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: UpdatePrivacySettingsRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated privacy settings",
      content: { "application/json": { schema: PrivacySettingsEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or account deleting", content: errorContent },
    404: { description: "User not found", content: errorContent },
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
        message: "Privacy service is not configured.",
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

export function registerPrivacyRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const privacyGuard = async (c: AppContext, next: Next): Promise<Response | void> => {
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

  instance.use("/api/v1/users/me/privacy", privacyGuard);

  instance.openapi(getPrivacyRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const privacy = await getPrivacySettings(
      { users: ctx.deps.users },
      ctx.session.active.actor.userId,
    );

    const requestId = resolveRequestId(c);
    return c.json({ data: privacy, meta: { requestId } }, 200);
  });

  instance.openapi(patchPrivacyRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const patch: {
      personalizedHome?: boolean;
      includeAiHistoryInExport?: boolean;
      minimalDiagnosticsOnly?: boolean;
      shareAnonymousCrashReports?: boolean;
    } = {};
    if (body.personalizedHome !== undefined) patch.personalizedHome = body.personalizedHome;
    if (body.includeAiHistoryInExport !== undefined) {
      patch.includeAiHistoryInExport = body.includeAiHistoryInExport;
    }
    if (body.minimalDiagnosticsOnly !== undefined) {
      patch.minimalDiagnosticsOnly = body.minimalDiagnosticsOnly;
    }
    if (body.shareAnonymousCrashReports !== undefined) {
      patch.shareAnonymousCrashReports = body.shareAnonymousCrashReports;
    }
    const privacy = await updatePrivacySettings(
      { users: ctx.deps.users, clock: runtime.clock },
      ctx.session.active.actor.userId,
      patch,
    );

    const requestId = resolveRequestId(c);
    return c.json({ data: privacy, meta: { requestId } }, 200);
  });
}
