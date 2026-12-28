import {
  type BookReview,
  BookReviewEnvelopeSchema,
  ErrorEnvelopeSchema,
  type UpsertBookReviewRequest,
  UpsertBookReviewRequestSchema,
} from "@lector/contracts";
import {
  CSRF_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../auth/api-client.js";

export class ReviewsApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ReviewsApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
  }
}

export interface ReviewsApiClient {
  getBookReview(bookId: string): Promise<BookReview | null>;
  upsertBookReview(bookId: string, input: UpsertBookReviewRequest): Promise<BookReview>;
}

export interface CreateReviewsApiClientOptions {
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

function toReviewsApiError(response: Response, body: unknown): ReviewsApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new ReviewsApiError(
      response.status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new ReviewsApiError(
    response.status,
    "REQUEST_FAILED",
    `Review request failed with status ${response.status}.`,
  );
}

export function createReviewsApiClient(
  options: CreateReviewsApiClientOptions = {},
): ReviewsApiClient {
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
      throw toReviewsApiError(response, body);
    }
    return body;
  }

  return {
    async getBookReview(bookId: string): Promise<BookReview | null> {
      const body = await requestJson(`/books/${encodeURIComponent(bookId)}/review`, {
        method: "GET",
      });
      return BookReviewEnvelopeSchema.parse(body).data;
    },

    async upsertBookReview(bookId: string, input: UpsertBookReviewRequest): Promise<BookReview> {
      const validated = UpsertBookReviewRequestSchema.parse(input);
      const body = await requestJson(`/books/${encodeURIComponent(bookId)}/review`, {
        method: "PUT",
        body: validated,
        includeCsrfToken: true,
      });
      const parsed = BookReviewEnvelopeSchema.parse(body).data;
      if (parsed === null) {
        throw new ReviewsApiError(500, "INVALID_RESPONSE", "Expected saved review in response.");
      }
      return parsed;
    },
  };
}
