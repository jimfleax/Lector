import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { signInWithGoogle } from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  DesktopGoogleExchangeRequestSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import type { Context } from "hono";
import { toSessionSummary, toUserProfile } from "./mappers.js";
import { type LazyRuntime, shouldUseSecureCookies } from "./runtime.js";
import { DesktopOAuthExchangeError } from "./security/desktop-oauth.js";
import { buildCsrfCookie, buildSessionCookie, generateOpaqueToken } from "./security/index.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

export interface DesktopAuthRouteHelpers {
  readonly runtime: LazyRuntime;
  readonly resolveRequestId: (c: AppContext) => string;
}

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const desktopGoogleExchangeRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/google/desktop-exchange",
  tags: ["Auth"],
  summary: "Exchange Google desktop PKCE authorization code for a Lector session",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: DesktopGoogleExchangeRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Authenticated desktop session created",
      content: {
        "application/json": {
          schema: AuthenticatedSessionEnvelopeSchema,
        },
      },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Invalid authorization code or Google ID token", content: errorContent },
    403: { description: "Account unavailable", content: errorContent },
    409: { description: "Account conflict", content: errorContent },
    502: { description: "Upstream OAuth token exchange unavailable", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

export function registerDesktopAuthRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: DesktopAuthRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  // Desktop PKCE exchange is protected by single-use authorization code +
  // S256 code_verifier + random state bound to a strict loopback redirect URI.
  // It is initiated by the Electron main process (no browser origin) and does
  // NOT require a pre-auth browser CSRF cookie or Origin header.
  instance.openapi(desktopGoogleExchangeRoute, async (c) => {
    const desktopDeps = await runtime.resolveDesktopGoogleAuthDeps();
    if (desktopDeps === null) {
      const requestId = resolveRequestId(c);
      return c.json(
        {
          error: {
            code: "CONFIG_UNAVAILABLE" as const,
            message: "Desktop authentication service is not configured.",
            requestId,
          },
        },
        503,
      );
    }

    const body = c.req.valid("json");
    let idToken: string;
    try {
      const exchanged = await desktopDeps.codeExchanger({
        code: body.code,
        codeVerifier: body.codeVerifier,
        redirectUri: body.redirectUri,
        clientId: desktopDeps.clientId,
        clientSecret: desktopDeps.clientSecret,
      });
      idToken = exchanged.idToken;
    } catch (err) {
      const requestId = resolveRequestId(c);
      if (err instanceof DesktopOAuthExchangeError) {
        if (err.code === "INVALID_REDIRECT_URI") {
          return c.json(
            {
              error: {
                code: "VALIDATION_ERROR" as const,
                message: "redirectUri must be a strict loopback HTTP URI.",
                requestId,
              },
            },
            400,
          );
        }
        if (err.code === "UPSTREAM_UNAVAILABLE") {
          return c.json(
            {
              error: {
                code: "INTERNAL_ERROR" as const,
                message: "Google OAuth token exchange is temporarily unavailable.",
                requestId,
              },
            },
            502,
          );
        }
        return c.json(
          {
            error: {
              code: "INVALID_ID_TOKEN" as const,
              message: "Invalid authorization code or Google ID token.",
              requestId,
            },
          },
          401,
        );
      }
      throw err;
    }

    const result = await signInWithGoogle(
      {
        users: desktopDeps.users,
        externalIdentities: desktopDeps.externalIdentities,
        sessions: desktopDeps.sessions,
        googleVerifier: desktopDeps.googleVerifier,
        sessionTokens: desktopDeps.sessionTokens,
        clock: runtime.clock,
        idGenerator: runtime.idGenerator,
        logger: runtime.logger,
      },
      {
        idToken,
        platform: "desktop",
        deviceLabel: body.deviceName?.slice(0, 64),
      },
    );

    const config = runtime.getConfig();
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
}
