import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { getBookReview, upsertBookReview } from "@lector/application";
import {
  BookReviewEnvelopeSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
  UpsertBookReviewRequestSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { z } from "zod";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toBookReviewDto } from "./phase7-mappers.js";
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

const BookIdParamSchema = z
  .object({
    bookId: PublicIdSchema,
  })
  .strict();

const getBookReviewRoute = createRoute({
  method: "get",
  path: "/api/v1/books/{bookId}/review",
  tags: ["Reviews"],
  summary: "Get the authenticated user's private review for a book",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Private book review or null if none exists",
      content: { "application/json": { schema: BookReviewEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const putBookReviewRoute = createRoute({
  method: "put",
  path: "/api/v1/books/{bookId}/review",
  tags: ["Reviews"],
  summary: "Create or update the authenticated user's private review for a book",
  request: {
    params: BookIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpsertBookReviewRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Saved private book review",
      content: { "application/json": { schema: BookReviewEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or account deleting", content: errorContent },
    404: { description: "Book not found", content: errorContent },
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
        message: "Review service is not configured.",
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

export function registerReviewRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const reviewGuard = async (c: AppContext, next: Next): Promise<Response | void> => {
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

  instance.use("/api/v1/books/:bookId/review", reviewGuard);

  instance.openapi(getBookReviewRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const review = await getBookReview(
      { books: ctx.deps.books, reviews: ctx.deps.reviewRepo },
      ctx.session.active.actor.userId,
      bookId,
    );

    const requestId = resolveRequestId(c);
    return c.json(
      { data: review === null ? null : toBookReviewDto(review), meta: { requestId } },
      200,
    );
  });

  instance.openapi(putBookReviewRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const body = c.req.valid("json");
    const saved = await upsertBookReview(
      {
        books: ctx.deps.books,
        reviews: ctx.deps.reviewRepo,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
      },
      ctx.session.active.actor.userId,
      bookId,
      {
        rating: body.rating,
        note: body.note === null ? undefined : body.note,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json({ data: toBookReviewDto(saved), meta: { requestId } }, 200);
  });
}
