import type { Context, MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";

export type RateLimitGroup =
  | "auth"
  | "export"
  | "deletion"
  | "upload"
  | "sync"
  | "ai"
  | "catalog"
  | "maintenance";

export interface RateLimitRule {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export type RateLimitConfig = Readonly<Record<RateLimitGroup, RateLimitRule>>;

/**
 * Generous default sliding-window limits so normal usage and E2E suites never flake.
 *
 * NOTE (serverless caveat): The in-memory store is scoped to a single runtime instance.
 * On Vercel Serverless Functions, limits are enforced per warm isolate rather than
 * globally across regions/instances. Use a shared store (e.g., Redis/Upstash) if strict
 * global enforcement is required.
 */
export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  auth: { maxRequests: 60, windowMs: 60_000 },
  export: { maxRequests: 10, windowMs: 60_000 },
  deletion: { maxRequests: 10, windowMs: 60_000 },
  upload: { maxRequests: 30, windowMs: 60_000 },
  sync: { maxRequests: 120, windowMs: 60_000 },
  ai: { maxRequests: 60, windowMs: 60_000 },
  catalog: { maxRequests: 120, windowMs: 60_000 },
  maintenance: { maxRequests: 30, windowMs: 60_000 },
};

const DEV_LOCAL_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"] as const;
const MAX_BUCKETS = 10_000;

export function buildAllowedOrigins(webOrigin: string, strictProduction: boolean): string[] {
  const origins = new Set<string>();
  const trimmed = webOrigin.trim();
  if (trimmed.length > 0 && trimmed !== "*") {
    origins.add(trimmed);
  }
  if (!strictProduction) {
    for (const devOrigin of DEV_LOCAL_ORIGINS) {
      origins.add(devOrigin);
    }
  }
  return [...origins];
}

export function buildSecurityHeadersMiddleware(useHsts: boolean): MiddlewareHandler {
  return secureHeaders({
    xContentTypeOptions: "nosniff",
    xFrameOptions: "DENY",
    referrerPolicy: "no-referrer",
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
    crossOriginResourcePolicy: "same-origin",
    strictTransportSecurity: useHsts ? "max-age=31536000; includeSubDomains" : false,
  });
}

export function buildCorsMiddleware(allowedOrigins: readonly string[]): MiddlewareHandler {
  const allowSet = new Set(allowedOrigins);
  return cors({
    origin: (origin) => (allowSet.has(origin) ? origin : null),
    credentials: true,
    allowHeaders: ["Content-Type", "X-CSRF-Token", "X-Deletion-Resume-Token", "If-None-Match"],
    exposeHeaders: ["X-Request-Id", "X-Export-Job-Id", "Retry-After", "ETag"],
    allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });
}

export function classifyRateLimitGroup(method: string, path: string): RateLimitGroup | null {
  if (method === "OPTIONS") {
    return null;
  }
  if (path.startsWith("/api/v1/auth/")) {
    return "auth";
  }
  if (path === "/api/v1/users/me/export" && method === "POST") {
    return "export";
  }
  if (
    (method === "DELETE" && path === "/api/v1/users/me") ||
    path.startsWith("/api/v1/users/me/deletion") ||
    path.startsWith("/api/v1/users/me/delete") ||
    path.startsWith("/api/v1/account/delete")
  ) {
    return "deletion";
  }
  if (
    method === "POST" &&
    /^\/api\/v1\/integrations\/google-drive\/books\/[^/]+\/upload$/.test(path)
  ) {
    return "upload";
  }
  if (path.startsWith("/api/v1/sync/")) {
    return "sync";
  }
  if (path.startsWith("/api/v1/ai/")) {
    return "ai";
  }
  if (path.startsWith("/api/v1/catalog/")) {
    return "catalog";
  }
  if (path.startsWith("/api/v1/internal/maintenance/")) {
    return "maintenance";
  }
  return null;
}

export function extractClientIp(c: Context): string {
  const forwardedFor = c.req.header("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first && first.length > 0) {
      return first;
    }
  }
  const realIp = c.req.header("x-real-ip")?.trim();
  if (realIp && realIp.length > 0) {
    return realIp;
  }
  return "unknown";
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface HttpRateLimiter {
  check(key: string, group: RateLimitGroup): RateLimitDecision;
}

export interface SlidingWindowRateLimiterOptions {
  readonly limits?: Partial<RateLimitConfig> | undefined;
  readonly now?: (() => number) | undefined;
  readonly maxBuckets?: number | undefined;
}

/**
 * Zero-dependency in-memory sliding-window rate limiter.
 *
 * NOTE: Per-instance only in serverless deployments (Vercel Functions).
 */
export function createSlidingWindowRateLimiter(
  options: SlidingWindowRateLimiterOptions = {},
): HttpRateLimiter {
  const limits: RateLimitConfig = {
    auth: options.limits?.auth ?? DEFAULT_RATE_LIMITS.auth,
    export: options.limits?.export ?? DEFAULT_RATE_LIMITS.export,
    deletion: options.limits?.deletion ?? DEFAULT_RATE_LIMITS.deletion,
    upload: options.limits?.upload ?? DEFAULT_RATE_LIMITS.upload,
    sync: options.limits?.sync ?? DEFAULT_RATE_LIMITS.sync,
    ai: options.limits?.ai ?? DEFAULT_RATE_LIMITS.ai,
    catalog: options.limits?.catalog ?? DEFAULT_RATE_LIMITS.catalog,
    maintenance: options.limits?.maintenance ?? DEFAULT_RATE_LIMITS.maintenance,
  };
  const nowFn = options.now ?? (() => Date.now());
  const maxBuckets = options.maxBuckets ?? MAX_BUCKETS;
  const buckets = new Map<string, number[]>();

  const pruneExpiredBuckets = (now: number): void => {
    for (const [bucketKey, timestamps] of buckets) {
      const group = bucketKey.slice(0, bucketKey.indexOf(":")) as RateLimitGroup;
      const rule = limits[group];
      if (!rule) {
        buckets.delete(bucketKey);
        continue;
      }
      const cutoff = now - rule.windowMs;
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        buckets.delete(bucketKey);
      } else if (kept.length !== timestamps.length) {
        buckets.set(bucketKey, kept);
      }
    }
  };

  return {
    check(clientKey, group) {
      const rule = limits[group];
      const now = nowFn();
      const cutoff = now - rule.windowMs;
      const bucketKey = `${group}:${clientKey}`;

      if (buckets.size >= maxBuckets && !buckets.has(bucketKey)) {
        pruneExpiredBuckets(now);
        if (buckets.size >= maxBuckets) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) {
            buckets.delete(oldestKey);
          }
        }
      }

      const existing = buckets.get(bucketKey) ?? [];
      const active = existing.filter((ts) => ts > cutoff);

      if (active.length >= rule.maxRequests) {
        buckets.set(bucketKey, active);
        const oldest = active[0] ?? now;
        const retryAfterMs = Math.max(1_000, oldest + rule.windowMs - now);
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
        };
      }

      active.push(now);
      buckets.set(bucketKey, active);
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
