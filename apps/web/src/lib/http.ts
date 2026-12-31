import { ErrorEnvelopeSchema, PublicIdSchema } from "@lector/contracts";

export const CSRF_COOKIE_SECURE = "__Host-lector_csrf";
export const CSRF_COOKIE_INSECURE = "lector_csrf";
export const CSRF_COOKIE_NAMES = [CSRF_COOKIE_SECURE, CSRF_COOKIE_INSECURE] as const;
/** @deprecated Prefer `CSRF_COOKIE_INSECURE` or `CSRF_COOKIE_NAMES`. */
export const CSRF_COOKIE_NAME = CSRF_COOKIE_INSECURE;
export const CSRF_HEADER_NAME = "X-CSRF-Token";
export const CSRF_PROTECTION_HEADER_NAME = "X-CSRF-Protection";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface ApiErrorOptions {
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
}

/** Shared base error for typed Lector API clients. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: string, message: string, options?: ApiErrorOptions) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    if (options?.requestId !== undefined) {
      this.requestId = options.requestId;
    }
    if (options?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = options.retryAfterSeconds;
    }
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isCsrfRejected(): boolean {
    return this.code === "CSRF_REJECTED";
  }
}

export function readCookieValue(cookieHeader: string, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const rawKey = part.slice(0, eqIndex).trim();
    if (rawKey !== name) {
      continue;
    }
    const rawVal = part.slice(eqIndex + 1).trim();
    try {
      const decoded = decodeURIComponent(rawVal);
      return decoded === "" ? undefined : decoded;
    } catch {
      return rawVal === "" ? undefined : rawVal;
    }
  }
  return undefined;
}

export function resolveCsrfTokenFromCookies(
  readCookie: (name: string) => string | undefined,
  getFallback?: () => string | undefined,
): string | undefined {
  for (const name of CSRF_COOKIE_NAMES) {
    const cookieValue = readCookie(name);
    if (cookieValue !== undefined && cookieValue !== "") {
      // Handle callers passing either the raw value or a full cookie string.
      if (cookieValue.includes("=")) {
        const extracted = readCookieValue(cookieValue, name);
        if (extracted !== undefined) {
          return extracted;
        }
        continue;
      }
      return cookieValue;
    }
  }
  const fallback = getFallback?.();
  return fallback !== undefined && fallback !== "" ? fallback : undefined;
}

export function defaultGetCookie(name: string): string | undefined {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return undefined;
  }
  return readCookieValue(document.cookie, name);
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

export function encodePublicId(id: string): string {
  return encodeURIComponent(PublicIdSchema.parse(id));
}

export function buildQueryString(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs === "" ? "" : `?${qs}`;
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "AbortError"
  );
}

export async function parseJsonSafe(response: Response): Promise<unknown> {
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

export function extractErrorEnvelope(
  status: number,
  body: unknown,
  fallbackMessage = "Something went wrong. Please try again.",
): { status: number; code: string; message: string; requestId?: string } {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return {
      status,
      code: parsed.data.error.code,
      message: parsed.data.error.message,
      ...(parsed.data.error.requestId !== undefined
        ? { requestId: parsed.data.error.requestId }
        : {}),
    };
  }
  return {
    status,
    code: "REQUEST_FAILED",
    message: fallbackMessage,
  };
}

export interface HttpTransportOptions<TError extends Error = ApiError> {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly onUnauthorized?: (error: Error) => void;
  readonly toError?: (response: Response, body: unknown) => TError;
}

export interface HttpRequestInit {
  readonly method?: string;
  readonly body?: unknown;
  readonly rawBody?: BodyInit | null;
  readonly headers?: HeadersInit;
  readonly includeCsrfToken?: boolean;
  readonly accept?: string;
  readonly signal?: AbortSignal;
}

export interface HttpTransport {
  readonly baseUrl: string;
  resolveCsrfToken(): string | undefined;
  requestRaw(path: string, init?: HttpRequestInit): Promise<Response>;
  requestJson(path: string, init?: HttpRequestInit): Promise<unknown>;
  requestVoid(path: string, init?: HttpRequestInit): Promise<void>;
}

function defaultToApiError(response: Response, body: unknown): Error {
  const info = extractErrorEnvelope(response.status, body);
  return new ApiError(info.status, info.code, info.message, {
    ...(info.requestId !== undefined ? { requestId: info.requestId } : {}),
  });
}

/**
 * Create a reusable cookie/CSRF-aware HTTP transport for Lector API clients.
 * Centralizes `credentials: "include"`, double-submit CSRF injection, JSON parsing,
 * `ErrorEnvelope` decoding, `AbortSignal` passthrough, and optional `401` interception.
 */
export function createHttpTransport<TError extends Error = ApiError>(
  options: HttpTransportOptions<TError>,
): HttpTransport {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;
  const toError: (response: Response, body: unknown) => Error =
    options.toError ?? defaultToApiError;

  const resolveCsrfToken = (): string | undefined =>
    resolveCsrfTokenFromCookies(readCookie, options.getCsrfToken);

  const buildRequestInit = (init: HttpRequestInit = {}): RequestInit => {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    if (init.accept !== undefined) {
      headers.set("Accept", init.accept);
    } else if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }

    const shouldSendCsrf = init.includeCsrfToken ?? MUTATING_METHODS.has(method);
    if (shouldSendCsrf) {
      const csrfToken = resolveCsrfToken();
      if (csrfToken !== undefined && csrfToken !== "" && !headers.has(CSRF_HEADER_NAME)) {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }

    let body: BodyInit | null | undefined = init.rawBody;
    if (init.body !== undefined) {
      if (!headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      body = JSON.stringify(init.body);
    }

    const requestInit: RequestInit = {
      method,
      credentials: "include",
      headers,
    };
    if (body !== undefined) {
      requestInit.body = body;
    }
    if (init.signal !== undefined) {
      requestInit.signal = init.signal;
    }
    return requestInit;
  };

  const handleFailure = async (response: Response): Promise<never> => {
    const body = await parseJsonSafe(response);
    const error = toError(response, body);
    if (response.status === 401) {
      options.onUnauthorized?.(error);
    }
    throw error;
  };

  const requestRaw = async (path: string, init?: HttpRequestInit): Promise<Response> => {
    const response = await fetchImpl(`${baseUrl}${path}`, buildRequestInit(init));
    if (!response.ok) {
      return handleFailure(response);
    }
    return response;
  };

  const requestJson = async (path: string, init?: HttpRequestInit): Promise<unknown> => {
    const response = await requestRaw(path, init);
    if (response.status === 204) {
      return null;
    }
    const text = await response.text();
    if (text.trim() === "") {
      return null;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      const requestId = response.headers.get("x-request-id") ?? undefined;
      throw new ApiError(
        response.status,
        "INVALID_JSON_RESPONSE",
        "Received an invalid JSON response from the server.",
        requestId !== undefined ? { requestId } : undefined,
      );
    }
  };

  const requestVoid = async (path: string, init?: HttpRequestInit): Promise<void> => {
    await requestRaw(path, init);
  };

  return {
    baseUrl,
    resolveCsrfToken,
    requestRaw,
    requestJson,
    requestVoid,
  };
}
