import { randomUUID } from "node:crypto";
import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  AiServiceError,
  CatalogServiceError,
  getMyProfile,
  getSession,
  logout,
  refreshSession,
  signInWithGoogle,
  updateMyProfile,
} from "@lector/application";
import {
  AuthLogoutEnvelopeSchema,
  AuthSessionEnvelopeSchema,
  AuthenticatedSessionEnvelopeSchema,
  ErrorEnvelopeSchema,
  GoogleAuthRequestSchema,
  HealthEnvelopeSchema,
  PublicIdSchema,
  UpdateMeRequestSchema,
  UserProfileEnvelopeSchema,
} from "@lector/contracts";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { registerActivityRoutes } from "./activity-routes.js";
import { registerAiRoutes } from "./ai-routes.js";
import { registerAnnotationRoutes } from "./annotation-routes.js";
import { registerCatalogRoutes } from "./catalog-routes.js";
import { registerDeletionRoutes } from "./deletion-routes.js";
import { registerDesktopAuthRoutes } from "./desktop-auth-routes.js";
import { registerDiscoveryRoutes } from "./discovery-routes.js";
import { registerDriveRoutes } from "./drive-routes.js";
import { registerExportRoutes } from "./export-routes.js";
import { registerLibraryRoutes } from "./library-routes.js";
import {
  type MaintenancePurgeTombstonesFn,
  registerMaintenanceRoutes,
} from "./maintenance-routes.js";
import { mapErrorToHttp, toSessionSummary, toUserProfile } from "./mappers.js";
import { registerPrivacyRoutes } from "./privacy-routes.js";
import { registerReviewRoutes } from "./review-routes.js";
import { registerSyncRoutes } from "./sync-routes.js";
import { registerVocabularyRoutes } from "./vocabulary-routes.js";
import {
  PUBLIC_OPENAPI_CACHE,
  respondWithJsonEtag,
  setNoStoreHeaders,
} from "./security/cache-headers.js";
import {
  type CreateAppDeps as BaseCreateAppDeps,
  createLazyRuntime,
  isStrictProduction,
  shouldUseSecureCookies,
} from "./runtime.js";
import {
  buildAllowedOrigins,
  buildClearCsrfCookie,
  buildClearSessionCookie,
  buildCorsMiddleware,
  buildCsrfCookie,
  buildSecurityHeadersMiddleware,
  buildSessionCookie,
  classifyRateLimitGroup,
  createSlidingWindowRateLimiter,
  extractClientIp,
  generateOpaqueToken,
  getCsrfCookieName,
  getSessionCookieName,
  parseCookies,
  validateCsrf,
  validatePreAuthCsrf,
} from "./security/index.js";

const SERVICE_NAME = "lector-api" as const;
const API_VERSION = "0.1.0";
const DB_PING_TIMEOUT_MS = 5000;
const DEFAULT_MAX_BODY_BYTES = 512 * 1024; // 512 KiB default for JSON endpoints
const DRIVE_UPLOAD_PATH_RE = /^\/api\/v1\/integrations\/google-drive\/books\/[^/]+\/upload$/;

export type { AppConfig } from "./runtime.js";
export type {
  MaintenancePurgeBooksCounts,
  MaintenancePurgeCollectionsCounts,
  MaintenancePurgeTombstonesFn,
  MaintenancePurgeTombstonesInput,
  MaintenancePurgeTombstonesResult,
} from "./maintenance-routes.js";

export interface CreateAppDeps extends BaseCreateAppDeps {
  /** Optional CRON_SECRET override for `/api/v1/internal/maintenance/*` routes. */
  readonly cronSecret?: string | undefined;
  /** Optional tombstone purge handler for `/api/v1/internal/maintenance/purge-tombstones`. */
  readonly purgeTombstones?: MaintenancePurgeTombstonesFn | undefined;
}

