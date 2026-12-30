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

function parseStreamChunk(value: unknown): string | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const delta = (value as Record<string, unknown>).delta;
  return typeof delta === "string" && delta.length > 0 ? delta : null;
}

function parseStreamError(value: unknown): {
  status: number;
  code: string;
  message: string;
  requestId?: string;
  retryAfterSeconds?: number;
} {
  const obj = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    status: typeof obj.status === "number" && Number.isFinite(obj.status) ? obj.status : 502,
    code: typeof obj.code === "string" && obj.code.length > 0 ? obj.code : "AI_PROVIDER_ERROR",
    message:
      typeof obj.message === "string" && obj.message.length > 0
        ? obj.message
        : "Couldn't finish this AI answer. Please try again.",
    ...(typeof obj.requestId === "string" ? { requestId: obj.requestId } : {}),
    ...(typeof obj.retryAfterSeconds === "number" && Number.isFinite(obj.retryAfterSeconds)
      ? { retryAfterSeconds: obj.retryAfterSeconds }
      : {}),
  };
}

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

export interface AiRequestOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface AiStreamRequestOptions extends AiRequestOptions {
  readonly onChunk: (delta: string) => void;
}

export interface AiApiClient {
  requestAi(body: AiRequest, options?: AiRequestOptions): Promise<AiResponseData>;
  requestAiStream?(body: AiRequest, options: AiStreamRequestOptions): Promise<AiResponseData>;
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
    message:
      "Couldn't reach AI lookup right now. Check your connection and try again, or keep reading.",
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
      ? "Too many AI lookups right now. Please wait a moment and try again."
      : "Couldn't complete this AI lookup right now. Please try again in a moment.",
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
    async requestAi(body: AiRequest, reqOptions?: AiRequestOptions): Promise<AiResponseData> {
      const validated = AiRequestSchema.parse(body);
      const responseBody = await transport.requestJson("/ai/requests", {
        method: "POST",
        body: validated,
        ...(reqOptions?.signal !== undefined ? { signal: reqOptions.signal } : {}),
      });
      return AiResponseEnvelopeSchema.parse(responseBody).data;
    },

    async requestAiStream(
      body: AiRequest,
      reqOptions: AiStreamRequestOptions,
    ): Promise<AiResponseData> {
      const validated = AiRequestSchema.parse(body);
      const response = await transport.requestRaw("/ai/requests/stream", {
        method: "POST",
        body: validated,
        accept: "text/event-stream",
        ...(reqOptions.signal !== undefined ? { signal: reqOptions.signal } : {}),
      });

      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (!contentType.includes("text/event-stream") || !response.body) {
        const fallbackBody: unknown = await response.json();
        const data = AiResponseEnvelopeSchema.parse(fallbackBody).data;
        reqOptions.onChunk(data.outputText);
        return data;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";
      let doneData: AiResponseData | null = null;
      let streamError: AiApiError | null = null;

      const handleBlock = (rawBlock: string) => {
        const lines = rawBlock.split(/\r?\n/);
        let eventName = currentEvent;
        const dataLines: string[] = [];
        for (const rawLine of lines) {
          if (rawLine.startsWith(":")) {
            continue;
          }
          if (rawLine.startsWith("event:")) {
            eventName = rawLine.slice(6).trim();
          } else if (rawLine.startsWith("data:")) {
            dataLines.push(rawLine.slice(5).trimStart());
          }
        }
        currentEvent = "message";
        if (dataLines.length === 0) {
          return;
        }
        const rawData = dataLines.join("\n");
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawData);
        } catch {
          return;
        }
        if (eventName === "chunk") {
          const delta = parseStreamChunk(parsed);
          if (delta !== null) {
            reqOptions.onChunk(delta);
          }
          return;
        }
        if (eventName === "done") {
          const wrapped = AiResponseEnvelopeSchema.safeParse({ data: parsed });
          if (wrapped.success) {
            doneData = wrapped.data.data;
          }
          return;
        }
        if (eventName === "error") {
          const errObj = parseStreamError(parsed);
          streamError = new AiApiError(errObj.status, errObj.code, errObj.message, {
            ...(errObj.requestId !== undefined ? { requestId: errObj.requestId } : {}),
            ...(errObj.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: errObj.retryAfterSeconds }
              : {}),
          });
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? "";
          for (const block of blocks) {
            if (block.trim() !== "") {
              handleBlock(block);
            }
          }
        }
        buffer += decoder.decode();
        if (buffer.trim() !== "") {
          handleBlock(buffer);
        }
      } finally {
        reader.releaseLock();
      }

      if (streamError !== null) {
        throw streamError;
      }
      if (doneData === null) {
        throw new AiApiError(
          502,
          "AI_PROVIDER_ERROR",
          "This AI answer stopped before finishing. Please try again.",
        );
      }
      return doneData;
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
