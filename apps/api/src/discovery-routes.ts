import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  getDiscoverySuggestions,
  getSession,
  getSuggestedCatalogBooks,
  getUserInterests,
  updateUserInterests,
} from "@lector/application";
import {
  DiscoverySuggestionsEnvelopeSchema,
  DiscoverySuggestionsQuerySchema,
  ErrorEnvelopeSchema,
  InterestsEnvelopeSchema,
  ReadingQuoteEnvelopeSchema,
  ReadingQuoteQuerySchema,
  UpdateInterestsRequestSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { toDiscoverySuggestionsFromCatalog } from "./catalog-mappers.js";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toDiscoverySuggestionsDataDto, toInterestsDataDto } from "./phase7-mappers.js";
import { type ResolvedPhase7Deps, shouldUseSecureCookies } from "./runtime.js";
import { setNoStoreHeaders, setPrivateRevalidateHeaders } from "./security/cache-headers.js";
import { getSessionCookieName, parseCookies } from "./security/index.js";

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

const getInterestsRoute = createRoute({
  method: "get",
  path: "/api/v1/interests",
  tags: ["Discovery"],
  summary: "Get selected reading interests and available taxonomy",
  responses: {
    200: {
      description: "User interests and taxonomy",
      content: { "application/json": { schema: InterestsEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "User not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const putInterestsRoute = createRoute({
  method: "put",
  path: "/api/v1/interests",
  tags: ["Discovery"],
  summary: "Update selected reading interests",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: UpdateInterestsRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated user interests and taxonomy",
      content: { "application/json": { schema: InterestsEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "User not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getDiscoverQuoteRoute = createRoute({
  method: "get",
  path: "/api/v1/discover/quote",
  tags: ["Discovery"],
  summary: "Get a daily cached reading quote (proxied from API Ninjas with curated fallback)",
  request: {
    query: ReadingQuoteQuerySchema,
  },
  responses: {
    200: {
      description: "Reading quote",
      content: { "application/json": { schema: ReadingQuoteEnvelopeSchema } },
    },
  },
});

const getDiscoverSuggestionsRoute = createRoute({
  method: "get",
  path: "/api/v1/discover/suggestions",
  tags: ["Discovery"],
  summary: "Get curated public-domain book suggestions ranked by user interests",
  request: {
    query: DiscoverySuggestionsQuerySchema,
  },
  responses: {
    200: {
      description: "Discovery suggestions",
      content: { "application/json": { schema: DiscoverySuggestionsEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "User not found", content: errorContent },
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
        message: "Book recommendations aren't available right now. Please try again later.",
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

export function registerDiscoveryRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const discoveryGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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

  instance.use("/api/v1/interests", discoveryGuard);
  instance.use("/api/v1/discover/suggestions", discoveryGuard);

  instance.openapi(getDiscoverQuoteRoute, async (c) => {
    const query = c.req.valid("query");
    // Only authenticated sessions may bypass the daily cache via ?refresh=true.
    let allowRefresh = false;
    if (query.refresh) {
      const config = runtime.getConfig();
      const isSecure = shouldUseSecureCookies(config);
      const cookies = parseCookies(c.req.header("cookie"));
      const rawToken = cookies[getSessionCookieName(isSecure)] ?? "";
      if (rawToken.length > 0) {
        const authDeps = await runtime.resolveAuthDeps();
        if (authDeps !== null) {
          const active = await getSession(
            {
              users: authDeps.users,
              sessions: authDeps.sessions,
              sessionTokens: authDeps.sessionTokens,
              clock: runtime.clock,
            },
            rawToken,
          );
          allowRefresh = active !== null;
        }
      }
    }
    const quote = await runtime.getReadingQuoteService().getQuote({ refresh: allowRefresh });
    const requestId = resolveRequestId(c);
    if (allowRefresh) {
      setNoStoreHeaders(c);
    } else {
      c.header(
        "Cache-Control",
        "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
      );
    }
    return c.json({ data: quote, meta: { requestId } }, 200);
  });

  instance.openapi(getInterestsRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const result = await getUserInterests(
      { users: ctx.deps.users, catalog: ctx.deps.catalogPort },
      ctx.session.active.actor.userId,
    );

    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);
    return c.json({ data: toInterestsDataDto(result), meta: { requestId } }, 200);
  });

  instance.openapi(putInterestsRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const result = await updateUserInterests(
      { users: ctx.deps.users, catalog: ctx.deps.catalogPort, clock: runtime.clock },
      ctx.session.active.actor.userId,
      body.interests,
    );

    const requestId = resolveRequestId(c);
    return c.json({ data: toInterestsDataDto(result), meta: { requestId } }, 200);
  });

  instance.openapi(getDiscoverSuggestionsRoute, async (c) => {
    const ctx = await requirePhase7Context(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const requestId = resolveRequestId(c);
    setPrivateRevalidateHeaders(c);

    const catalogDeps = await runtime.resolveCatalogDeps();
    if (catalogDeps !== null) {
      const catalogResult = await getSuggestedCatalogBooks(
        {
          entries: catalogDeps.entryRepo,
          bookLookup: catalogDeps.bookLookupPort,
          clock: runtime.clock,
          logger: catalogDeps.logger,
        },
        ctx.session.active.actor.userId,
        {
          topics: query.interests
            ? query.interests
                .split(",")
                .map((item) => item.trim())
                .filter((item) => item.length > 0)
            : undefined,
          limit: query.limit,
        },
        {
          userInterests: ctx.session.active.user.interests,
        },
      );

      if (catalogResult.items.length > 0) {
        return c.json(
          {
            data: toDiscoverySuggestionsFromCatalog(
              "open-catalog-v1",
              ctx.session.active.user.interests,
              catalogResult.items,
            ),
            meta: { requestId },
          },
          200,
        );
      }
    }

    const result = await getDiscoverySuggestions(
      { users: ctx.deps.users, catalog: ctx.deps.catalogPort },
      ctx.session.active.actor.userId,
      { limit: query.limit },
    );

    const selectedInterestIds = result.personalized ? ctx.session.active.user.interests : [];
    return c.json(
      {
        data: toDiscoverySuggestionsDataDto(
          result.catalogVersion,
          selectedInterestIds,
          result.suggestions,
        ),
        meta: { requestId },
      },
      200,
    );
  });
}