export const OPENAPI_DOCUMENT_CONFIG = {
  openapi: "3.1.0",
  info: {
    title: "Lector API",
    version: API_VERSION,
    description: "Modular monolith REST API for Lector",
  },
} as const;

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

function resolveRequestId(c: AppContext): string {
  const existing = c.get("requestId");
  if (existing) {
    c.header("X-Request-Id", existing);
    return existing;
  }
  const incoming = c.req.header("x-request-id");
  const parsed = PublicIdSchema.safeParse(incoming);
  const requestId = parsed.success ? parsed.data : randomUUID();
  c.set("requestId", requestId);
  c.header("X-Request-Id", requestId);
  return requestId;
}

function errorResponse<S extends 400 | 401 | 403 | 404 | 409 | 413 | 500 | 503>(
  c: AppContext,
  status: S,
  code:
    | "VALIDATION_ERROR"
    | "UNAUTHENTICATED"
    | "FORBIDDEN"
    | "CSRF_REJECTED"
    | "INVALID_ID_TOKEN"
    | "ACCOUNT_UNAVAILABLE"
    | "CONFIG_UNAVAILABLE"
    | "NOT_FOUND"
    | "PAYLOAD_TOO_LARGE"
    | "INTERNAL_ERROR",
  message: string,
) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code,
        message,
        requestId,
      },
    },
    status,
  );
}

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const healthEnvelopeResponses = {
  200: {
    description: "API health status",
    content: {
      "application/json": {
        schema: HealthEnvelopeSchema,
      },
    },
  },
};

const healthLiveRoute = createRoute({
  method: "get",
  path: "/api/v1/health/live",
  tags: ["Operations"],
  summary: "Liveness check",
  responses: healthEnvelopeResponses,
});

const healthReadyRoute = createRoute({
  method: "get",
  path: "/api/v1/health/ready",
  tags: ["Operations"],
  summary: "Readiness check",
  responses: {
    ...healthEnvelopeResponses,
    503: {
      description: "API not ready",
      content: {
        "application/json": {
          schema: HealthEnvelopeSchema,
        },
      },
    },
  },
});

const healthAliasRoute = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["Operations"],
  summary: "Legacy health alias",
  deprecated: true,
  responses: healthEnvelopeResponses,
});

const authGoogleRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/google",
  tags: ["Auth"],
  summary: "Authenticate with Google ID token",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: GoogleAuthRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Authenticated session created",
      content: {
        "application/json": {
          schema: AuthenticatedSessionEnvelopeSchema,
        },
      },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Invalid Google ID token", content: errorContent },
    403: { description: "CSRF rejected or account unavailable", content: errorContent },
    409: { description: "Account conflict", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const authSessionRoute = createRoute({
  method: "get",
  path: "/api/v1/auth/session",
  tags: ["Auth"],
  summary: "Get current session status",
  responses: {
    200: {
      description: "Current authentication status",
      content: {
        "application/json": {
          schema: AuthSessionEnvelopeSchema,
        },
      },
    },
    503: { description: "Service not configured", content: errorContent },
  },
});

const authSessionRefreshRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/session/refresh",
  tags: ["Auth"],
  summary: "Rotate current session token",
  responses: {
    200: {
      description: "Session rotated",
      content: {
        "application/json": {
          schema: AuthenticatedSessionEnvelopeSchema,
        },
      },
    },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or account unavailable", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const authLogoutRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/logout",
  tags: ["Auth"],
  summary: "Revoke current session and clear cookies",
  responses: {
    200: {
      description: "Session revoked",
      content: {
        "application/json": {
          schema: AuthLogoutEnvelopeSchema,
        },
      },
    },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getMeRoute = createRoute({
  method: "get",
  path: "/api/v1/users/me",
  tags: ["Users"],
  summary: "Get authenticated user profile",
  responses: {
    200: {
      description: "Authenticated user profile",
      content: {
        "application/json": {
          schema: UserProfileEnvelopeSchema,
        },
      },
    },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "User not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const patchMeRoute = createRoute({
  method: "patch",
  path: "/api/v1/users/me",
  tags: ["Users"],
  summary: "Update authenticated user profile and preferences",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: UpdateMeRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated user profile",
      content: {
        "application/json": {
          schema: UserProfileEnvelopeSchema,
        },
      },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    404: { description: "User not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

export function createApp(deps?: CreateAppDeps): OpenAPIHono<{ Variables: AppVariables }> {
  const runtime = createLazyRuntime(deps);

  const instance = new OpenAPIHono<{ Variables: AppVariables }>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const requestId = resolveRequestId(c);
        return c.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Some of the details sent weren't valid. Please try again.",
              requestId,
            },
          },
          400,
        );
      }
      return undefined;
    },
  });

  instance.use("*", async (c, next) => {
    const requestId = resolveRequestId(c);
    await next();
    c.header("X-Request-Id", requestId);
  });

  // SEC-01: Global HTTP security headers (resolved lazily so import never fails on missing prod env).
  const securityHeadersCache = new Map<
    boolean,
    ReturnType<typeof buildSecurityHeadersMiddleware>
  >();
  instance.use("*", async (c, next) => {
    const config = runtime.getConfig();
    const useHsts =
      isStrictProduction(config) ||
      config.apiBaseUrl.startsWith("https://") ||
      config.webOrigin.startsWith("https://");
    let middleware = securityHeadersCache.get(useHsts);
    if (!middleware) {
      middleware = buildSecurityHeadersMiddleware(useHsts);
      securityHeadersCache.set(useHsts, middleware);
    }
    return middleware(c, next);
  });

  // SEC-02: Explicit allowlist CORS middleware (never `*`).
  const corsMiddlewareCache = new Map<string, ReturnType<typeof buildCorsMiddleware>>();
  instance.use("*", async (c, next) => {
    const config = runtime.getConfig();
    const allowedOrigins = buildAllowedOrigins(config.webOrigin, isStrictProduction(config));
    const cacheKey = allowedOrigins.join("\0");
    let middleware = corsMiddlewareCache.get(cacheKey);
    if (!middleware) {
      middleware = buildCorsMiddleware(allowedOrigins);
      corsMiddlewareCache.set(cacheKey, middleware);
    }
    return middleware(c, next);
  });

  // SEC-03: In-memory sliding-window HTTP rate limiter (per-instance caveat on serverless).
  const rateLimiter =
    deps?.rateLimiter === undefined ? createSlidingWindowRateLimiter() : deps.rateLimiter;
  if (rateLimiter !== null) {
    instance.use("*", async (c, next) => {
      const group = classifyRateLimitGroup(c.req.method, c.req.path);
      if (group === null) {
        return next();
      }
      const decision = rateLimiter.check(extractClientIp(c), group);
      if (!decision.allowed) {
        const requestId = resolveRequestId(c);
        c.header("Retry-After", String(decision.retryAfterSeconds));
        return c.json(
          {
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests — please wait a moment and try again.",
              requestId,
            },
          },
          429,
        );
      }
      return next();
    });
  }

  // C2A-06a: Default body size limit for JSON endpoints; larger specialized routes enforce their own limits.
  const defaultBodyLimit = bodyLimit({
    maxSize: DEFAULT_MAX_BODY_BYTES,
    onError: (c) =>
      errorResponse(c as AppContext, 413, "PAYLOAD_TOO_LARGE", "Request body is too large."),
  });
  instance.use("*", async (c, next) => {
    if (
      c.req.method === "GET" ||
      c.req.method === "HEAD" ||
      c.req.method === "OPTIONS" ||
      c.req.path === "/api/v1/sync/push" ||
      DRIVE_UPLOAD_PATH_RE.test(c.req.path)
    ) {
      return next();
    }
    return defaultBodyLimit(c, next);
  });

  instance.notFound((c) => {
    const requestId = resolveRequestId(c);
    return c.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "We couldn't find what you were looking for.",
          requestId,
        },
      },
      404,
    );
  });

  instance.onError((err, c) => {
    const requestId = resolveRequestId(c);
    if (err instanceof AiServiceError) {
      if (err.retryAfterSeconds !== undefined) {
        c.header("Retry-After", String(err.retryAfterSeconds));
      }
      const status =
        err.statusCode === 400 ||
        err.statusCode === 413 ||
        err.statusCode === 429 ||
        err.statusCode === 502 ||
        err.statusCode === 503 ||
        err.statusCode === 504
          ? err.statusCode
          : 502;
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            requestId,
          },
        },
        status,
      );
    }
    if (err instanceof CatalogServiceError) {
      if (err.retryAfterSec !== undefined) {
        c.header("Retry-After", String(err.retryAfterSec));
      }
      const status =
        err.statusCode === 400 ||
        err.statusCode === 403 ||
        err.statusCode === 404 ||
        err.statusCode === 409 ||
        err.statusCode === 413 ||
        err.statusCode === 415 ||
        err.statusCode === 429 ||
        err.statusCode === 502 ||
        err.statusCode === 503 ||
        err.statusCode === 504
          ? err.statusCode
          : 502;
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            requestId,
            ...(err.hint !== undefined ? { details: [{ hint: err.hint }] } : {}),
          },
        },
        status,
      );
    }
    const scope = c.req.path.startsWith("/api/v1/integrations/google-drive")
      ? "drive"
      : c.req.path.startsWith("/api/v1/books") ||
          c.req.path.startsWith("/api/v1/collections") ||
          c.req.path.startsWith("/api/v1/annotations") ||
          c.req.path.startsWith("/api/v1/vocabulary") ||
          c.req.path.startsWith("/api/v1/reading-sessions") ||
          c.req.path.startsWith("/api/v1/reading-activity") ||
          c.req.path.startsWith("/api/v1/reading-goals") ||
          c.req.path.startsWith("/api/v1/ai") ||
          c.req.path.startsWith("/api/v1/catalog") ||
          c.req.path.startsWith("/api/v1/sync") ||
          c.req.path.startsWith("/api/v1/interests") ||
          c.req.path.startsWith("/api/v1/discover") ||
          c.req.path.startsWith("/api/v1/users/me/export") ||
          c.req.path.startsWith("/api/v1/users/me/privacy") ||
          c.req.path.startsWith("/api/v1/users/me/deletion") ||
          c.req.path.startsWith("/api/v1/account/delete") ||
          c.req.path.startsWith("/api/v1/internal/maintenance")
        ? "library"
        : "auth";
    const mapped = mapErrorToHttp(err, scope);
    if (mapped !== null) {
      return c.json(
        {
          error: {
            code: mapped.code,
            message: mapped.message,
            requestId,
          },
        },
        mapped.status,
      );
    }

    console.error(
      JSON.stringify({
        level: "error",
        event: "unhandled_error",
        requestId,
        method: c.req.method,
        path: c.req.path,
        errorName: err.name,
      }),
    );
    return c.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Something went wrong on our end. Please try again.",
          requestId,
        },
      },
      500,
    );
  });

  instance.openapi(healthLiveRoute, (c) => {
    setNoStoreHeaders(c);
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          status: "ok" as const,
          service: SERVICE_NAME,
          version: API_VERSION,
          timestamp: new Date().toISOString(),
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(healthReadyRoute, async (c) => {
    setNoStoreHeaders(c);
    const requestId = resolveRequestId(c);
    const config = runtime.getConfig();
    const dbStatus = await runtime.checkDatabaseHealth(DB_PING_TIMEOUT_MS);

    if (dbStatus === "unavailable") {
      return c.json(
        {
          data: {
            status: "degraded" as const,
            service: SERVICE_NAME,
            version: API_VERSION,
            timestamp: new Date().toISOString(),
            checks: { database: "unavailable" as const },
          },
          meta: { requestId },
        },
        503,
      );
    }

    if (dbStatus === "unconfigured" && isStrictProduction(config)) {
      return c.json(
        {
          data: {
            status: "degraded" as const,
            service: SERVICE_NAME,
            version: API_VERSION,
            timestamp: new Date().toISOString(),
            checks: { database: "unconfigured" as const },
          },
          meta: { requestId },
        },
        503,
      );
    }

    return c.json(
      {
        data: {
          status: "ok" as const,
          service: SERVICE_NAME,
          version: API_VERSION,
          timestamp: new Date().toISOString(),
          checks: { database: dbStatus },
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(healthAliasRoute, (c) => {
    setNoStoreHeaders(c);
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          status: "ok" as const,
          service: SERVICE_NAME,
          version: API_VERSION,
          timestamp: new Date().toISOString(),
        },
        meta: { requestId },
      },
      200,
    );
  });

  const requireActiveSession = async (c: AppContext) => {
    const authDeps = await runtime.resolveAuthDeps();
    if (authDeps === null) {
      return {
        ok: false as const,
        response: errorResponse(
          c,
          503,
          "CONFIG_UNAVAILABLE",
          "Sign-in isn't available right now. Please try again later.",
        ),
      };
    }

    const config = runtime.getConfig();
    const isSecure = shouldUseSecureCookies(config);
    const cookies = parseCookies(c.req.header("cookie"));
    const rawToken = cookies[getSessionCookieName(isSecure)] ?? "";

    if (rawToken.length === 0) {
      return {
        ok: false as const,
        response: errorResponse(c, 401, "UNAUTHENTICATED", "Please sign in to continue."),
      };
    }

    const active = await getSession(
      {
        users: authDeps.users,
        sessions: authDeps.sessions,
        sessionTokens: authDeps.sessionTokens,
        clock: runtime.clock,
      },
      rawToken,
    );
    if (active === null) {
      return {
        ok: false as const,
        response: errorResponse(c, 401, "UNAUTHENTICATED", "Please sign in to continue."),
      };
    }

    return {
      ok: true as const,
      authDeps,
      config,
      isSecure,
      cookies,
      active,
    };
  };

  const checkDoubleSubmitCsrf = (
    c: AppContext,
    allowedOrigin: string,
    isSecure: boolean,
    cookies: Record<string, string>,
  ) => {
    const config = runtime.getConfig();
    const allowedOrigins = buildAllowedOrigins(allowedOrigin, isStrictProduction(config));
    return validateCsrf({
      method: c.req.method,
      allowedOrigin,
      allowedOrigins,
      origin: c.req.header("origin"),
      referer: c.req.header("referer"),
      secFetchSite: c.req.header("sec-fetch-site"),
      csrfCookie: cookies[getCsrfCookieName(isSecure)],
      csrfHeader: c.req.header("x-csrf-token"),
      requireDoubleSubmit: true,
    });
  };

  instance.openapi(authGoogleRoute, async (c) => {
    setNoStoreHeaders(c);
    const config = runtime.getConfig();
    const allowedOrigins = buildAllowedOrigins(config.webOrigin, isStrictProduction(config));
    const csrfResult = validatePreAuthCsrf({
      method: c.req.method,
      allowedOrigin: config.webOrigin,
      allowedOrigins,
      origin: c.req.header("origin"),
      referer: c.req.header("referer"),
      secFetchSite: c.req.header("sec-fetch-site"),
    });
    if (!csrfResult.ok) {
      return errorResponse(
        c,
        403,
        "CSRF_REJECTED",
        "Security check failed. Please refresh the page and try again.",
      );
    }

    const authDeps = await runtime.resolveGoogleAuthDeps();
    if (authDeps === null) {
      return errorResponse(
        c,
        503,
        "CONFIG_UNAVAILABLE",
        "Authentication service is not configured.",
      );
    }

    const body = c.req.valid("json");
    const result = await signInWithGoogle(
      {
        users: authDeps.users,
        externalIdentities: authDeps.externalIdentities,
        sessions: authDeps.sessions,
        googleVerifier: authDeps.googleVerifier,
        sessionTokens: authDeps.sessionTokens,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        idToken: body.idToken,
        platform: body.platform,
        expectedNonce: body.nonce,
        deviceLabel: body.deviceLabel,
      },
    );

    const isSecure = shouldUseSecureCookies(config);
    const csrfToken = generateOpaqueToken();
    c.header("Set-Cookie", buildSessionCookie(result.rawToken, { isSecure }), { append: true });
    c.header("Set-Cookie", buildCsrfCookie(csrfToken, { isSecure }), { append: true });

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          authenticated: true as const,
          user: toUserProfile(result.user),
          session: toSessionSummary(result.session),
          csrfToken,
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(authSessionRoute, async (c) => {
    setNoStoreHeaders(c);
    const authDeps = await runtime.resolveAuthDeps();
    if (authDeps === null) {
      return errorResponse(
        c,
        503,
        "CONFIG_UNAVAILABLE",
        "Authentication service is not configured.",
      );
    }

    const config = runtime.getConfig();
    const isSecure = shouldUseSecureCookies(config);
    const cookies = parseCookies(c.req.header("cookie"));
    const rawToken = cookies[getSessionCookieName(isSecure)] ?? "";

    const requestId = resolveRequestId(c);
    if (rawToken.length === 0) {
      return c.json(
        {
          data: {
            authenticated: false as const,
          },
          meta: { requestId },
        },
        200,
      );
    }

    const active = await getSession(
      {
        users: authDeps.users,
        sessions: authDeps.sessions,
        sessionTokens: authDeps.sessionTokens,
        clock: runtime.clock,
      },
      rawToken,
    );

    if (active === null) {
      return c.json(
        {
          data: {
            authenticated: false as const,
          },
          meta: { requestId },
        },
        200,
      );
    }

    const existingCsrf = cookies[getCsrfCookieName(isSecure)]?.trim() ?? "";
    const csrfToken = existingCsrf.length > 0 ? existingCsrf : generateOpaqueToken();
    c.header("Set-Cookie", buildCsrfCookie(csrfToken, { isSecure }), { append: true });

    return c.json(
      {
        data: {
          authenticated: true as const,
          user: toUserProfile(active.user),
          session: toSessionSummary(active.session),
          csrfToken,
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(authSessionRefreshRoute, async (c) => {
    setNoStoreHeaders(c);
    const sessionCheck = await requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }

    const csrfResult = checkDoubleSubmitCsrf(
      c,
      sessionCheck.config.webOrigin,
      sessionCheck.isSecure,
      sessionCheck.cookies,
    );
    if (!csrfResult.ok) {
      return errorResponse(
        c,
        403,
        "CSRF_REJECTED",
        "Security check failed. Please refresh the page and try again.",
      );
    }

    const rotated = await refreshSession(
      {
        users: sessionCheck.authDeps.users,
        sessions: sessionCheck.authDeps.sessions,
        sessionTokens: sessionCheck.authDeps.sessionTokens,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      { actor: sessionCheck.active.actor },
    );

    const csrfToken = generateOpaqueToken();
    c.header(
      "Set-Cookie",
      buildSessionCookie(rotated.rawToken, { isSecure: sessionCheck.isSecure }),
      {
        append: true,
      },
    );
    c.header("Set-Cookie", buildCsrfCookie(csrfToken, { isSecure: sessionCheck.isSecure }), {
      append: true,
    });

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          authenticated: true as const,
          user: toUserProfile(rotated.user),
          session: toSessionSummary(rotated.session),
          csrfToken,
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(authLogoutRoute, async (c) => {
    const sessionCheck = await requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }

    const csrfResult = checkDoubleSubmitCsrf(
      c,
      sessionCheck.config.webOrigin,
      sessionCheck.isSecure,
      sessionCheck.cookies,
    );
    if (!csrfResult.ok) {
      return errorResponse(
        c,
        403,
        "CSRF_REJECTED",
        "Security check failed. Please refresh the page and try again.",
      );
    }

    await logout(
      {
        sessions: sessionCheck.authDeps.sessions,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      { actor: sessionCheck.active.actor },
    );

    c.header("Set-Cookie", buildClearSessionCookie(sessionCheck.isSecure), { append: true });
    c.header("Set-Cookie", buildClearCsrfCookie(sessionCheck.isSecure), { append: true });

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          revoked: true as const,
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getMeRoute, async (c) => {
    setNoStoreHeaders(c);
    const sessionCheck = await requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }

    const user = await getMyProfile(
      { users: sessionCheck.authDeps.users },
      sessionCheck.active.actor,
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toUserProfile(user),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(patchMeRoute, async (c) => {
    const sessionCheck = await requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }

    const csrfResult = checkDoubleSubmitCsrf(
      c,
      sessionCheck.config.webOrigin,
      sessionCheck.isSecure,
      sessionCheck.cookies,
    );
    if (!csrfResult.ok) {
      return errorResponse(
        c,
        403,
        "CSRF_REJECTED",
        "Security check failed. Please refresh the page and try again.",
      );
    }

    const body = c.req.valid("json");
    const updated = await updateMyProfile(
      {
        users: sessionCheck.authDeps.users,
        clock: runtime.clock,
        logger: runtime.logger,
      },
      {
        actor: sessionCheck.active.actor,
        displayName: body.displayName,
        interests: body.interests,
        preferences: body.preferences,
      },
    );

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toUserProfile(updated),
        meta: { requestId },
      },
      200,
    );
  });

  const routeHelpers = {
    runtime,
    resolveRequestId,
    requireActiveSession,
    checkDoubleSubmitCsrf,
    csrfRejectedResponse: (c: AppContext) =>
      errorResponse(
        c,
        403,
        "CSRF_REJECTED",
        "Security check failed. Please refresh the page and try again.",
      ),
    configUnavailableResponse: (c: AppContext, message: string) =>
      errorResponse(c, 503, "CONFIG_UNAVAILABLE", message),
  };

  registerDesktopAuthRoutes(instance, routeHelpers);
  registerLibraryRoutes(instance, routeHelpers);
  registerAnnotationRoutes(instance, routeHelpers);
  registerVocabularyRoutes(instance, routeHelpers);
  registerActivityRoutes(instance, routeHelpers);
  registerSyncRoutes(instance, routeHelpers);
  registerDriveRoutes(instance, routeHelpers);
  registerAiRoutes(instance, routeHelpers);
  registerCatalogRoutes(instance, routeHelpers);
  registerDiscoveryRoutes(instance, routeHelpers);
  registerReviewRoutes(instance, routeHelpers);
  registerExportRoutes(instance, routeHelpers);
  registerDeletionRoutes(instance, routeHelpers);
  registerPrivacyRoutes(instance, routeHelpers);
  registerMaintenanceRoutes(instance, {
    clock: runtime.clock,
    resolveRequestId,
    cronSecret: deps?.cronSecret,
    purgeTombstones: deps?.purgeTombstones,
    resolvePurgeTombstones: runtime.resolvePurgeTombstones,
  });

  instance.get("/api/v1/openapi.json", (c) => {
    const doc = instance.getOpenAPI31Document(OPENAPI_DOCUMENT_CONFIG);
    return respondWithJsonEtag(c, doc, PUBLIC_OPENAPI_CACHE);
  });

  return instance;
}

export const app = createApp();

export default app;
