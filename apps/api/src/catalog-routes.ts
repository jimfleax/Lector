import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  CatalogServiceError,
  getSuggestedCatalogBooks,
  importCatalogBook,
  resolveCatalogDownload,
  searchCatalogBooks,
} from "@lector/application";
import {
  CatalogDownloadManifestEnvelopeSchema,
  CatalogDownloadQuerySchema,
  CatalogImportRequestSchema,
  CatalogImportResponseEnvelopeSchema,
  CatalogSearchEnvelopeSchema,
  CatalogSearchQuerySchema,
  CatalogSuggestionsEnvelopeSchema,
  CatalogSuggestionsQuerySchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import {
  type BookFormat,
  CATALOG_LIMITS,
  CATALOG_SOURCES,
  type CatalogSource,
} from "@lector/domain";
import type { Context, Next } from "hono";
import { z } from "zod";
import { toCatalogBookDto, toCatalogDownloadManifestDto } from "./catalog-mappers.js";
import {
  COVER_CACHE_CONTROL,
  buildCoverResponse,
  fetchValidatedCoverImage,
  lookupOpenLibraryCoverUrl,
} from "./catalog/cover-proxy.js";
import { CatalogOutboundError, verifyMagicBytesPrefix } from "./catalog/safe-outbound-fetcher.js";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toBookDto } from "./mappers.js";
import type { ResolvedCatalogDeps } from "./runtime.js";
import { PRIVATE_CATALOG_CACHE, respondWithJsonEtag } from "./security/cache-headers.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MANIFEST_TTL_MS = 5 * 60 * 1000;
const MAGIC_INSPECT_MIN_BYTES = 16;
const VALID_FORMATS = new Set<string>(["epub", "pdf", "txt", "html"]);
const VALID_SOURCES = new Set<string>(CATALOG_SOURCES);
const verifiedSessionByRequest = new WeakMap<Request, SessionCheckSuccess>();

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const CatalogIdParamsSchema = z.object({
  catalogId: z.string().trim().min(1).max(200),
});

const CoverLookupQuerySchema = z.object({
  title: z.string().trim().min(1).max(200),
  author: z.string().trim().max(200).optional(),
});

