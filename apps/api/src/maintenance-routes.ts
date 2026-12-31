import { createHash, timingSafeEqual } from "node:crypto";
import { type OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { Clock } from "@lector/application";
import { ErrorEnvelopeSchema } from "@lector/contracts";
import type { Context } from "hono";
import { setNoStoreHeaders } from "./security/cache-headers.js";

export const MAINTENANCE_PURGE_TOMBSTONES_PATH =
  "/api/v1/internal/maintenance/purge-tombstones" as const;

export const DEFAULT_TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export const DEFAULT_TOMBSTONE_PURGE_LIMIT = 100;
export const MAX_TOMBSTONE_PURGE_LIMIT = 500;

export interface MaintenancePurgeTombstonesInput {
  readonly olderThan: Date;
  readonly limit: number;
}

export interface MaintenancePurgeBooksCounts {
  readonly purgedBooks: number;
  readonly purgedPreferences: number;
  readonly purgedMemberships: number;
  readonly purgedProgress: number;
  readonly purgedAnnotations: number;
  readonly purgedVocabularyEntries: number;
  readonly purgedReadingSessions: number;
  readonly purgedReviews: number;
}

export interface MaintenancePurgeCollectionsCounts {
  readonly purgedCollections: number;
  readonly purgedMemberships: number;
}

export interface MaintenancePurgeTombstonesResult {
  readonly books: MaintenancePurgeBooksCounts;
  readonly collections: MaintenancePurgeCollectionsCounts;
}

export type MaintenancePurgeTombstonesFn = (
  input: MaintenancePurgeTombstonesInput,
) => Promise<MaintenancePurgeTombstonesResult>;

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

export interface MaintenanceRouteHelpers {
  readonly clock: Clock;
  readonly resolveRequestId: (c: AppContext) => string;
  readonly cronSecret?: string | undefined;
  readonly purgeTombstones?: MaintenancePurgeTombstonesFn | undefined;
  readonly resolvePurgeTombstones?: (() => Promise<MaintenancePurgeTombstonesFn | null>) | undefined;
}

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const PurgeTombstonesQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TOMBSTONE_PURGE_LIMIT)
    .optional(),
  olderThan: z.string().datetime().optional(),
});

const PurgeTombstonesResponseSchema = z.object({
  data: z.object({
    olderThan: z.string(),
    limit: z.number().int().positive(),
    books: z.object({
      purgedBooks: z.number().int().nonnegative(),
      purgedPreferences: z.number().int().nonnegative(),
      purgedMemberships: z.number().int().nonnegative(),
      purgedProgress: z.number().int().nonnegative(),
      purgedAnnotations: z.number().int().nonnegative(),
      purgedVocabularyEntries: z.number().int().nonnegative(),
      purgedReadingSessions: z.number().int().nonnegative(),
      purgedReviews: z.number().int().nonnegative(),
    }),
    collections: z.object({
      purgedCollections: z.number().int().nonnegative(),
      purgedMemberships: z.number().int().nonnegative(),
    }),
  }),
  meta: z.object({
    requestId: z.string(),
  }),
});

const purgeTombstonesResponses = {
  200: {
    description: "Expired soft-deleted tombstones purged",
    content: {
      "application/json": {
        schema: PurgeTombstonesResponseSchema,
      },
    },
  },
  400: { description: "Invalid query parameters", content: errorContent },
  401: { description: "Missing or invalid cron bearer token", content: errorContent },
  503: { description: "Maintenance endpoint or secret not configured", content: errorContent },
};

const getPurgeTombstonesRoute = createRoute({
  method: "get",
  path: MAINTENANCE_PURGE_TOMBSTONES_PATH,
  tags: ["Maintenance"],
  summary: "Purge expired soft-deleted book and collection tombstones (Vercel Cron GET)",
  request: {
    query: PurgeTombstonesQuerySchema,
  },
  responses: purgeTombstonesResponses,
});

const postPurgeTombstonesRoute = createRoute({
  method: "post",
  path: MAINTENANCE_PURGE_TOMBSTONES_PATH,
  tags: ["Maintenance"],
  summary: "Purge expired soft-deleted book and collection tombstones",
  request: {
    query: PurgeTombstonesQuerySchema,
  },
  responses: purgeTombstonesResponses,
});

function resolveCronSecret(configuredSecret: string | undefined): string | null {
  const raw = configuredSecret !== undefined ? configuredSecret : process.env.CRON_SECRET;
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function verifyBearerToken(authHeader: string | undefined, expectedSecret: string): boolean {
  if (!authHeader) {
    return false;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    return false;
  }
  const providedDigest = createHash("sha256").update(match[1], "utf8").digest();
  const expectedDigest = createHash("sha256").update(expectedSecret, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function registerMaintenanceRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: MaintenanceRouteHelpers,
): void {
  instance.use(MAINTENANCE_PURGE_TOMBSTONES_PATH, async (c, next) => {
    setNoStoreHeaders(c);
    await next();
  });

  const handlePurgeTombstones = async (
    c: AppContext,
    query: { readonly limit?: number | undefined; readonly olderThan?: string | undefined },
  ) => {
    setNoStoreHeaders(c);
    const requestId = helpers.resolveRequestId(c);

    const expectedSecret = resolveCronSecret(helpers.cronSecret);
    if (expectedSecret === null) {
      return c.json(
        {
          error: {
            code: "CONFIG_UNAVAILABLE" as const,
            message: "Maintenance endpoint is not configured.",
            requestId,
          },
        },
        503,
      );
    }

    if (!verifyBearerToken(c.req.header("authorization"), expectedSecret)) {
      return c.json(
        {
          error: {
            code: "UNAUTHENTICATED" as const,
            message: "Unauthorized maintenance request.",
            requestId,
          },
        },
        401,
      );
    }

    const purgeHandler =
      helpers.purgeTombstones ??
      (helpers.resolvePurgeTombstones ? await helpers.resolvePurgeTombstones() : null);

    if (!purgeHandler) {
      return c.json(
        {
          error: {
            code: "CONFIG_UNAVAILABLE" as const,
            message: "Tombstone purge handler is not configured.",
            requestId,
          },
        },
        503,
      );
    }

    const now = helpers.clock.now();
    const olderThan =
      query.olderThan !== undefined
        ? new Date(query.olderThan)
        : new Date(now.getTime() - DEFAULT_TOMBSTONE_RETENTION_MS);

    if (!Number.isFinite(olderThan.getTime()) || olderThan.getTime() > now.getTime()) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR" as const,
            message: "olderThan must be a valid ISO timestamp not in the future.",
            requestId,
          },
        },
        400,
      );
    }

    const limit = query.limit ?? DEFAULT_TOMBSTONE_PURGE_LIMIT;
    const result = await purgeHandler({ olderThan, limit });

    return c.json(
      {
        data: {
          olderThan: olderThan.toISOString(),
          limit,
          books: result.books,
          collections: result.collections,
        },
        meta: { requestId },
      },
      200,
    );
  };

  instance.openapi(getPurgeTombstonesRoute, (c) =>
    handlePurgeTombstones(c, c.req.valid("query")),
  );
  instance.openapi(postPurgeTombstonesRoute, (c) =>
    handlePurgeTombstones(c, c.req.valid("query")),
  );
}
