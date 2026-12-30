import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  updateAnnotation,
} from "@lector/application";
import {
  AnnotationEnvelopeSchema,
  AnnotationListEnvelopeSchema,
  AnnotationListQuerySchema,
  CreateAnnotationRequestSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
  TombstoneDeleteEnvelopeSchema,
  UpdateAnnotationRequestSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { z } from "zod";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toAnnotationDto, toTombstoneDeleteDto } from "./phase3-mappers.js";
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

const AnnotationIdParamSchema = z
  .object({
    annotationId: PublicIdSchema,
  })
  .strict();

const BookIdParamSchema = z
  .object({
    bookId: PublicIdSchema,
  })
  .strict();

const BookAnnotationsListQuerySchema = AnnotationListQuerySchema.omit({ bookId: true }).strict();

const DeleteRevisionQuerySchema = z
  .object({
    baseRevision: z.coerce.number().int().min(1).optional(),
  })
  .strict();

const listAnnotationsRoute = createRoute({
  method: "get",
  path: "/api/v1/annotations",
  tags: ["Annotations"],
  summary: "List annotations across books for the authenticated user",
  request: {
    query: AnnotationListQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated list of annotations",
      content: { "application/json": { schema: AnnotationListEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const listBookAnnotationsRoute = createRoute({
  method: "get",
  path: "/api/v1/books/{bookId}/annotations",
  tags: ["Annotations"],
  summary: "List annotations for a specific book",
  request: {
    params: BookIdParamSchema,
    query: BookAnnotationsListQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated list of book annotations",
      content: { "application/json": { schema: AnnotationListEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const createAnnotationRoute = createRoute({
  method: "post",
  path: "/api/v1/annotations",
  tags: ["Annotations"],
  summary: "Create a highlight, note, or bookmark annotation",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateAnnotationRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "Created annotation",
      content: { "application/json": { schema: AnnotationEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    409: { description: "Annotation conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchAnnotationRoute = createRoute({
  method: "patch",
  path: "/api/v1/annotations/{annotationId}",
  tags: ["Annotations"],
  summary: "Update an annotation with optional optimistic concurrency check",
  request: {
    params: AnnotationIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpdateAnnotationRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated annotation",
      content: { "application/json": { schema: AnnotationEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Annotation not found", content: errorContent },
    409: { description: "Revision conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const deleteAnnotationRoute = createRoute({
  method: "delete",
  path: "/api/v1/annotations/{annotationId}",
  tags: ["Annotations"],
  summary: "Soft-delete an annotation by writing a tombstone",
  request: {
    params: AnnotationIdParamSchema,
    query: DeleteRevisionQuerySchema,
  },
  responses: {
    200: {
      description: "Annotation tombstoned",
      content: { "application/json": { schema: TombstoneDeleteEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Annotation not found", content: errorContent },
    409: { description: "Revision conflict", content: errorContent },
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
        message: "Highlights and notes aren't available right now. Please try again later.",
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

export function registerAnnotationRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const annotationGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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

  instance.use("/api/v1/annotations", annotationGuard);
  instance.use("/api/v1/annotations/*", annotationGuard);
  instance.use("/api/v1/books/:bookId/annotations", annotationGuard);

  instance.openapi(listAnnotationsRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const page = await listAnnotations(
      { books: ctx.deps.books, annotations: ctx.deps.annotations },
      {
        actor: ctx.session.active.actor,
        bookId: query.bookId,
        type: query.type,
        query: query.q,
        anchorState: query.anchorState,
        includeDeleted: query.includeDeleted,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: page.items.map(toAnnotationDto),
        meta: { requestId, nextCursor: page.nextCursor },
      },
      200,
    );
  });

  instance.openapi(listBookAnnotationsRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const query = c.req.valid("query");
    const page = await listAnnotations(
      { books: ctx.deps.books, annotations: ctx.deps.annotations },
      {
        actor: ctx.session.active.actor,
        bookId,
        type: query.type,
        query: query.q,
        anchorState: query.anchorState,
        includeDeleted: query.includeDeleted,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: page.items.map(toAnnotationDto),
        meta: { requestId, nextCursor: page.nextCursor },
      },
      200,
    );
  });

  instance.openapi(createAnnotationRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const created = await createAnnotation(
      {
        books: ctx.deps.books,
        annotations: ctx.deps.annotations,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        publicId: body.publicId,
        bookId: body.bookId,
        type: body.type,
        selectedText: body.selectedText,
        note: body.note,
        location: body.location as Readonly<Record<string, unknown>>,
        color: body.color,
        anchorState: body.anchorState,
        anchorConfidence: body.anchorConfidence,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toAnnotationDto(created),
        meta: { requestId },
      },
      201,
    );
  });

  instance.openapi(patchAnnotationRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { annotationId } = c.req.valid("param");
    const body = c.req.valid("json");
    const updated = await updateAnnotation(
      {
        annotations: ctx.deps.annotations,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        annotationId,
        baseRevision: body.baseRevision,
        selectedText: body.selectedText === null ? undefined : body.selectedText,
        note: body.note === null ? undefined : body.note,
        location: body.location as Readonly<Record<string, unknown>> | undefined,
        color: body.color,
        anchorState: body.anchorState,
        anchorConfidence: body.anchorConfidence === null ? undefined : body.anchorConfidence,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toAnnotationDto(updated),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(deleteAnnotationRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { annotationId } = c.req.valid("param");
    const query = c.req.valid("query");
    const deleted = await deleteAnnotation(
      {
        annotations: ctx.deps.annotations,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        annotationId,
        baseRevision: query.baseRevision,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toTombstoneDeleteDto(deleted),
        meta: { requestId },
      },
      200,
    );
  });
}
