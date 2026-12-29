import {
  type DiscoverySuggestionsData,
  DiscoverySuggestionsEnvelopeSchema,
  type InterestsData,
  InterestsEnvelopeSchema,
  UpdateInterestsRequestSchema,
} from "@lector/contracts";
import { ApiError, createHttpTransport, extractErrorEnvelope } from "../lib/http.js";
import { invalidateSwrCache, readSwrCache, writeSwrCache } from "../lib/swr-cache.js";

export const DISCOVER_CACHE_PREFIX = "discover:";
export const DISCOVER_INTERESTS_KEY = "discover:interests";

export function buildDiscoverSuggestionsKey(limit?: number): string {
  return limit !== undefined
    ? `discover:suggestions:${encodeURIComponent(String(limit))}`
    : "discover:suggestions:default";
}

function normalizeSwrScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") {
    return null;
  }
  const trimmed = accountId.trim();
  return trimmed === "" ? null : trimmed;
}

export function readCachedInterests(accountId?: string | null): InterestsData | null {
  const scope = normalizeSwrScope(accountId);
  if (!scope) {
    return null;
  }
  return readSwrCache<InterestsData>(scope, DISCOVER_INTERESTS_KEY)?.data ?? null;
}

export function readCachedDiscoverSuggestions(
  accountId?: string | null,
  limit?: number,
): DiscoverySuggestionsData | null {
  const scope = normalizeSwrScope(accountId);
  if (!scope) {
    return null;
  }
  return (
    readSwrCache<DiscoverySuggestionsData>(scope, buildDiscoverSuggestionsKey(limit))?.data ?? null
  );
}

export class DiscoverApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "DiscoverApiError";
  }
}

export interface DiscoverApiClient {
  getInterests(): Promise<InterestsData>;
  updateInterests(interests: readonly string[]): Promise<InterestsData>;
  getSuggestions(limit?: number): Promise<DiscoverySuggestionsData>;
}

export interface CreateDiscoverApiClientOptions {
  readonly baseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly onUnauthorized?: (error: Error) => void;
  readonly accountId?: string | null;
}

export function isSafeHttpsUrl(url?: string): url is string {
  if (typeof url !== "string" || url.trim() === "") {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function createDiscoverApiClient(
  options: CreateDiscoverApiClientOptions = {},
): DiscoverApiClient {
  const scope = normalizeSwrScope(options.accountId);
  const transport = createHttpTransport({
    baseUrl: options.baseUrl ?? "/api/v1",
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(
        response.status,
        body,
        `Discovery request failed with status ${response.status}.`,
      );
      return new DiscoverApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async getInterests(): Promise<InterestsData> {
      const body = await transport.requestJson("/interests", { method: "GET" });
      const data = InterestsEnvelopeSchema.parse(body).data;
      if (scope) {
        writeSwrCache(scope, DISCOVER_INTERESTS_KEY, data);
      }
      return data;
    },

    async updateInterests(interests: readonly string[]): Promise<InterestsData> {
      const validated = UpdateInterestsRequestSchema.parse({ interests: [...interests] });
      const body = await transport.requestJson("/interests", {
        method: "PUT",
        body: validated,
      });
      const data = InterestsEnvelopeSchema.parse(body).data;
      if (scope) {
        invalidateSwrCache(scope, DISCOVER_CACHE_PREFIX);
        writeSwrCache(scope, DISCOVER_INTERESTS_KEY, data);
      }
      return data;
    },

    async getSuggestions(limit?: number): Promise<DiscoverySuggestionsData> {
      const query = limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : "";
      const body = await transport.requestJson(`/discover/suggestions${query}`, { method: "GET" });
      const data = DiscoverySuggestionsEnvelopeSchema.parse(body).data;
      if (scope) {
        writeSwrCache(scope, buildDiscoverSuggestionsKey(limit), data);
      }
      return data;
    },
  };
}
