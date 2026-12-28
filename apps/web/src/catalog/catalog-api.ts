import {
  type BookFormat,
  type CatalogDownloadManifest,
  CatalogDownloadManifestEnvelopeSchema,
  CatalogImportRequestSchema,
  type CatalogImportResponseData,
  CatalogImportResponseEnvelopeSchema,
  type CatalogSearchEnvelope,
  CatalogSearchEnvelopeSchema,
  type CatalogSearchSort,
  type CatalogStorageTarget,
  type CatalogSuggestionsEnvelope,
  CatalogSuggestionsEnvelopeSchema,
  type CatalogSuggestionsSort,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import {
  CSRF_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../auth/api-client.js";

export const DEFAULT_MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

export class CatalogApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly retryAfterSec?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { requestId?: string; retryAfterSec?: number } = {},
  ) {
    super(message);
    this.name = "CatalogApiError";
    this.status = status;
    this.code = code;
    if (options.requestId !== undefined) {
      this.requestId = options.requestId;
    }
    if (options.retryAfterSec !== undefined) {
      this.retryAfterSec = options.retryAfterSec;
    }
  }
}

export interface CatalogSuggestionsParams {
  readonly topics?: string;
  readonly languages?: string;
  readonly formats?: string;
  readonly sources?: string;
  readonly authorYearStart?: number;
  readonly authorYearEnd?: number;
  readonly excludeInLibrary?: boolean;
  readonly sort?: CatalogSuggestionsSort;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface CatalogSearchParams {
  readonly q?: string;
  readonly title?: string;
  readonly author?: string;
  readonly isbn?: string;
  readonly topic?: string;
  readonly languages?: string;
  readonly formats?: string;
  readonly sources?: string;
  readonly publicDomainOnly?: boolean;
  readonly sort?: CatalogSearchSort;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface CatalogDownloadStreamResult {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly filename: string;
  readonly licenseLabel: string;
}

export interface CatalogImportInput {
  readonly operationId?: string;
  readonly assetId: string;
  readonly format: BookFormat;
  readonly originalFilename: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly storageTarget?: CatalogStorageTarget;
  readonly driveFileId?: string;
}

export interface CatalogApiClient {
  getSuggestions(params?: CatalogSuggestionsParams): Promise<CatalogSuggestionsEnvelope>;
  searchCatalog(params: CatalogSearchParams): Promise<CatalogSearchEnvelope>;
  downloadCatalogItemStream(
    catalogId: string,
    format: BookFormat,
    assetId?: string,
    signal?: AbortSignal,
  ): Promise<CatalogDownloadStreamResult>;
  getCatalogDownloadManifest(
    catalogId: string,
    format: BookFormat,
    assetId?: string,
  ): Promise<CatalogDownloadManifest>;
  importCatalogBook(
    catalogId: string,
    body: CatalogImportInput,
  ): Promise<CatalogImportResponseData>;
}

export interface CreateCatalogApiClientOptions {
  readonly baseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly maxDownloadBytes?: number;
}

function defaultGetCookie(name: string): string | undefined {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return undefined;
  }
  return readCookieValue(document.cookie, name);
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

function generateOperationId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += value[i];
    }
  }
  return out;
}

function sanitizeFilename(raw: string | null, fallback: string): string {
  if (!raw) {
    return fallback;
  }
  const quoted = raw.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
  const candidate = quoted?.[1] ? decodeURIComponentSafe(quoted[1]) : "";
  const base = stripControlChars(candidate.replace(/^.*[\\/]/, "")).trim();
  if (!base || base === "." || base === "..") {
    return fallback;
  }
  return base.slice(0, 255);
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.trim() === "") {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toCatalogApiError(response: Response, body: unknown): CatalogApiError {
  const retryAfterSec = parseRetryAfterSeconds(response.headers.get("Retry-After"));
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new CatalogApiError(response.status, parsed.data.error.code, parsed.data.error.message, {
      requestId: parsed.data.error.requestId,
      ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
    });
  }
  return new CatalogApiError(
    response.status,
    "REQUEST_FAILED",
    `Catalog request failed with status ${response.status}.`,
    retryAfterSec !== undefined ? { retryAfterSec } : {},
  );
}

function buildQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

async function readBytesWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get("Content-Length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new CatalogApiError(
        413,
        "CATALOG_FILE_TOO_LARGE",
        `Catalog file exceeds maximum allowed size of ${maxBytes} bytes.`,
      );
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new CatalogApiError(
          413,
          "CATALOG_FILE_TOO_LARGE",
          `Catalog file exceeds maximum allowed size of ${maxBytes} bytes.`,
        );
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw new CatalogApiError(
      413,
      "CATALOG_FILE_TOO_LARGE",
      `Catalog file exceeds maximum allowed size of ${maxBytes} bytes.`,
    );
  }
  return new Uint8Array(buffer);
}

