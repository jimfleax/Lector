import { createHash } from "node:crypto";
import type { Context } from "hono";

export const PRIVATE_NO_STORE = "private, no-store";
export const PRIVATE_REVALIDATE = "private, max-age=0, must-revalidate";
export const PRIVATE_CATALOG_CACHE = "private, max-age=60, stale-while-revalidate=300";
export const PUBLIC_CATALOG_CACHE = "public, max-age=60, stale-while-revalidate=300";
export const PUBLIC_OPENAPI_CACHE = "public, max-age=3600, stale-while-revalidate=86400";

export function appendVary(c: Context, token: string): void {
  const normalizedToken = token.trim();
  if (normalizedToken.length === 0) {
    return;
  }

  const existing = c.res.headers.get("Vary");
  if (!existing) {
    c.header("Vary", normalizedToken);
    return;
  }

  const tokens = existing
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const lowerTarget = normalizedToken.toLowerCase();
  if (tokens.some((part) => part.toLowerCase() === lowerTarget)) {
    return;
  }

  tokens.push(normalizedToken);
  c.header("Vary", tokens.join(", "));
}

export function setNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", PRIVATE_NO_STORE);
  c.header("Pragma", "no-cache");
  appendVary(c, "Cookie");
}

export function setPrivateRevalidateHeaders(c: Context): void {
  c.header("Cache-Control", PRIVATE_REVALIDATE);
  appendVary(c, "Cookie");
}

function stripWeakPrefix(etag: string): string {
  const trimmed = etag.trim();
  return trimmed.startsWith("W/") ? trimmed.slice(2).trim() : trimmed;
}

function matchesIfNoneMatch(ifNoneMatchHeader: string | undefined, etag: string): boolean {
  if (!ifNoneMatchHeader) {
    return false;
  }
  const target = stripWeakPrefix(etag);
  return ifNoneMatchHeader
    .split(",")
    .map((entry) => entry.trim())
    .some((entry) => entry === "*" || (entry.length > 0 && stripWeakPrefix(entry) === target));
}

export function respondWithJsonEtag(c: Context, body: unknown, cacheControl: string): Response {
  const payload = JSON.stringify(body);
  const digest = createHash("sha256").update(payload).digest("hex").slice(0, 16);
  const etag = `W/"${digest}"`;

  c.header("ETag", etag);
  c.header("Cache-Control", cacheControl);
  const isPublic = cacheControl
    .split(",")
    .some((directive) => directive.trim().toLowerCase() === "public");
  if (!isPublic) {
    appendVary(c, "Cookie");
  }

  if (matchesIfNoneMatch(c.req.header("if-none-match"), etag)) {
    return c.body(null, 304);
  }

  c.header("Content-Type", "application/json; charset=utf-8");
  return c.body(payload, 200);
}
