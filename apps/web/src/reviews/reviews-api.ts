import {
  type BookReview,
  BookReviewEnvelopeSchema,
  type UpsertBookReviewRequest,
  UpsertBookReviewRequestSchema,
} from "@lector/contracts";
import {
  ApiError,
  createHttpTransport,
  encodePublicId,
  extractErrorEnvelope,
} from "../lib/http.js";

export class ReviewsApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "ReviewsApiError";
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
  readonly onUnauthorized?: (error: Error) => void;
}

export function createReviewsApiClient(
  options: CreateReviewsApiClientOptions = {},
): ReviewsApiClient {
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
        "Couldn’t load or save your review. Please try again.",
      );
      return new ReviewsApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async getBookReview(bookId: string): Promise<BookReview | null> {
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}/review`, {
        method: "GET",
      });
      return BookReviewEnvelopeSchema.parse(body).data;
    },

    async upsertBookReview(bookId: string, input: UpsertBookReviewRequest): Promise<BookReview> {
      const validated = UpsertBookReviewRequestSchema.parse(input);
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}/review`, {
        method: "PUT",
        body: validated,
      });
      const parsed = BookReviewEnvelopeSchema.parse(body).data;
      if (parsed === null) {
        throw new ReviewsApiError(
          500,
          "INVALID_RESPONSE",
          "Couldn’t confirm your review was saved. Please try again.",
        );
      }
      return parsed;
    },
  };
}