const getCatalogItemCoverRoute = createRoute({
  method: "get",
  path: "/api/v1/catalog/items/{catalogId}/cover",
  tags: ["Catalog"],
  summary: "Proxy and validate cover art for a catalog item from an allowlisted HTTPS host",
  request: {
    params: CatalogIdParamsSchema,
  },
  responses: {
    200: {
      description: "Validated cover image bytes",
      content: {
        "image/jpeg": { schema: { type: "string", format: "binary" } },
        "image/png": { schema: { type: "string", format: "binary" } },
        "image/webp": { schema: { type: "string", format: "binary" } },
        "image/gif": { schema: { type: "string", format: "binary" } },
      },
    },
    401: { description: "Authentication required", content: errorContent },
    404: { description: "Cover not found", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getCatalogCoverLookupRoute = createRoute({
  method: "get",
  path: "/api/v1/catalog/cover-lookup",
  tags: ["Catalog"],
  summary: "Lookup and proxy cover art from Open Library by book title and optional author",
  request: {
    query: CoverLookupQuerySchema,
  },
  responses: {
    200: {
      description: "Validated cover image bytes",
      content: {
        "image/jpeg": { schema: { type: "string", format: "binary" } },
        "image/png": { schema: { type: "string", format: "binary" } },
        "image/webp": { schema: { type: "string", format: "binary" } },
        "image/gif": { schema: { type: "string", format: "binary" } },
      },
    },
    204: { description: "No cover found for this title/author" },
    400: { description: "Invalid query parameters", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getCatalogSuggestionsRoute = createRoute({
  method: "get",
  path: "/api/v1/catalog/suggestions",
  tags: ["Catalog"],
  summary: "Get DB-only Open Catalog suggestions personalized by user interests",
  request: {
    query: CatalogSuggestionsQuerySchema,
  },
  responses: {
    200: {
      description: "Open Catalog suggestions (never calls live upstream providers)",
      content: { "application/json": { schema: CatalogSuggestionsEnvelopeSchema } },
    },
    304: { description: "Not modified" },
    400: { description: "Invalid filter", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    415: { description: "Unsupported format", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

const getCatalogSearchRoute = createRoute({
  method: "get",
  path: "/api/v1/catalog/search",
  tags: ["Catalog"],
  summary: "Search Open Catalog across cached and federated Tier 1 providers",
  request: {
    query: CatalogSearchQuerySchema,
  },
  responses: {
    200: {
      description: "Federated search results (supports partial provider degradation)",
      content: { "application/json": { schema: CatalogSearchEnvelopeSchema } },
    },
    304: { description: "Not modified" },
    400: { description: "Invalid search query", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    415: { description: "Unsupported format", content: errorContent },
    503: {
      description: "All providers unavailable or service unconfigured",
      content: errorContent,
    },
  },
});

const getCatalogDownloadRoute = createRoute({
  method: "get",
  path: "/api/v1/catalog/items/{catalogId}/download",
  tags: ["Catalog"],
  summary: "Resolve a download manifest or stream a verified Open Catalog ebook",
  request: {
    params: CatalogIdParamsSchema,
    query: CatalogDownloadQuerySchema,
  },
  responses: {
    200: {
      description: "Download manifest JSON (mode=manifest) or streamed ebook binary (mode=stream)",
      content: {
        "application/json": { schema: CatalogDownloadManifestEnvelopeSchema },
        "application/octet-stream": {
          schema: { type: "string", format: "binary" },
        },
      },
    },
    400: { description: "Invalid parameters", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "Host blocked or rights restricted", content: errorContent },
    404: { description: "Catalog item or asset not found", content: errorContent },
    413: { description: "File exceeds stream proxy limit", content: errorContent },
    415: { description: "Format unsupported or magic bytes mismatch", content: errorContent },
    429: { description: "Upstream rate limited", content: errorContent },
    502: { description: "Upstream unavailable", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
    504: { description: "Upstream timed out", content: errorContent },
  },
});

const postCatalogImportRoute = createRoute({
  method: "post",
  path: "/api/v1/catalog/items/{catalogId}/import",
  tags: ["Catalog"],
  summary: "Idempotently import an Open Catalog book into the user's library",
  request: {
    params: CatalogIdParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: CatalogImportRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Idempotent replay or book already imported",
      content: { "application/json": { schema: CatalogImportResponseEnvelopeSchema } },
    },
    201: {
      description: "Book imported into user library",
      content: { "application/json": { schema: CatalogImportResponseEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or rights restricted", content: errorContent },
    404: { description: "Catalog item or asset not found", content: errorContent },
    409: { description: "Idempotency conflict", content: errorContent },
    413: { description: "File too large", content: errorContent },
    415: { description: "Unsupported format", content: errorContent },
    503: { description: "Service not configured", content: errorContent },
  },
});

function parseCsvList(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const items = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return items.length > 0 ? items : undefined;
}

function parseFormatsCsv(raw: string | undefined): BookFormat[] | undefined {
  const items = parseCsvList(raw);
  if (items === undefined) return undefined;
  const formats: BookFormat[] = [];
  for (const item of items) {
    const lower = item.toLowerCase();
    if (!VALID_FORMATS.has(lower)) {
      throw new CatalogServiceError(
        "CATALOG_FORMAT_UNSUPPORTED",
        415,
        `The '${item}' format isn't supported.`,
      );
    }
    formats.push(lower as BookFormat);
  }
  return formats;
}

function parseSourcesCsv(raw: string | undefined): CatalogSource[] | undefined {
  const items = parseCsvList(raw);
  if (items === undefined) return undefined;
  const sources: CatalogSource[] = [];
  for (const item of items) {
    const lower = item.toLowerCase();
    if (!VALID_SOURCES.has(lower)) {
      throw new CatalogServiceError(
        "CATALOG_INVALID_FILTER",
        400,
        `We don't recognize the book source '${item}'.`,
      );
    }
    sources.push(lower as CatalogSource);
  }
  return sources;
}

function sanitizeAsciiFilename(raw: string, format: BookFormat): string {
  const withoutExt = raw.replace(/\.[a-z0-9]+$/i, "");
  const slug = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  const safeStem = slug.length > 0 ? slug : "catalog-book";
  return `${safeStem}.${format}`;
}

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
        message: "The book catalog isn't available right now. Please try again later.",
        requestId,
      },
    },
    503,
  );
}

async function requireCatalogContext(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<
  | { readonly ok: true; readonly session: SessionCheckSuccess; readonly deps: ResolvedCatalogDeps }
  | { readonly ok: false; readonly status: 401 | 503 }
> {
  const sessionCheck = verifiedSessionByRequest.get(c.req.raw);
  if (sessionCheck === undefined) {
    return { ok: false, status: 401 };
  }
  const deps = await helpers.runtime.resolveCatalogDeps();
  if (deps === null) {
    return { ok: false, status: 503 };
  }
  return { ok: true, session: sessionCheck, deps };
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function registerCatalogRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { runtime, resolveRequestId } = helpers;

  const catalogGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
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

  instance.use("/api/v1/catalog/*", catalogGuard);

  instance.openapi(getCatalogSuggestionsRoute, async (c) => {
    const ctx = await requireCatalogContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const result = await getSuggestedCatalogBooks(
      {
        entries: ctx.deps.entryRepo,
        bookLookup: ctx.deps.bookLookupPort,
        clock: runtime.clock,
        logger: ctx.deps.logger,
      },
      ctx.session.active.actor.userId,
      {
        topics: parseCsvList(query.topics),
        languages: parseCsvList(query.languages),
        formats: parseFormatsCsv(query.formats),
        sources: parseSourcesCsv(query.sources),
        authorYearStart: query.authorYearStart,
        authorYearEnd: query.authorYearEnd,
        excludeInLibrary: query.excludeInLibrary,
        sort: query.sort,
        limit: query.limit,
        cursor: query.cursor,
      },
      {
        userInterests: ctx.session.active.user.interests,
      },
    );

    return respondWithJsonEtag(
      c,
      {
        data: {
          items: result.items.map(toCatalogBookDto),
          appliedFilters: {
            topics: [...result.appliedFilters.topics],
            languages: [...result.appliedFilters.languages],
            formats: [...result.appliedFilters.formats],
            sources: [...result.appliedFilters.sources],
            sort: result.appliedFilters.sort,
          },
          sourcesStatus: [...result.sourcesStatus],
        },
        page: {
          limit: query.limit,
          nextCursor: result.nextCursor,
        },
      },
      PRIVATE_CATALOG_CACHE,
    ) as never;
  });

  instance.openapi(getCatalogSearchRoute, async (c) => {
    const ctx = await requireCatalogContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const query = c.req.valid("query");
    const parsedLanguages = parseCsvList(query.languages);
    const parsedFormats = parseFormatsCsv(query.formats);
    const parsedSources = parseSourcesCsv(query.sources);

    const result = await searchCatalogBooks(
      {
        providers: ctx.deps.providers,
        entries: ctx.deps.entryRepo,
        cache: ctx.deps.cacheRepo,
        providerState: ctx.deps.providerStateRepo,
        bookLookup: ctx.deps.bookLookupPort,
        hash: ctx.deps.hashPort,
        clock: runtime.clock,
        logger: ctx.deps.logger,
      },
      ctx.session.active.actor.userId,
      {
        q: query.q,
        title: query.title,
        author: query.author,
        isbn: query.isbn,
        topic: query.topic,
        languages: parsedLanguages,
        formats: parsedFormats,
        sources: parsedSources,
        publicDomainOnly: query.publicDomainOnly,
        sort: query.sort,
        limit: query.limit,
        cursor: query.cursor,
      },
    );

    return respondWithJsonEtag(
      c,
      {
        data: {
          items: result.items.map(toCatalogBookDto),
          appliedFilters: {
            ...(parsedLanguages ? { languages: parsedLanguages } : {}),
            ...(parsedFormats ? { formats: parsedFormats } : {}),
            ...(parsedSources ? { sources: parsedSources } : {}),
            sort: query.sort,
            publicDomainOnly: query.publicDomainOnly,
          },
          sourcesStatus: [...result.sourcesStatus],
          cacheHit: result.cacheHit,
        },
        page: {
          limit: query.limit,
          nextCursor: result.nextCursor,
        },
      },
      PRIVATE_CATALOG_CACHE,
    ) as never;
  });

  instance.openapi(getCatalogDownloadRoute, async (c) => {
    const ctx = await requireCatalogContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { catalogId } = c.req.valid("param");
    const query = c.req.valid("query");
    const resolution = await resolveCatalogDownload(
      {
        entries: ctx.deps.entryRepo,
        clock: runtime.clock,
        logger: ctx.deps.logger,
      },
      catalogId,
      {
        format: query.format,
        assetId: query.assetId,
        mode: query.mode,
      },
    );

    const requestId = resolveRequestId(c);

    if (resolution.mode === "manifest") {
      const expiresAt = new Date(runtime.clock.now().getTime() + MANIFEST_TTL_MS);
      return c.json(
        {
          data: toCatalogDownloadManifestDto(resolution, expiresAt),
          meta: { requestId },
        },
        200,
      );
    }

    let upstreamRes: Response;
    try {
      upstreamRes = await ctx.deps.outboundFetcher.fetch(resolution.targetUrl, {
        method: "GET",
        signal: c.req.raw.signal,
        allowArxiv: resolution.entry.source === "arxiv",
      });
    } catch (err) {
      if (err instanceof CatalogOutboundError) {
        if (err.code === "CATALOG_TIMEOUT") {
          throw new CatalogServiceError(
            "CATALOG_UPSTREAM_TIMEOUT",
            504,
            "Downloading this book took too long. Please try again.",
          );
        }
        throw new CatalogServiceError(
          "CATALOG_HOST_BLOCKED",
          err.status,
          "This download link isn't allowed for safety reasons.",
        );
      }
      throw new CatalogServiceError(
        "CATALOG_UPSTREAM_UNAVAILABLE",
        502,
        "Couldn't reach the book source right now. Please try again.",
      );
    }

    if (!upstreamRes.ok) {
      await upstreamRes.body?.cancel().catch(() => {});
      if (upstreamRes.status === 429) {
        const rawRetryAfter = upstreamRes.headers.get("retry-after");
        const parsedRetryAfter = rawRetryAfter ? Number.parseInt(rawRetryAfter, 10) : Number.NaN;
        throw new CatalogServiceError(
          "CATALOG_RATE_LIMITED",
          429,
          "Too many requests to this book source — please wait a moment and try again.",
          Number.isFinite(parsedRetryAfter) && parsedRetryAfter > 0
            ? { retryAfterSec: parsedRetryAfter }
            : undefined,
        );
      }
      if (upstreamRes.status === 404) {
        throw new CatalogServiceError("CATALOG_ITEM_NOT_FOUND", 404, "This book file couldn't be found.");
      }
      throw new CatalogServiceError(
        "CATALOG_UPSTREAM_UNAVAILABLE",
        502,
        "Couldn't download this book right now. Please try again.",
      );
    }

    const rawContentLength = upstreamRes.headers.get("content-length");
    let contentLength: number | undefined;
    if (rawContentLength !== null && /^\d+$/.test(rawContentLength.trim())) {
      const parsed = Number(rawContentLength.trim());
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        contentLength = parsed;
      }
    }

    if (contentLength !== undefined && contentLength > CATALOG_LIMITS.streamMaxBytes) {
      await upstreamRes.body?.cancel().catch(() => {});
      throw new CatalogServiceError(
        "CATALOG_FILE_TOO_LARGE",
        413,
        "This book is too large to download directly here. Please try opening it from the source.",
        { hint: "manifest" },
      );
    }

    if (!upstreamRes.body) {
      throw new CatalogServiceError(
        "CATALOG_UPSTREAM_UNAVAILABLE",
        502,
        "The book source sent an empty file. Please try again.",
      );
    }

    const reader = upstreamRes.body.getReader();
    const prefixChunks: Uint8Array[] = [];
    let prefixLength = 0;

    while (prefixLength < MAGIC_INSPECT_MIN_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        prefixChunks.push(value);
        prefixLength += value.byteLength;
      }
    }

    const prefixBytes = concatUint8Arrays(prefixChunks);
    if (
      prefixBytes.byteLength === 0 ||
      !verifyMagicBytesPrefix(resolution.asset.format, prefixBytes)
    ) {
      await reader.cancel().catch(() => {});
      throw new CatalogServiceError(
        "CATALOG_FORMAT_UNSUPPORTED",
        415,
        `This download didn't match the expected ${resolution.asset.format.toUpperCase()} book format.`,
      );
    }

    if (prefixBytes.byteLength > CATALOG_LIMITS.streamMaxBytes) {
      await reader.cancel().catch(() => {});
      throw new CatalogServiceError(
        "CATALOG_FILE_TOO_LARGE",
        413,
        "This book is too large to download directly here. Please try opening it from the source.",
        { hint: "manifest" },
      );
    }

    let bytesSent = prefixBytes.byteLength;
    let prefixSent = false;

    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!prefixSent) {
          prefixSent = true;
          controller.enqueue(prefixBytes);
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          if (value && value.byteLength > 0) {
            bytesSent += value.byteLength;
            if (bytesSent > CATALOG_LIMITS.streamMaxBytes) {
              await reader.cancel().catch(() => {});
              controller.error(
                new CatalogServiceError(
                  "CATALOG_FILE_TOO_LARGE",
                  413,
                  "Asset exceeded stream proxy limit while streaming",
                  { hint: "manifest" },
                ),
              );
              return;
            }
            controller.enqueue(value);
          }
        } catch (err) {
          controller.error(err);
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => {});
      },
    });

    const safeFilename = sanitizeAsciiFilename(
      resolution.suggestedFilename,
      resolution.asset.format,
    );

    const headers = new Headers();
    headers.set("Content-Type", resolution.asset.mimeType);
    headers.set("Content-Disposition", `attachment; filename="${safeFilename}"`);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Cache-Control", "private, no-store");
    headers.set("X-Lector-Catalog-Id", resolution.entry.catalogId);
    headers.set("X-Lector-Format", resolution.asset.format);
    headers.set("X-Lector-Source", resolution.entry.source);
    headers.set("X-Lector-License", resolution.entry.licenseStatus);
    headers.set("X-Request-Id", requestId);
    if (contentLength !== undefined) {
      headers.set("Content-Length", String(contentLength));
    }

    return new Response(stream, {
      status: 200,
      headers,
    });
  });

  instance.openapi(postCatalogImportRoute, async (c) => {
    const ctx = await requireCatalogContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { catalogId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await importCatalogBook(
      {
        entries: ctx.deps.entryRepo,
        books: ctx.deps.bookRepo,
        bookLookup: ctx.deps.bookLookupPort,
        receipts: ctx.deps.importReceiptPort,
        clock: runtime.clock,
        ids: runtime.idGenerator,
        logger: ctx.deps.logger,
      },
      ctx.session.active.actor.userId,
      {
        catalogId,
        operationId: body.operationId,
        assetId: body.assetId,
        format: body.format,
        originalFilename: body.originalFilename,
        sha256: body.sha256,
        byteSize: body.byteSize,
        storageTarget: body.storageTarget,
        driveFileId: body.driveFileId,
      },
    );

    const requestId = resolveRequestId(c);
    const status = result.alreadyImported || result.replayed ? 200 : 201;
    return c.json(
      {
        data: {
          book: toBookDto(result.book),
          alreadyImported: result.alreadyImported,
        },
        meta: { requestId },
      },
      status,
    );
  });

  instance.openapi(getCatalogItemCoverRoute, async (c) => {
    const ctx = await requireCatalogContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { catalogId } = c.req.valid("param");
    const requestId = resolveRequestId(c);
    const entry = await ctx.deps.entryRepo.findByCatalogId(catalogId, runtime.clock.now());
    if (!entry?.coverUrl?.startsWith("https://")) {
      return c.json(
        { error: { code: "NOT_FOUND" as const, message: "No cover image found for this book.", requestId } },
        404,
      );
    }

    try {
      const image = await fetchValidatedCoverImage(ctx.deps.outboundFetcher, entry.coverUrl);
      if (!image) {
        return c.json(
          { error: { code: "NOT_FOUND" as const, message: "Cover image isn't available right now.", requestId } },
          404,
        );
      }
      return buildCoverResponse(image);
    } catch {
      return c.json(
        { error: { code: "NOT_FOUND" as const, message: "Cover image isn't available right now.", requestId } },
        404,
      );
    }
  });

  instance.openapi(getCatalogCoverLookupRoute, async (c) => {
    const ctx = await requireCatalogContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { title, author } = c.req.valid("query");
    try {
      const coverUrl = await lookupOpenLibraryCoverUrl(ctx.deps.outboundFetcher, {
        title,
        ...(author !== undefined ? { author } : {}),
      });
      if (!coverUrl) {
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": COVER_CACHE_CONTROL },
        });
      }
      const image = await fetchValidatedCoverImage(ctx.deps.outboundFetcher, coverUrl);
      if (!image) {
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": COVER_CACHE_CONTROL },
        });
      }
      return buildCoverResponse(image);
    } catch {
      return new Response(null, {
        status: 204,
        headers: { "Cache-Control": COVER_CACHE_CONTROL },
      });
    }
  });
}
