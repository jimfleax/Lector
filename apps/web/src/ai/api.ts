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
import { ApiError, createHttpTransport } from "../lib/http.js";

export interface AiStructuredError {
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly requestId?: string;
}

export class AiApiError extends ApiError implements AiStructuredError {
  constructor(
    status: number,
    code: string,
    message: string,
    options?: {
      readonly retryAfterSeconds?: number;
      readonly requestId?: string;
    },
  ) {
    super(status, code, message, options);
    this.name = "AiApiError";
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
  readonly onUnauthorized?: (error: Error) => void;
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
    return Math.max(0, diffSeconds);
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
  const transport = createHttpTransport({
    baseUrl: options.baseUrl ?? "/api/v1",
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError: toSafeAiApiError,
  });

  return {
    async requestAi(body: AiRequest): Promise<AiResponseData> {
      const validated = AiRequestSchema.parse(body);
      const responseBody = await transport.requestJson("/ai/requests", {
        method: "POST",
        body: validated,
      });
      return AiResponseEnvelopeSchema.parse(responseBody).data;
    },

    async getCapabilities(): Promise<AiCapabilitiesData> {
      const responseBody = await transport.requestJson("/ai/capabilities", { method: "GET" });
      return AiCapabilitiesEnvelopeSchema.parse(responseBody).data;
    },

    async getUsage(): Promise<AiUsageData> {
      const responseBody = await transport.requestJson("/ai/usage", { method: "GET" });
      return AiUsageEnvelopeSchema.parse(responseBody).data;
    },
  };
}
