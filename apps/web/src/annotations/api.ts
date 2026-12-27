import {
  type AnnotationListQuery,
  AnnotationListQuerySchema,
  type AnnotationRecord,
  AnnotationEnvelopeSchema,
  AnnotationListEnvelopeSchema,
  type CreateAnnotationRequest,
  CreateAnnotationRequestSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
  type TombstoneDeleteData,
  TombstoneDeleteEnvelopeSchema,
  type UpdateAnnotationRequest,
  UpdateAnnotationRequestSchema,
} from "@lector/contracts";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCookieValue } from "../auth/api-client.js";
import type { PaginatedResult } from "../library/api.js";

export class AnnotationsApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "AnnotationsApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
  }
}

export interface AnnotationsApiClient {
  listAnnotations(query?: Partial<AnnotationListQuery>): Promise<PaginatedResult<AnnotationRecord>>;
  listBookAnnotations(
    bookId: string,
    query?: Omit<Partial<AnnotationListQuery>, "bookId">,
  ): Promise<PaginatedResult<AnnotationRecord>>;
  createAnnotation(input: CreateAnnotationRequest): Promise<AnnotationRecord>;
  updateAnnotation(annotationId: string, input: UpdateAnnotationRequest): Promise<AnnotationRecord>;
  deleteAnnotation(annotationId: string): Promise<TombstoneDeleteData>;
}

export interface CreateAnnotationsApiClientOptions {
  readonly baseUrl: string;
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

function encodePublicId(id: string): string {
  return encodeURIComponent(PublicIdSchema.parse(id));
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs === "" ? "" : `?${qs}`;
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

function toSafeAnnotationsApiError(status: number, body: unknown): AnnotationsApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new AnnotationsApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new AnnotationsApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
}

export function createAnnotationsApiClient(
  options: CreateAnnotationsApiClientOptions,
): AnnotationsApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;

  function resolveCsrfToken(): string | undefined {
    const cookieValue = readCookie(CSRF_COOKIE_NAME);
    if (cookieValue !== undefined && cookieValue !== "") {
      if (cookieValue.includes("=")) {
        const extracted = readCookieValue(cookieValue, CSRF_COOKIE_NAME);
        if (extracted !== undefined) {
          return extracted;
        }
      }
      return cookieValue;
    }
    return options.getCsrfToken?.();
  }

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "POST" | "PATCH" | "DELETE";
      body?: unknown;
      includeCsrfToken?: boolean;
    },
  ): Promise<{ status: number; body: unknown }> {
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
      throw toSafeAnnotationsApiError(response.status, body);
    }
    return { status: response.status, body };
  }

  return {
    async listAnnotations(query = {}): Promise<PaginatedResult<AnnotationRecord>> {
      const validated = AnnotationListQuerySchema.parse(query);
      const qs = buildQueryString({
        bookId: validated.bookId,
        type: validated.type,
        q: validated.q,
        anchorState: validated.anchorState,
        includeDeleted: validated.includeDeleted ? "true" : undefined,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const { body } = await requestJson(`/annotations${qs}`, { method: "GET" });
      const parsed = AnnotationListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async listBookAnnotations(
      bookId: string,
      query = {},
    ): Promise<PaginatedResult<AnnotationRecord>> {
      const validated = AnnotationListQuerySchema.parse(query);
      const qs = buildQueryString({
        type: validated.type,
        q: validated.q,
        anchorState: validated.anchorState,
        includeDeleted: validated.includeDeleted ? "true" : undefined,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const { body } = await requestJson(`/books/${encodePublicId(bookId)}/annotations${qs}`, {
        method: "GET",
      });
      const parsed = AnnotationListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createAnnotation(input: CreateAnnotationRequest): Promise<AnnotationRecord> {
      const validated = CreateAnnotationRequestSchema.parse(input);
      const { body } = await requestJson("/annotations", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return AnnotationEnvelopeSchema.parse(body).data;
    },

    async updateAnnotation(
      annotationId: string,
      input: UpdateAnnotationRequest,
    ): Promise<AnnotationRecord> {
      const validated = UpdateAnnotationRequestSchema.parse(input);
      const { body } = await requestJson(`/annotations/${encodePublicId(annotationId)}`, {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
      });
      return AnnotationEnvelopeSchema.parse(body).data;
    },

    async deleteAnnotation(annotationId: string): Promise<TombstoneDeleteData> {
      const { body } = await requestJson(`/annotations/${encodePublicId(annotationId)}`, {
        method: "DELETE",
        includeCsrfToken: true,
      });
      return TombstoneDeleteEnvelopeSchema.parse(body).data;
    },
  };
}
