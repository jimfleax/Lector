import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  getSyncStatus,
  listSyncConflicts,
  pullSyncChanges,
  pushSyncOperations,
  resolveSyncConflict,
} from "@lector/application";
import {
  ErrorEnvelopeSchema,
  PublicIdSchema,
  SyncConflictListEnvelopeSchema,
  SyncConflictListQuerySchema,
  SyncConflictResolveEnvelopeSchema,
  SyncConflictResolveRequestSchema,
  SyncPullQuerySchema,
  SyncPullResponseEnvelopeSchema,
  SyncPushRequestSchema,
  SyncPushResponseEnvelopeSchema,
  SyncStatusResponseEnvelopeSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import type { ResolvedSyncDeps } from "./runtime.js";
import { setNoStoreHeaders } from "./security/cache-headers.js";
import {
  toSyncConflictDto,
  toSyncPullResponseDataDto,
  toSyncPushResponseDataDto,
  toSyncStatusDto,
} from "./sync-mappers.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_SYNC_PUSH_BODY_BYTES = 1024 * 1024; // 1 MiB
const verifiedSessionByContext = new WeakMap<AppContext, SessionCheckSuccess>();

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const ConflictIdParamSchema = z
  .object({
    conflictId: PublicIdSchema,
  })
  .strict();

const pushSyncRoute = createRoute({
  method: "post",
  path: "/api/v1/sync/push",
  tags: ["Sync"],
  summary: "Push a batch of up to 50 offline sync operations (max 1 MiB)",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: SyncPushRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Per-operation sync push results",
      content: { "application/json": { schema: SyncPushResponseEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    413: { description: "Payload exceeds 1 MiB limit", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const pullSyncRoute = createRoute({
  method: "get",
  path: "/api/v1/sync/pull",
  tags: ["Sync"],
  summary: "Pull entity changes strictly after an opaque base64url watermark cursor",
  request: {
    query: SyncPullQuerySchema,
  },
  responses: {
    200: {
      description: "Incremental sync changes",
      content: { "application/json": { schema: SyncPullResponseEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getSyncStatusRoute = createRoute({
  method: "get",
  path: "/api/v1/sync/status",
  tags: ["Sync"],
  summary: "Get server sync status and open conflict count",
  responses: {
    200: {
      description: "Current sync status",
      content: { "application/json": { schema: SyncStatusResponseEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const listSyncConflictsRoute = createRoute({
  method: "get",
  path: "/api/v1/sync/conflicts",
  tags: ["Sync"],
  summary: "List sync conflicts for the authenticated user",
  request: {
    query: SyncConflictListQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated list of sync conflicts",
      content: { "application/json": { schema: SyncConflictListEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const resolveSyncConflictRoute = createRoute({
  method: "post",
  path: "/api/v1/sync/conflicts/{conflictId}/resolve",
  tags: ["Sync"],
  summary: "Resolve a sync conflict with optimistic server revision check",
  request: {
    params: ConflictIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: SyncConflictResolveRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Resolved sync conflict",
      content: { "application/json": { schema: SyncConflictResolveEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Conflict not found", content: errorContent },
    409: { description: "Stale expectedServerRevision or already resolved", content: errorContent },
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
        message: "Sync isn't available right now. Please try again later.",
        requestId,
      },
    },
    503,
  );
}

function payloadTooLargeResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code: "PAYLOAD_TOO_LARGE" as const,
        message: "Too many changes to sync at once (maximum 1 MB). Please try syncing fewer changes.",
        requestId,
      },
    },
    413,
  );
}

async function requireSyncContext(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<
  | {
      readonly ok: true;
      readonly session: SessionCheckSuccess;
      readonly deps: ResolvedSyncDeps;
    }
  | { readonly ok: false; readonly status: 401 | 503 }
> {
  const sessionCheck = verifiedSessionByContext.get(c);
  if (sessionCheck === undefined) {
    return { ok: false, status: 401 };
  }

  const deps = await helpers.runtime.resolveSyncDeps();
  if (deps === null) {
    return { ok: false, status: 503 };
  }

  return { ok: true, session: sessionCheck, deps };
}

/**
 * Registers ONLY the 5 sync routes (Gate 0 A2: NO POST /api/v1/sync/ack).
 */
export function registerSyncRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const syncGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
    // Gate 0 A2: keep /api/v1/sync/ack unregistered so it returns 404.
    if (c.req.path === "/api/v1/sync/ack") {
      await next();
      return;
    }

    const sessionCheck = await helpers.requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }
    if (MUTATING_METHODS.has(c.req.method)) {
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
    verifiedSessionByContext.set(c, sessionCheck);
    await next();
  };

  instance.use("/api/v1/sync/*", syncGuard);

  instance.use(
    "/api/v1/sync/push",
    bodyLimit({
      maxSize: MAX_SYNC_PUSH_BODY_BYTES,
      onError: (c) => payloadTooLargeResponse(c as AppContext, resolveRequestId),
    }),
  );

  instance.openapi(pushSyncRoute, async (c) => {
    const ctx = await requireSyncContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const result = await pushSyncOperations(
      {
        ...ctx.deps,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        operations: body.operations,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toSyncPushResponseDataDto(result),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(pullSyncRoute, async (c) => {
    const ctx = await requireSyncContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const result =
      ctx.deps.directPull !== undefined
        ? await ctx.deps.directPull(ctx.session.active.actor.userId, {
            cursor: query.cursor,
            limit: query.limit,
          })
        : await pullSyncChanges(
            {
              ...ctx.deps,
              clock: runtime.clock,
              idGenerator: runtime.idGenerator,
              logger: runtime.logger,
            },
            {
              actor: ctx.session.active.actor,
              cursor: query.cursor,
              limit: query.limit,
            },
          );

    const requestId = resolveRequestId(c);
    setNoStoreHeaders(c);
    return c.json(
      {
        data: toSyncPullResponseDataDto(result),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getSyncStatusRoute, async (c) => {
    const ctx = await requireSyncContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const status = await getSyncStatus(
      {
        ...ctx.deps,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      { actor: ctx.session.active.actor },
    );

    const requestId = resolveRequestId(c);
    setNoStoreHeaders(c);
    return c.json(
      {
        data: toSyncStatusDto(status),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(listSyncConflictsRoute, async (c) => {
    const ctx = await requireSyncContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const page = await listSyncConflicts(
      {
        ...ctx.deps,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        status: query.status,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    setNoStoreHeaders(c);
    return c.json(
      {
        data: page.items.map(toSyncConflictDto),
        meta: { requestId, nextCursor: page.nextCursor },
      },
      200,
    );
  });

  instance.openapi(resolveSyncConflictRoute, async (c) => {
    const ctx = await requireSyncContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { conflictId } = c.req.valid("param");
    const body = c.req.valid("json");
    const resolved = await resolveSyncConflict(
      {
        ...ctx.deps,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        conflictId,
        operationId: body.operationId,
        choice: body.choice,
        expectedServerRevision: body.expectedServerRevision,
        mergedPayload: body.mergedPayload,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toSyncConflictDto(resolved),
        meta: { requestId },
      },
      200,
    );
  });
}
