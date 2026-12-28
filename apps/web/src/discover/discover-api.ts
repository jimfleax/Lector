import {
  type DiscoverySuggestionsData,
  DiscoverySuggestionsEnvelopeSchema,
  ErrorEnvelopeSchema,
  type InterestsData,
  InterestsEnvelopeSchema,
  UpdateInterestsRequestSchema,
} from "@lector/contracts";
import {
  CSRF_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../auth/api-client.js";

export class DiscoverApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "DiscoverApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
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

function toDiscoverApiError(response: Response, body: unknown): DiscoverApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new DiscoverApiError(
      response.status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new DiscoverApiError(
    response.status,
    "REQUEST_FAILED",
    `Discovery request failed with status ${response.status}.`,
  );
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
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "/api/v1");
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;

  function resolveCsrfToken(): string | undefined {
    return resolveCsrfTokenFromCookies(readCookie, options.getCsrfToken);
  }

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "PUT";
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
      throw toDiscoverApiError(response, body);
    }
    return body;
  }

  return {
    async getInterests(): Promise<InterestsData> {
      const body = await requestJson("/interests", { method: "GET" });
      return InterestsEnvelopeSchema.parse(body).data;
    },

    async updateInterests(interests: readonly string[]): Promise<InterestsData> {
      const validated = UpdateInterestsRequestSchema.parse({ interests: [...interests] });
      const body = await requestJson("/interests", {
        method: "PUT",
        body: validated,
        includeCsrfToken: true,
      });
      return InterestsEnvelopeSchema.parse(body).data;
    },

    async getSuggestions(limit?: number): Promise<DiscoverySuggestionsData> {
      const query = limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : "";
      const body = await requestJson(`/discover/suggestions${query}`, { method: "GET" });
      return DiscoverySuggestionsEnvelopeSchema.parse(body).data;
    },
  };
}
