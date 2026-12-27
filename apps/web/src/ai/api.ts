import {
  type AiCapabilitiesData,
  AiCapabilitiesEnvelopeSchema,
  type AiRequest,
  AiRequestSchema,
  type AiResponseData,
  AiResponseEnvelopeSchema,
  type AiUsageData,
  AiUsageEnvelopeSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import {
  CSRF_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../auth/api-client.js";

export interface AiStructuredError {
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly requestId?: string;
}

export class AiApiError extends Error implements AiStructuredError {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: {
      readonly retryAfterSeconds?: number;
      readonly requestId?: string;
    },
  ) {
    super(message);
    this.name = "AiApiError";
    this.status = status;
    this.code = code;
    if (options?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = options.retryAfterSeconds;
    }
    if (options?.requestId !== undefined) {
      this.requestId = options.requestId;
    }
  }
}

export interface AiApiClient {
  requestAi(body: AiRequest): Promise<AiResponseData>;
  getCapabilities(): Promise<AiCapabilitiesData>;
  getUsage(): Promise<AiUsageData>;
}

export interface CreateAiApiClientOptions {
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

/**
 * Parses a standard HTTP Retry-After header (delta-seconds or HTTP-date) into
 * non-negative integer seconds.
 */
export function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (headerValue === null) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed === "") {
    return undefined;
  }
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diffSeconds = Math.ceil((dateMs - Date.now()) / 1000);
    return diffSeconds > 0 ? diffSeconds : 0;
  }
  return undefined;
}

export function toAiStructuredError(error: unknown): AiStructuredError {
  if (error instanceof AiApiError) {
    return {
      code: error.code,
      message: error.message,
      status: error.status,
      ...(error.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
      ...(error.requestId !== undefined ? { requestId: error.requestId } : {}),
    };
  }
  return {
    code: "NETWORK_ERROR",
    message: "Unable to reach AI service. You can continue reading and retry later.",
    status: 0,
  };
}

function toSafeAiApiError(response: Response, body: unknown): AiApiError {
  const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("Retry-After"));
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new AiApiError(response.status, parsed.data.error.code, parsed.data.error.message, {
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      ...(parsed.data.error.requestId !== undefined
        ? { requestId: parsed.data.error.requestId }
        : {}),
    });
  }
  return new AiApiError(
    response.status,
    response.status === 429 ? "RATE_LIMITED" : "REQUEST_FAILED",
    response.status === 429
      ? "AI request limit reached. Please wait before retrying."
      : `AI request failed with status ${response.status}.`,
    retryAfterSeconds !== undefined ? { retryAfterSeconds } : undefined,
  );
}

/**
 * Headless API client for `/api/v1/ai/*`.
 * Reuses centralized CSRF resolution and never logs prompts, selected text, or keys.
 */
export function createAiApiClient(options: CreateAiApiClientOptions = {}): AiApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "/api/v1");
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;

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
      throw toSafeAiApiError(response, body);
    }
    return body;
  }

  return {
    async requestAi(body: AiRequest): Promise<AiResponseData> {
      const validated = AiRequestSchema.parse(body);
      const responseBody = await requestJson("/ai/requests", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return AiResponseEnvelopeSchema.parse(responseBody).data;
    },

    async getCapabilities(): Promise<AiCapabilitiesData> {
      const responseBody = await requestJson("/ai/capabilities", {
        method: "GET",
      });
      return AiCapabilitiesEnvelopeSchema.parse(responseBody).data;
    },

    async getUsage(): Promise<AiUsageData> {
      const responseBody = await requestJson("/ai/usage", {
        method: "GET",
      });
      return AiUsageEnvelopeSchema.parse(responseBody).data;
    },
  };
}
