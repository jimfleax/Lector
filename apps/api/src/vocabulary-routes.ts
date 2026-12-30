import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  createVocabularyEntry,
  deleteVocabularyEntry,
  listVocabularyEntries,
  updateVocabularyEntry,
} from "@lector/application";
import {
  CreateVocabularyRequestSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
  TombstoneDeleteEnvelopeSchema,
  UpdateVocabularyRequestSchema,
  VocabularyEnvelopeSchema,
  VocabularyListEnvelopeSchema,
  VocabularyListQuerySchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { z } from "zod";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toTombstoneDeleteDto, toVocabularyEntryDto } from "./phase3-mappers.js";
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

const EntryIdParamSchema = z
  .object({
    entryId: PublicIdSchema,
  })
  .strict();

const DeleteRevisionQuerySchema = z
  .object({
    baseRevision: z.coerce.number().int().min(1).optional(),
  })
  .strict();

const listVocabularyRoute = createRoute({
  method: "get",
  path: "/api/v1/vocabulary",
  tags: ["Vocabulary"],
  summary: "List vocabulary entries for the authenticated user",
  request: {
    query: VocabularyListQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated list of vocabulary entries",
      content: { "application/json": { schema: VocabularyListEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const createVocabularyRoute = createRoute({
  method: "post",
  path: "/api/v1/vocabulary",
  tags: ["Vocabulary"],
  summary: "Create a vocabulary entry",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateVocabularyRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "Created vocabulary entry",
      content: { "application/json": { schema: VocabularyEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book or source annotation not found", content: errorContent },
    409: { description: "Vocabulary entry conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchVocabularyRoute = createRoute({
  method: "patch",
  path: "/api/v1/vocabulary/{entryId}",
  tags: ["Vocabulary"],
  summary: "Update a vocabulary entry with optional optimistic concurrency check",
  request: {
    params: EntryIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpdateVocabularyRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated vocabulary entry",
      content: { "application/json": { schema: VocabularyEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Entry, book, or source annotation not found", content: errorContent },
    409: { description: "Revision conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const deleteVocabularyRoute = createRoute({
  method: "delete",
  path: "/api/v1/vocabulary/{entryId}",
  tags: ["Vocabulary"],
  summary: "Soft-delete a vocabulary entry by writing a tombstone",
  request: {
    params: EntryIdParamSchema,
    query: DeleteRevisionQuerySchema,
  },
  responses: {
    200: {
      description: "Vocabulary entry tombstoned",
      content: { "application/json": { schema: TombstoneDeleteEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Vocabulary entry not found", content: errorContent },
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
        message: "Vocabulary isn't available right now. Please try again later.",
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

export function registerVocabularyRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const vocabGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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

  instance.use("/api/v1/vocabulary", vocabGuard);
  instance.use("/api/v1/vocabulary/*", vocabGuard);

  instance.openapi(listVocabularyRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const page = await listVocabularyEntries(
      { books: ctx.deps.books, vocabulary: ctx.deps.vocabulary },
      {
        actor: ctx.session.active.actor,
        bookId: query.bookId,
        reviewStatus: query.reviewStatus,
        query: query.q,
        includeDeleted: query.includeDeleted,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: page.items.map(toVocabularyEntryDto),
        meta: { requestId, nextCursor: page.nextCursor },
      },
      200,
    );
  });

  instance.openapi(createVocabularyRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const created = await createVocabularyEntry(
      {
        books: ctx.deps.books,
        annotations: ctx.deps.annotations,
        vocabulary: ctx.deps.vocabulary,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        publicId: body.publicId,
        bookId: body.bookId,
        term: body.term,
        language: body.language,
        context: body.context,
        note: body.note,
        aiDefinition: body.aiDefinition,
        sourceAnnotationId: body.sourceAnnotationId,
        reviewStatus: body.reviewStatus,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toVocabularyEntryDto(created),
        meta: { requestId },
      },
      201,
    );
  });

  instance.openapi(patchVocabularyRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { entryId } = c.req.valid("param");
    const body = c.req.valid("json");
    const updated = await updateVocabularyEntry(
      {
        books: ctx.deps.books,
        annotations: ctx.deps.annotations,
        vocabulary: ctx.deps.vocabulary,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        entryId,
        baseRevision: body.baseRevision,
        bookId: body.bookId === null ? undefined : body.bookId,
        term: body.term,
        language: body.language === null ? undefined : body.language,
        context: body.context === null ? undefined : body.context,
        note: body.note === null ? undefined : body.note,
        aiDefinition: body.aiDefinition,
        sourceAnnotationId: body.sourceAnnotationId === null ? undefined : body.sourceAnnotationId,
        reviewStatus: body.reviewStatus,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toVocabularyEntryDto(updated),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(deleteVocabularyRoute, async (c) => {
    const ctx = await requirePhase3Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { entryId } = c.req.valid("param");
    const query = c.req.valid("query");
    const deleted = await deleteVocabularyEntry(
      {
        vocabulary: ctx.deps.vocabulary,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        entryId,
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
