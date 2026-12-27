import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  AiServiceError,
  executeAiRequest,
  getAiCapabilities,
  getAiUsage,
} from "@lector/application";
import {
  AI_CONSENT_VERSION,
  AI_REQUEST_LIMITS,
  AiCapabilitiesEnvelopeSchema,
  AiRequestSchema,
  AiResponseEnvelopeSchema,
  AiUsageEnvelopeSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const verifiedSessionByRequest = new WeakMap<Request, SessionCheckSuccess>();

const AI_RETENTION_DISCLOSURE =
  "Only the selected text and minimal surrounding context are sent to an approved free-tier AI provider. Free-tier providers may retain submitted excerpts for safety monitoring or service improvement.";

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const postAiRequestRoute = createRoute({
  method: "post",
  path: "/api/v1/ai/requests",
  tags: ["AI"],
  summary: "Execute a contextual AI reading tool request (define, explain, translate, summarize)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: AiRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "AI response with cache tier, provider metadata, and remaining daily budget",
      content: { "application/json": { schema: AiResponseEnvelopeSchema } },
    },
    400: { description: "Validation error or consent required", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or account unavailable", content: errorContent },
    413: { description: "Payload exceeds AI limits", content: errorContent },
    429: { description: "AI quota exceeded", content: errorContent },
    502: { description: "AI provider error or policy rejection", content: errorContent },
    503: { description: "AI service unavailable", content: errorContent },
    504: { description: "AI provider timed out", content: errorContent },
  },
});

const getAiCapabilitiesRoute = createRoute({
  method: "get",
  path: "/api/v1/ai/capabilities",
  tags: ["AI"],
  summary: "Get non-secret AI capability flags, limits, and disclosure warnings",
  responses: {
    200: {
      description: "AI capability flags and limits",
      content: { "application/json": { schema: AiCapabilitiesEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getAiUsageRoute = createRoute({
  method: "get",
  path: "/api/v1/ai/usage",
  tags: ["AI"],
  summary: "Get authenticated user's daily AI usage and remaining budgets",
  responses: {
    200: {
      description: "Per-task and token daily AI usage buckets",
      content: { "application/json": { schema: AiUsageEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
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

type AiHttpStatus = 400 | 413 | 429 | 502 | 503 | 504;

function toAiHttpStatus(statusCode: number): AiHttpStatus {
  if (
    statusCode === 400 ||
    statusCode === 413 ||
    statusCode === 429 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504
  ) {
    return statusCode;
  }
  return 502;
}

/**
 * Registers the 3 Phase 6 AI routes under `/api/v1/ai/*`.
 * Zero logging of prompts, selectedText, API keys, or response bodies.
 */
export function registerAiRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const aiGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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

  instance.use("/api/v1/ai/*", aiGuard);

  instance.openapi(postAiRequestRoute, async (c) => {
    const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
    if (sessionCheck === undefined) {
      return unauthResponse(c, resolveRequestId);
    }

    const aiDeps = await runtime.resolveAiDeps();
    const body = c.req.valid("json");
    const requestId = resolveRequestId(c);

    try {
      const result = await executeAiRequest(
        {
          aiProvider: aiDeps.aiProvider,
          cacheRepo: aiDeps.cacheRepo,
          usageRepo: aiDeps.usageRepo,
          allowlistProvider: aiDeps.allowlistProvider,
          hashService: aiDeps.hashService,
          clock: runtime.clock,
          logger: runtime.logger,
          circuitBreaker: aiDeps.circuitBreaker,
          quotaLimits: aiDeps.quotaLimits,
        },
        sessionCheck.active.actor,
        {
          requestId: body.requestId,
          task: body.task,
          selectedText: body.selectedText,
          contextBefore: body.contextBefore,
          contextAfter: body.contextAfter,
          sourceLanguage: body.sourceLanguage,
          targetLanguage: body.targetLanguage,
          consentVersion: body.consentVersion,
        },
      );

      const cacheTier = result.cacheHit
        ? result.cacheScope === "shared_public"
          ? ("server_shared" as const)
          : ("server_private" as const)
        : ("none" as const);

      return c.json(
        {
          data: {
            requestId: result.requestId,
            task: result.task,
            outputText: result.outputText,
            cacheScope: result.cacheScope,
            cacheTier,
            cacheHit: result.cacheHit,
            modelId: result.modelId,
            providerSlug: result.providerSlug,
            retentionClass: result.retentionClass,
            ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
            ...(result.remainingDailyForTask !== undefined
              ? { remainingDailyForTask: result.remainingDailyForTask }
              : {}),
          },
          meta: { requestId },
        },
        200,
      );
    } catch (error) {
      if (error instanceof AiServiceError) {
        if (error.retryAfterSeconds !== undefined) {
          c.header("Retry-After", String(error.retryAfterSeconds));
        }
        return c.json(
          {
            error: {
              code: error.code,
              message: error.message,
              requestId,
            },
          },
          toAiHttpStatus(error.statusCode),
        );
      }
      throw error;
    }
  });

  instance.openapi(getAiCapabilitiesRoute, async (c) => {
    const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
    if (sessionCheck === undefined) {
      return unauthResponse(c, resolveRequestId);
    }

    const aiDeps = await runtime.resolveAiDeps();
    const caps = await getAiCapabilities({
      allowlistProvider: aiDeps.allowlistProvider,
      clock: runtime.clock,
    });
    const requestId = resolveRequestId(c);

    return c.json(
      {
        data: {
          available: caps.available,
          consentVersion: AI_CONSENT_VERSION,
          policyVersion: caps.policyVersion,
          tasks: {
            define: caps.tasks.define,
            explain: caps.tasks.explain,
            translate: caps.tasks.translate,
            summarize: caps.tasks.summarize,
          },
          limits: {
            defineMaxChars: AI_REQUEST_LIMITS.defineMaxChars,
            explainMaxChars: AI_REQUEST_LIMITS.explainMaxChars,
            translateMaxChars: AI_REQUEST_LIMITS.translateMaxChars,
            summarizeMaxChars: AI_REQUEST_LIMITS.summarizeMaxChars,
            longPassageThresholdChars: AI_REQUEST_LIMITS.longPassageThresholdChars,
            maxContextBeforeChars: AI_REQUEST_LIMITS.maxContextBeforeChars,
            maxContextAfterChars: AI_REQUEST_LIMITS.maxContextAfterChars,
            maxCombinedInputChars: AI_REQUEST_LIMITS.maxCombinedInputChars,
          },
          retentionDisclosure: AI_RETENTION_DISCLOSURE,
          disclosureWarnings: [...aiDeps.disclosureWarnings],
        },
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getAiUsageRoute, async (c) => {
    const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
    if (sessionCheck === undefined) {
      return unauthResponse(c, resolveRequestId);
    }

    const aiDeps = await runtime.resolveAiDeps();
    const usage = await getAiUsage(
      {
        usageRepo: aiDeps.usageRepo,
        allowlistProvider: aiDeps.allowlistProvider,
        clock: runtime.clock,
        quotaLimits: aiDeps.quotaLimits,
      },
      sessionCheck.active.actor,
    );
    const requestId = resolveRequestId(c);

    return c.json(
      {
        data: {
          available: usage.available,
          policyVersion: usage.policyVersion,
          dateUtc: usage.dateUtc,
          tasks: {
            define: { ...usage.tasks.define },
            explain: { ...usage.tasks.explain },
            translate: { ...usage.tasks.translate },
            summarize: { ...usage.tasks.summarize },
          },
          tokens: { ...usage.tokens },
        },
        meta: { requestId },
      },
      200,
    );
  });
}