export function createCatalogApiClient(
  options: CreateCatalogApiClientOptions = {},
): CatalogApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "/api/v1");
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;
  const maxDownloadBytes = options.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES;

  function resolveCsrfToken(): string | undefined {
    return resolveCsrfTokenFromCookies(readCookie, options.getCsrfToken);
  }

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "POST";
      body?: unknown;
      includeCsrfToken?: boolean;
    },
  ): Promise<unknown> {
    const headers = new Headers();
    headers.set("Accept", "application/json");
    if (init.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (init.includeCsrfToken) {
      const csrfToken = resolveCsrfToken();
      if (csrfToken !== undefined && csrfToken !== "") {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }

    const requestInit: RequestInit = {
      method: init.method,
      credentials: "include",
      headers,
    };
    if (init.body !== undefined) {
      requestInit.body = JSON.stringify(init.body);
    }

    const response = await fetchImpl(`${baseUrl}${path}`, requestInit);
    const body = await parseJsonSafe(response);
    if (!response.ok) {
      throw toCatalogApiError(response, body);
    }
    return body;
  }

  return {
    async getSuggestions(
      params: CatalogSuggestionsParams = {},
    ): Promise<CatalogSuggestionsEnvelope> {
      const query = buildQueryString({
        topics: params.topics,
        languages: params.languages,
        formats: params.formats,
        sources: params.sources,
        authorYearStart: params.authorYearStart,
        authorYearEnd: params.authorYearEnd,
        excludeInLibrary: params.excludeInLibrary,
        sort: params.sort,
        limit: params.limit,
        cursor: params.cursor,
      });
      const body = await requestJson(`/catalog/suggestions${query}`, { method: "GET" });
      return CatalogSuggestionsEnvelopeSchema.parse(body);
    },

    async searchCatalog(params: CatalogSearchParams): Promise<CatalogSearchEnvelope> {
      const query = buildQueryString({
        q: params.q,
        title: params.title,
        author: params.author,
        isbn: params.isbn,
        topic: params.topic,
        languages: params.languages,
        formats: params.formats,
        sources: params.sources,
        publicDomainOnly: params.publicDomainOnly,
        sort: params.sort,
        limit: params.limit,
        cursor: params.cursor,
      });
      const body = await requestJson(`/catalog/search${query}`, { method: "GET" });
      return CatalogSearchEnvelopeSchema.parse(body);
    },

    async downloadCatalogItemStream(
      catalogId: string,
      format: BookFormat,
      assetId?: string,
      signal?: AbortSignal,
    ): Promise<CatalogDownloadStreamResult> {
      const encodedId = encodeURIComponent(catalogId);
      const query = buildQueryString({
        mode: "stream",
        format,
        assetId,
      });
      const requestInit: RequestInit = {
        method: "GET",
        credentials: "include",
        ...(signal !== undefined ? { signal } : {}),
      };
      const response = await fetchImpl(
        `${baseUrl}/catalog/items/${encodedId}/download${query}`,
        requestInit,
      );
      if (!response.ok) {
        const body = await parseJsonSafe(response);
        throw toCatalogApiError(response, body);
      }

      const bytes = await readBytesWithLimit(response, maxDownloadBytes);
      const contentType = response.headers.get("Content-Type") ?? "application/octet-stream";
      const safeFallback = `catalog-book.${format}`;
      const filename = sanitizeFilename(response.headers.get("Content-Disposition"), safeFallback);
      const licenseLabel = response.headers.get("X-Catalog-License-Label") ?? "";

      return { bytes, contentType, filename, licenseLabel };
    },

    async getCatalogDownloadManifest(
      catalogId: string,
      format: BookFormat,
      assetId?: string,
    ): Promise<CatalogDownloadManifest> {
      const encodedId = encodeURIComponent(catalogId);
      const query = buildQueryString({
        mode: "manifest",
        format,
        assetId,
      });
      const body = await requestJson(`/catalog/items/${encodedId}/download${query}`, {
        method: "GET",
      });
      return CatalogDownloadManifestEnvelopeSchema.parse(body).data;
    },

    async importCatalogBook(
      catalogId: string,
      body: CatalogImportInput,
    ): Promise<CatalogImportResponseData> {
      const encodedId = encodeURIComponent(catalogId);
      const validated = CatalogImportRequestSchema.parse({
        operationId: body.operationId ?? generateOperationId(),
        assetId: body.assetId,
        format: body.format,
        originalFilename: body.originalFilename,
        sha256: body.sha256,
        byteSize: body.byteSize,
        storageTarget: body.storageTarget ?? "local_only",
        ...(body.driveFileId !== undefined ? { driveFileId: body.driveFileId } : {}),
      });
      const responseBody = await requestJson(`/catalog/items/${encodedId}/import`, {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return CatalogImportResponseEnvelopeSchema.parse(responseBody).data;
    },
  };
}
