import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  ValidationError,
  addBookToCollection,
  createBook,
  createCollection,
  deleteBook,
  deleteCollection,
  getBook,
  getBookPreferences,
  getReadingProgress,
  type getSession,
  listBooks,
  listCollections,
  removeBookFromCollection,
  updateBook,
  updateBookPreferences,
  updateCollection,
  upsertReadingProgress,
} from "@lector/application";
import {
  BookEnvelopeSchema,
  BookListEnvelopeSchema,
  BookListQuerySchema,
  BookPreferencesEnvelopeSchema,
  CollectionEnvelopeSchema,
  CollectionListEnvelopeSchema,
  CollectionMembershipEnvelopeSchema,
  CreateBookRequestSchema,
  CreateCollectionRequestSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
  ReadingProgressEnvelopeSchema,
  UpdateBookPreferencesRequestSchema,
  UpdateBookRequestSchema,
  UpdateCollectionRequestSchema,
  UpsertReadingProgressRequestSchema,
  createDataEnvelopeSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { z } from "zod";
import {
  toBookDto,
  toBookPreferencesDto,
  toCollectionDto,
  toCollectionMembershipDto,
  toDefaultBookPreferencesDto,
  toDefaultReadingProgressDto,
  toReadingProgressDto,
} from "./mappers.js";
import type { AppConfig, LazyRuntime, ResolvedAuthDeps, ResolvedLibraryDeps } from "./runtime.js";
import { setPrivateRevalidateHeaders } from "./security/cache-headers.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

type ActiveSession = NonNullable<Awaited<ReturnType<typeof getSession>>>;

export interface SessionCheckSuccess {
  readonly ok: true;
  readonly authDeps: ResolvedAuthDeps;
  readonly config: AppConfig;
  readonly isSecure: boolean;
  readonly cookies: Record<string, string>;
  readonly active: ActiveSession;
}

type ErrorResponsePayload = {
  error: {
    code: "UNAUTHENTICATED" | "CSRF_REJECTED" | "CONFIG_UNAVAILABLE";
    message: string;
    requestId: string;
  };
};

export type SessionCheckResult =
  SessionCheckSuccess | { readonly ok: false; readonly response: Response };

export interface LibraryRouteHelpers {
  readonly runtime: LazyRuntime;
  readonly resolveRequestId: (c: AppContext) => string;
  readonly requireActiveSession: (c: AppContext) => Promise<SessionCheckResult>;
  readonly checkDoubleSubmitCsrf: (
    c: AppContext,
    allowedOrigin: string,
    isSecure: boolean,
    cookies: Record<string, string>,
  ) => { readonly ok: boolean };
  readonly csrfRejectedResponse: (c: AppContext) => Response;
  readonly configUnavailableResponse: (c: AppContext, message: string) => Response;
}

function libraryErrorJson<S extends 401 | 403 | 503>(
  c: AppContext,
  resolveRequestId: (c: AppContext) => string,
  status: S,
  code: ErrorResponsePayload["error"]["code"],
  message: string,
) {
  const requestId = resolveRequestId(c);
  return c.json({ error: { code, message, requestId } }, status);
}

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const DeleteEnvelopeSchema = createDataEnvelopeSchema(
  z
    .object({
      deleted: z.boolean(),
    })
    .strict(),
);

const RemoveMembershipEnvelopeSchema = createDataEnvelopeSchema(
  z
    .object({
      removed: z.boolean(),
    })
    .strict(),
);

const CollectionListQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

const BookIdParamSchema = z
  .object({
    bookId: PublicIdSchema,
  })
  .strict();

const CollectionIdParamSchema = z
  .object({
    collectionId: PublicIdSchema,
  })
  .strict();

const CollectionBookParamsSchema = z
  .object({
    collectionId: PublicIdSchema,
    bookId: PublicIdSchema,
  })
  .strict();

const listBooksRoute = createRoute({
  method: "get",
  path: "/api/v1/books",
  tags: ["Library"],
  summary: "List authenticated user's books",
  request: {
    query: BookListQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated list of books",
      content: { "application/json": { schema: BookListEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const createBookRoute = createRoute({
  method: "post",
  path: "/api/v1/books",
  tags: ["Library"],
  summary: "Create a book metadata record",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateBookRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "Created book metadata",
      content: { "application/json": { schema: BookEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    409: { description: "Book conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getBookRoute = createRoute({
  method: "get",
  path: "/api/v1/books/{bookId}",
  tags: ["Library"],
  summary: "Get a book by ID",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Book metadata",
      content: { "application/json": { schema: BookEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchBookRoute = createRoute({
  method: "patch",
  path: "/api/v1/books/{bookId}",
  tags: ["Library"],
  summary: "Update book metadata",
  request: {
    params: BookIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpdateBookRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated book metadata",
      content: { "application/json": { schema: BookEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    409: { description: "Book conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const deleteBookRoute = createRoute({
  method: "delete",
  path: "/api/v1/books/{bookId}",
  tags: ["Library"],
  summary: "Delete book metadata only (never user files)",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Book metadata deleted",
      content: { "application/json": { schema: DeleteEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getBookPreferencesRoute = createRoute({
  method: "get",
  path: "/api/v1/books/{bookId}/preferences",
  tags: ["Library"],
  summary: "Get per-book reader preferences",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Per-book reader preferences",
      content: { "application/json": { schema: BookPreferencesEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const putBookPreferencesRoute = createRoute({
  method: "put",
  path: "/api/v1/books/{bookId}/preferences",
  tags: ["Library"],
  summary: "Upsert per-book reader preferences",
  request: {
    params: BookIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpdateBookPreferencesRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Saved per-book reader preferences",
      content: { "application/json": { schema: BookPreferencesEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    409: { description: "Preferences conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const listCollectionsRoute = createRoute({
  method: "get",
  path: "/api/v1/collections",
  tags: ["Collections"],
  summary: "List authenticated user's collections",
  request: {
    query: CollectionListQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated list of collections",
      content: { "application/json": { schema: CollectionListEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const createCollectionRoute = createRoute({
  method: "post",
  path: "/api/v1/collections",
  tags: ["Collections"],
  summary: "Create a collection",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CreateCollectionRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "Created collection",
      content: { "application/json": { schema: CollectionEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    409: { description: "Collection conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchCollectionRoute = createRoute({
  method: "patch",
  path: "/api/v1/collections/{collectionId}",
  tags: ["Collections"],
  summary: "Update a collection",
  request: {
    params: CollectionIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpdateCollectionRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated collection",
      content: { "application/json": { schema: CollectionEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Collection not found", content: errorContent },
    409: { description: "Collection conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const deleteCollectionRoute = createRoute({
  method: "delete",
  path: "/api/v1/collections/{collectionId}",
  tags: ["Collections"],
  summary: "Delete a collection without deleting books",
  request: {
    params: CollectionIdParamSchema,
  },
  responses: {
    200: {
      description: "Collection deleted",
      content: { "application/json": { schema: DeleteEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Collection not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const addBookToCollectionRoute = createRoute({
  method: "put",
  path: "/api/v1/collections/{collectionId}/books/{bookId}",
  tags: ["Collections"],
  summary: "Idempotently add a book to a collection",
  request: {
    params: CollectionBookParamsSchema,
  },
  responses: {
    200: {
      description: "Collection membership",
      content: { "application/json": { schema: CollectionMembershipEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Collection or book not found", content: errorContent },
    409: { description: "Membership conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const removeBookFromCollectionRoute = createRoute({
  method: "delete",
  path: "/api/v1/collections/{collectionId}/books/{bookId}",
  tags: ["Collections"],
  summary: "Remove a book from a collection",
  request: {
    params: CollectionBookParamsSchema,
  },
  responses: {
    200: {
      description: "Book removed from collection",
      content: { "application/json": { schema: RemoveMembershipEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Collection not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getReadingProgressRoute = createRoute({
  method: "get",
  path: "/api/v1/books/{bookId}/progress",
  tags: ["Progress"],
  summary: "Get reading progress for a book",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Reading progress",
      content: { "application/json": { schema: ReadingProgressEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const putReadingProgressRoute = createRoute({
  method: "put",
  path: "/api/v1/books/{bookId}/progress",
  tags: ["Progress"],
  summary: "Idempotently upsert reading progress for a book",
  request: {
    params: BookIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: UpsertReadingProgressRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Reading progress state",
      content: { "application/json": { schema: ReadingProgressEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    409: { description: "Progress conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const verifiedSessionByRequest = new WeakMap<Request, SessionCheckSuccess>();

async function requireLibraryContext(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<
  | {
      readonly ok: true;
      readonly session: SessionCheckSuccess;
      readonly library: ResolvedLibraryDeps;
    }
  | { readonly ok: false; readonly status: 401 | 503; readonly response: Response }
> {
  const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
  if (sessionCheck === undefined) {
    return {
      ok: false,
      status: 401,
      response: libraryErrorJson(
        c,
        helpers.resolveRequestId,
        401,
        "UNAUTHENTICATED",
        "Authentication required.",
      ),
    };
  }

  const library = await helpers.runtime.resolveLibraryDeps();
  if (library === null) {
    return {
      ok: false,
      status: 503,
      response: libraryErrorJson(
        c,
        helpers.resolveRequestId,
        503,
        "CONFIG_UNAVAILABLE",
        "Library service is not configured.",
      ),
    };
  }

  return { ok: true, session: sessionCheck, library };
}

function unconfiguredResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  return libraryErrorJson(
    c,
    resolveRequestId,
    503,
    "CONFIG_UNAVAILABLE",
    "Library service is not configured.",
  );
}

function unauthResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  return libraryErrorJson(c, resolveRequestId, 401, "UNAUTHENTICATED", "Authentication required.");
}

export function registerLibraryRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const libraryGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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

  instance.use("/api/v1/books", libraryGuard);
  instance.use("/api/v1/books/*", libraryGuard);
  instance.use("/api/v1/collections", libraryGuard);
  instance.use("/api/v1/collections/*", libraryGuard);

  instance.openapi(listBooksRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const page = await listBooks(
      { books: ctx.library.books },
      {
        actor: ctx.session.active.actor,
        status: query.status,
        format: query.format,
        collectionId: query.collectionId,
        search: query.q,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: page.items.map(toBookDto),
        meta: { requestId, nextCursor: page.nextCursor },
      },
      200,
    );
  });

  instance.openapi(createBookRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const idGenerator =
      body.publicId !== undefined
        ? { generate: () => body.publicId as string }
        : runtime.idGenerator;
    const created = await createBook(
      {
        books: ctx.library.books,
        clock: runtime.clock,
        idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        title: body.title,
        authors: body.authors,
        description: body.description,
        language: body.language,
        format: body.format,
        originalFileName: body.originalFileName,
        fileSizeBytes: body.fileSizeBytes,
        contentFingerprint: body.contentFingerprint,
        cover: body.cover,
        sources: body.sources.map((source) => ({
          kind: source.kind,
          deviceId: source.deviceId,
          driveFileId: source.driveFileId,
          driveRevisionId: source.driveRevisionId,
          isLectorManaged: source.isLectorManaged,
          importedAt: new Date(source.importedAt),
        })),
        status: body.status,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toBookDto(created),
        meta: { requestId },
      },
      201,
    );
  });

  instance.openapi(getBookRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const book = await getBook(
      { books: ctx.library.books },
      { actor: ctx.session.active.actor, bookId },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: toBookDto(book),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(patchBookRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const body = c.req.valid("json");
    const updated = await updateBook(
      {
        books: ctx.library.books,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        bookId,
        title: body.title,
        authors: body.authors,
        description: body.description === null ? undefined : body.description,
        language: body.language === null ? undefined : body.language,
        cover: body.cover === null ? undefined : body.cover,
        status: body.status,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toBookDto(updated),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(deleteBookRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const result = await deleteBook(
      {
        books: ctx.library.books,
        memberships: ctx.library.memberships,
        progress: ctx.library.progress,
        preferences: ctx.library.preferences,
        logger: runtime.logger,
      },
      { actor: ctx.session.active.actor, bookId },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: { deleted: result.deleted },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getBookPreferencesRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const book = await getBook(
      { books: ctx.library.books },
      { actor: ctx.session.active.actor, bookId },
    );
    const prefs = await getBookPreferences(
      { books: ctx.library.books, preferences: ctx.library.preferences },
      { actor: ctx.session.active.actor, bookId },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: prefs === null ? toDefaultBookPreferencesDto(book) : toBookPreferencesDto(prefs),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(putBookPreferencesRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const body = c.req.valid("json");
    if (body.theme === "sepia") {
      // Intentionally kept for backward compatibility; BookThemeSchema retains "sepia" for client mapping.
      throw new ValidationError("That theme isn't supported.");
    }

    const saved = await updateBookPreferences(
      {
        books: ctx.library.books,
        preferences: ctx.library.preferences,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        bookId,
        epubLayout: body.layout,
        fontFamily: body.fontFamily,
        fontSize: body.fontSize,
        lineHeight: body.lineHeight,
        margins: body.margin,
        theme: body.theme,
        readingSpeed:
          body.readingSpeed === null
            ? null
            : body.readingSpeed !== undefined
              ? {
                  emaWpm: body.readingSpeed.emaWpm,
                  recentWpms: [...body.readingSpeed.recentWpms],
                  sampleCount: body.readingSpeed.sampleCount,
                  globalBaselineWpm: body.readingSpeed.globalBaselineWpm,
                  updatedAt: new Date(body.readingSpeed.updatedAt),
                }
              : undefined,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toBookPreferencesDto(saved),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(listCollectionsRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const page = await listCollections(
      { collections: ctx.library.collections },
      {
        actor: ctx.session.active.actor,
        cursor: query.cursor,
        limit: query.limit,
      },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data: page.items.map(toCollectionDto),
        meta: { requestId, nextCursor: page.nextCursor },
      },
      200,
    );
  });

  instance.openapi(createCollectionRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const idGenerator =
      body.publicId !== undefined
        ? { generate: () => body.publicId as string }
        : runtime.idGenerator;
    const created = await createCollection(
      {
        collections: ctx.library.collections,
        clock: runtime.clock,
        idGenerator,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        name: body.name,
        description: body.description,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toCollectionDto(created),
        meta: { requestId },
      },
      201,
    );
  });

  instance.openapi(patchCollectionRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { collectionId } = c.req.valid("param");
    const body = c.req.valid("json");
    const updated = await updateCollection(
      {
        collections: ctx.library.collections,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        collectionId,
        name: body.name,
        description: body.description === null ? undefined : body.description,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toCollectionDto(updated),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(deleteCollectionRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { collectionId } = c.req.valid("param");
    const result = await deleteCollection(
      {
        collections: ctx.library.collections,
        memberships: ctx.library.memberships,
        logger: runtime.logger,
      },
      { actor: ctx.session.active.actor, collectionId },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: { deleted: result.deleted },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(addBookToCollectionRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { collectionId, bookId } = c.req.valid("param");
    const membership = await addBookToCollection(
      {
        collections: ctx.library.collections,
        books: ctx.library.books,
        memberships: ctx.library.memberships,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        collectionId,
        bookId,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toCollectionMembershipDto(membership),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(removeBookFromCollectionRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { collectionId, bookId } = c.req.valid("param");
    const result = await removeBookFromCollection(
      {
        collections: ctx.library.collections,
        memberships: ctx.library.memberships,
        logger: runtime.logger,
      },
      {
        actor: ctx.session.active.actor,
        collectionId,
        bookId,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: { removed: result.removed },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getReadingProgressRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const book = await getBook(
      { books: ctx.library.books },
      { actor: ctx.session.active.actor, bookId },
    );
    const progress = await getReadingProgress(
      { books: ctx.library.books, progress: ctx.library.progress },
      { actor: ctx.session.active.actor, bookId },
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json(
      {
        data:
          progress === null ? toDefaultReadingProgressDto(book) : toReadingProgressDto(progress),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(putReadingProgressRoute, async (c) => {
    const ctx = await requireLibraryContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const body = c.req.valid("json");
    const lastReadAt =
      body.clientTimestamp !== undefined ? new Date(body.clientTimestamp) : runtime.clock.now();

    let result: Awaited<ReturnType<typeof upsertReadingProgress>>;
    if (body.revision !== undefined) {
      result = await upsertReadingProgress(
        {
          books: ctx.library.books,
          progress: ctx.library.progress,
          clock: runtime.clock,
          logger: runtime.logger,
        },
        {
          actor: ctx.session.active.actor,
          bookId,
          progress: body.progress,
          location: body.anchor as Readonly<Record<string, unknown>> | undefined,
          lastReadAt,
          sourceDeviceId: body.sourceDeviceId,
          revision: body.revision,
        },
      );
    } else {
      // Bound retry loop for concurrent revisionless updates (true atomic increment lives in persistence).
      const MAX_AUTO_REVISION_ATTEMPTS = 3;
      let latestResult: Awaited<ReturnType<typeof upsertReadingProgress>> | undefined;
      for (let attempt = 0; attempt < MAX_AUTO_REVISION_ATTEMPTS; attempt += 1) {
        const existing = await getReadingProgress(
          { books: ctx.library.books, progress: ctx.library.progress },
          { actor: ctx.session.active.actor, bookId },
        );
        const candidateRevision = existing === null ? 0 : existing.revision + 1;
        latestResult = await upsertReadingProgress(
          {
            books: ctx.library.books,
            progress: ctx.library.progress,
            clock: runtime.clock,
            logger: runtime.logger,
          },
          {
            actor: ctx.session.active.actor,
            bookId,
            progress: body.progress,
            location: body.anchor as Readonly<Record<string, unknown>> | undefined,
            lastReadAt,
            sourceDeviceId: body.sourceDeviceId,
            revision: candidateRevision,
          },
        );
        if (latestResult.applied || latestResult.progress.revision < candidateRevision) {
          break;
        }
      }
      if (latestResult === undefined) {
        throw new Error("Reading progress update did not execute");
      }
      result = latestResult;
    }

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toReadingProgressDto(result.progress),
        meta: { requestId },
      },
      200,
    );
  });
}
