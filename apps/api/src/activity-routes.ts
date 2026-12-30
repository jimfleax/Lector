import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  getReadingActivity,
  getReadingGoals,
  startReadingSession,
  updateReadingSession,
  upsertReadingGoals,
} from "@lector/application";
import {
  ErrorEnvelopeSchema,
  PublicIdSchema,
  ReadingActivityEnvelopeSchema,
  ReadingActivityQuerySchema,
  ReadingGoalEnvelopeSchema,
  ReadingSessionEnvelopeSchema,
  StartReadingSessionRequestSchema,
  UpdateReadingSessionRequestSchema,
  UpsertReadingGoalRequestSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { z } from "zod";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toActivityStatsDto, toReadingGoalDto, toReadingSessionDto } from "./phase3-mappers.js";
import type { ResolvedPhase3Deps } from "./runtime.js";
import { setPrivateRevalidateHeaders } from "./security/cache-headers.js";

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

const SessionIdParamSchema = z
  .object({
    sessionId: PublicIdSchema,
  })
  .strict();

function parseDateBoundary(value: string, edge: "start" | "end"): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(edge === "start" ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`);
  }
  return new Date(value);
}

const startReadingSessionRoute = createRoute({
  method: "post",
  path: "/api/v1/reading-sessions",
  tags: ["Activity"],
  summary: "Start or record a reading session with capped active duration",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: StartReadingSessionRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "Created reading session",
      content: { "application/json": { schema: ReadingSessionEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    409: { description: "Reading session conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchReadingSessionRoute = createRoute({
  method: "patch",
  path: "/api/v1/reading-sessions/{sessionId}",
  tags: ["Activity"],
  summary: "Update or end an active reading session",
  request: {
    params: SessionIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpdateReadingSessionRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated reading session",
      content: { "application/json": { schema: ReadingSessionEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Reading session not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getReadingActivityRoute = createRoute({
  method: "get",
  path: "/api/v1/reading-activity",
  tags: ["Activity"],
  summary: "Get aggregated reading activity stats and paginated sessions",
  request: {
    query: ReadingActivityQuerySchema,
  },
  responses: {
    200: {
      description: "Reading activity summary and sessions",
      content: { "application/json": { schema: ReadingActivityEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getReadingGoalsRoute = createRoute({
  method: "get",
  path: "/api/v1/reading-goals",
  tags: ["Activity"],
  summary: "Get reading goals for the authenticated user",
  responses: {
    200: {
      description: "Current reading goals",
      content: { "application/json": { schema: ReadingGoalEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const putReadingGoalsRoute = createRoute({
  method: "put",
  path: "/api/v1/reading-goals",
  tags: ["Activity"],
  summary: "Upsert reading goals for the authenticated user",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: UpsertReadingGoalRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Saved reading goals",
      content: { "application/json": { schema: ReadingGoalEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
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
        message: "Reading activity isn't available right now. Please try again later.",
        requestId,
      },
    },
    503,
  );
}

async function requirePhase3Context(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<
  | {
      readonly ok: true;
      readonly session: SessionCheckSuccess;
      readonly deps: ResolvedPhase3Deps;
    }
  | { readonly ok: false; readonly status: 401 | 503 }
> {
  const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
  if (sessionCheck === undefined) {
    return { ok: false, status: 401 };
  }

  const deps = await helpers.runtime.resolvePhase3Deps();
  if (deps === null) {
    return { ok: false, status: 503 };
  }

  return { ok: true, session: sessionCheck, deps };
}

export function registerActivityRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const activityGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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
    verifiedSessionByRequest.set(c.req.raw, sessionCheck);
    await next();
  };

  instance.use("/api/v1/reading-sessions", activityGuard);
  instance.use("/api/v1/reading-sessions/*", activityGuard);
  instance.use("/api/v1/reading-activity", activityGuard);
  instance.use("/api/v1/reading-goals", activityGuard);

  instance.openapi(startReadingSessionRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const startedAt = body.startedAt !== undefined ? new Date(body.startedAt) : runtime.clock.now();
    const endedAt =
      body.endedAt === null
        ? null
        : body.endedAt !== undefined
          ? new Date(body.endedAt)
          : undefined;

    const created = await startReadingSession(
      {
        books: ctx.deps.books,
        sessions: ctx.deps.readingSessions,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        publicId: body.publicId,
        bookId: body.bookId,
        deviceId: body.deviceId,
        startedAt,
        endedAt,
        durationMs: body.durationMs,
        activeEventCount: body.activeEventCount,
        idleCapSeconds: body.idleCapSeconds,
        startProgress: body.startProgress,
        endProgress: body.endProgress,
        pagesRead: body.pagesRead,
        source: body.source,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toReadingSessionDto(created),
        meta: { requestId },
      },
      201,
    );
  });

  instance.openapi(patchReadingSessionRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { sessionId } = c.req.valid("param");
    const body = c.req.valid("json");
    const endedAt =
      body.endedAt === null
        ? null
        : body.endedAt !== undefined
          ? new Date(body.endedAt)
          : undefined;

    const updated = await updateReadingSession(
      {
        sessions: ctx.deps.readingSessions,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        sessionId,
        endedAt,
        durationMs: body.durationMs,
        activeEventCount: body.activeEventCount,
        idleCapSeconds: body.idleCapSeconds,
        endProgress: body.endProgress,
        pagesRead: body.pagesRead,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toReadingSessionDto(updated),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getReadingActivityRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const result = await getReadingActivity(
      {
        books: ctx.deps.books,
        sessions: ctx.deps.readingSessions,
        goals: ctx.deps.readingGoals,
        clock: runtime.clock,
      },
      {
        actor: ctx.session.active.actor,
        from: query.from !== undefined ? parseDateBoundary(query.from, "start") : undefined,
        to: query.to !== undefined ? parseDateBoundary(query.to, "end") : undefined,
        bookId: query.bookId,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    const summary = toActivityStatsDto(result.stats);
    if (result.longestStreakDays !== undefined) {
      summary.longestStreakDays = result.longestStreakDays;
    }
    if (result.avgDailyMinutes !== undefined) {
      summary.avgDailyMinutes = result.avgDailyMinutes;
    }
    if (result.formatBreakdown !== undefined) {
      summary.formatBreakdown = result.formatBreakdown.map((item) => ({ ...item }));
    }
    if (result.bookBreakdown !== undefined) {
      summary.bookBreakdown = result.bookBreakdown.map((item) => ({ ...item }));
    }

    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: {
          summary,
          sessions: result.sessions.map(toReadingSessionDto),
        },
        meta: { requestId, nextCursor: result.nextCursor },
      },
      200,
    );
  });

  instance.openapi(getReadingGoalsRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const goals = await getReadingGoals(
      { goals: ctx.deps.readingGoals, clock: runtime.clock },
      { actor: ctx.session.active.actor },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: toReadingGoalDto(goals),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(putReadingGoalsRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const saved = await upsertReadingGoals(
      {
        goals: ctx.deps.readingGoals,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        dailyTargetMinutes: body.dailyTargetMinutes === null ? undefined : body.dailyTargetMinutes,
        weeklyTargetMinutes:
          body.weeklyTargetMinutes === null ? undefined : body.weeklyTargetMinutes,
        dailyTargetPages: body.dailyTargetPages === null ? undefined : body.dailyTargetPages,
        weeklyTargetPages: body.weeklyTargetPages === null ? undefined : body.weeklyTargetPages,
        timezone: body.timezone,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toReadingGoalDto(saved),
        meta: { requestId },
      },
      200,
    );
  });
}
