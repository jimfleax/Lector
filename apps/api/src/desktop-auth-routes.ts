import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { SESSION_TTL_MS, signInWithGoogle } from "@lector/application";
import {
  AuthenticatedSessionEnvelopeSchema,
  DesktopGoogleExchangeRequestSchema,
  DesktopHandoffEnvelopeSchema,
  DesktopHandoffExchangeEnvelopeSchema,
  DesktopHandoffExchangeRequestSchema,
  DesktopHandoffRequestSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import type { Context } from "hono";
import type { LibraryRouteHelpers } from "./library-routes.js";
import { toSessionSummary, toUserProfile } from "./mappers.js";
import { shouldUseSecureCookies } from "./runtime.js";
import { setNoStoreHeaders } from "./security/cache-headers.js";
import { DesktopOAuthExchangeError } from "./security/desktop-oauth.js";
import { buildCsrfCookie, buildSessionCookie, generateOpaqueToken } from "./security/index.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

export type DesktopAuthRouteHelpers = LibraryRouteHelpers;

const HANDOFF_TTL_MS = 120_000;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

function safeEqualStrings(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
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

const desktopHandoffRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/desktop/handoff",
  tags: ["Auth"],
  summary: "Create a short-lived single-use website-to-desktop PKCE handoff code",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: DesktopHandoffRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Single-use handoff code created",
      content: {
        "application/json": {
          schema: DesktopHandoffEnvelopeSchema,
        },
      },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const desktopHandoffExchangeRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/desktop/exchange",
  tags: ["Auth"],
  summary: "Exchange a single-use website-to-desktop PKCE handoff code for a Lector session",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: DesktopHandoffExchangeRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Authenticated desktop session created",
      content: {
        "application/json": {
          schema: DesktopHandoffExchangeEnvelopeSchema,
        },
      },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Invalid or expired handoff code", content: errorContent },
    403: { description: "Account unavailable", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

function invalidHandoffResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  return c.json(
    {
      error: {
        code: "UNAUTHENTICATED" as const,
        message: "This desktop sign-in link expired or is no longer valid. Please try signing in again.",
        requestId: resolveRequestId(c),
      },
    },
    401,
  );
}

export function registerDesktopAuthRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: DesktopAuthRouteHelpers,
): void {
  const { runtime, resolveRequestId, requireActiveSession, checkDoubleSubmitCsrf } = helpers;

  // Desktop PKCE exchange is protected by single-use authorization code +
  // S256 code_verifier + random state bound to a strict loopback redirect URI.
  // It is initiated by the Electron main process (no browser origin) and does
  // NOT require a pre-auth browser CSRF cookie or Origin header.
  instance.openapi(desktopGoogleExchangeRoute, async (c) => {
    setNoStoreHeaders(c);
    const desktopDeps = await runtime.resolveDesktopGoogleAuthDeps();
    if (desktopDeps === null) {
      const requestId = resolveRequestId(c);
      return c.json(
        {
          error: {
            code: "CONFIG_UNAVAILABLE" as const,
            message: "Desktop sign-in isn't available right now. Please try again later.",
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
                message: "That desktop sign-in link looks invalid. Please restart sign-in from the desktop app.",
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
                message: "Google sign-in is temporarily unavailable. Please try again in a moment.",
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
              message: "Your Google sign-in expired or couldn't be verified. Please try again.",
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

  instance.openapi(desktopHandoffRoute, async (c) => {
    setNoStoreHeaders(c);
    const sessionCheck = await requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response as never;
    }

    const csrfResult = checkDoubleSubmitCsrf(
      c,
      sessionCheck.config.webOrigin,
      sessionCheck.isSecure,
      sessionCheck.cookies,
    );
    if (!csrfResult.ok) {
      return helpers.csrfRejectedResponse(c) as never;
    }

    const handoffDeps = await runtime.resolveDesktopHandoffDeps();
    if (handoffDeps === null) {
      const requestId = resolveRequestId(c);
      return c.json(
        {
          error: {
            code: "CONFIG_UNAVAILABLE" as const,
            message: "Desktop sign-in isn't available right now. Please try again later.",
            requestId,
          },
        },
        503,
      );
    }

    const body = c.req.valid("json");
    const now = runtime.clock.now();
    const expiresAt = new Date(now.getTime() + HANDOFF_TTL_MS);
    const code = randomBytes(32).toString("base64url");
    const codeHash = sha256Hex(code);

    await handoffDeps.handoffs.create({
      codeHash,
      userId: sessionCheck.active.user.publicId,
      redirectUri: body.redirectUri,
      state: body.state,
      codeChallenge: body.codeChallenge,
      ...(body.deviceName !== undefined ? { deviceName: body.deviceName } : {}),
      expiresAt,
      createdAt: now,
    });

    const redirectUrl = new URL(body.redirectUri);
    redirectUrl.searchParams.set("code", code);
    redirectUrl.searchParams.set("state", body.state);

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          code,
          expiresAt: expiresAt.toISOString(),
          redirectUrl: redirectUrl.toString(),
        },
        meta: { requestId },
      },
      201,
    );
  });

  // Pre-auth endpoint protected by single-use CSPRNG code + S256 PKCE +
  // constant-time state verification + strict loopback redirectUri binding.
  instance.openapi(desktopHandoffExchangeRoute, async (c) => {
    setNoStoreHeaders(c);
    const handoffDeps = await runtime.resolveDesktopHandoffDeps();
    if (handoffDeps === null) {
      const requestId = resolveRequestId(c);
      return c.json(
        {
          error: {
            code: "CONFIG_UNAVAILABLE" as const,
            message: "Desktop sign-in isn't available right now. Please try again later.",
            requestId,
          },
        },
        503,
      );
    }

    const body = c.req.valid("json");
    const record = await handoffDeps.handoffs.consumeByCodeHash(sha256Hex(body.code));
    if (record === null) {
      return invalidHandoffResponse(c, resolveRequestId);
    }

    const now = runtime.clock.now();
    if (record.expiresAt.getTime() <= now.getTime()) {
      return invalidHandoffResponse(c, resolveRequestId);
    }

    if (record.redirectUri !== body.redirectUri) {
      return invalidHandoffResponse(c, resolveRequestId);
    }

    if (!safeEqualStrings(body.state, record.state)) {
      return invalidHandoffResponse(c, resolveRequestId);
    }

    const computedChallenge = sha256Base64Url(body.codeVerifier);
    if (!safeEqualStrings(computedChallenge, record.codeChallenge)) {
      return invalidHandoffResponse(c, resolveRequestId);
    }

    const user = await handoffDeps.users.findByPublicId(record.userId);
    if (user === null || user.status !== "active") {
      const requestId = resolveRequestId(c);
      return c.json(
        {
          error: {
            code: "ACCOUNT_UNAVAILABLE" as const,
            message: "This account is currently unavailable.",
            requestId,
          },
        },
        403,
      );
    }

    const rawToken = handoffDeps.sessionTokens.generateRawToken();
    const deviceLabel = (body.deviceName ?? record.deviceName)?.slice(0, 64);
    const session = await handoffDeps.sessions.create({
      publicId: runtime.idGenerator.generate(),
      tokenHash: handoffDeps.sessionTokens.hashToken(rawToken),
      userId: user.publicId,
      platform: "desktop",
      sessionVersion: 1,
      ...(deviceLabel !== undefined ? { deviceLabel } : {}),
      issuedAt: now,
      lastUsedAt: now,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    });

    const config = runtime.getConfig();
    const isSecure = shouldUseSecureCookies(config);
    const csrfToken = generateOpaqueToken();
    c.header("Set-Cookie", buildSessionCookie(rawToken, { isSecure }), { append: true });
    c.header("Set-Cookie", buildCsrfCookie(csrfToken, { isSecure }), { append: true });

    runtime.logger.info("auth.desktop_handoff.exchanged", {
      userId: user.publicId,
      sessionId: session.publicId,
    });

    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: {
          authenticated: true as const,
          user: toUserProfile(user),
          session: toSessionSummary(session),
          csrfToken,
          sessionToken: rawToken,
        },
        meta: { requestId },
      },
      200,
    );
  });
}
