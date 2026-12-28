import {
  AnnotationEnvelopeSchema,
  AnnotationListEnvelopeSchema,
  type AnnotationListQuery,
  AnnotationListQuerySchema,
  type AnnotationRecord,
  type CreateAnnotationRequest,
  CreateAnnotationRequestSchema,
  type TombstoneDeleteData,
  TombstoneDeleteEnvelopeSchema,
  type UpdateAnnotationRequest,
  UpdateAnnotationRequestSchema,
} from "@lector/contracts";
import {
  ApiError,
  buildQueryString,
  createHttpTransport,
  encodePublicId,
  extractErrorEnvelope,
} from "../lib/http.js";
import type { PaginatedResult } from "../library/api.js";

export class AnnotationsApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "AnnotationsApiError";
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
  readonly onUnauthorized?: (error: Error) => void;
}

export function createAnnotationsApiClient(
  options: CreateAnnotationsApiClientOptions,
): AnnotationsApiClient {
  const transport = createHttpTransport({
    baseUrl: options.baseUrl,
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(response.status, body);
      return new AnnotationsApiError(info.status, info.code, info.message, info.requestId);
    },
  });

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
      const body = await transport.requestJson(`/annotations${qs}`, { method: "GET" });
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
      const body = await transport.requestJson(
        `/books/${encodePublicId(bookId)}/annotations${qs}`,
        {
          method: "GET",
        },
      );
      const parsed = AnnotationListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createAnnotation(input: CreateAnnotationRequest): Promise<AnnotationRecord> {
      const validated = CreateAnnotationRequestSchema.parse(input);
      const body = await transport.requestJson("/annotations", {
        method: "POST",
        body: validated,
      });
      return AnnotationEnvelopeSchema.parse(body).data;
    },

    async updateAnnotation(
      annotationId: string,
      input: UpdateAnnotationRequest,
    ): Promise<AnnotationRecord> {
      const validated = UpdateAnnotationRequestSchema.parse(input);
      const body = await transport.requestJson(`/annotations/${encodePublicId(annotationId)}`, {
        method: "PATCH",
        body: validated,
      });
      return AnnotationEnvelopeSchema.parse(body).data;
    },

    async deleteAnnotation(annotationId: string): Promise<TombstoneDeleteData> {
      const body = await transport.requestJson(`/annotations/${encodePublicId(annotationId)}`, {
        method: "DELETE",
      });
      return TombstoneDeleteEnvelopeSchema.parse(body).data;
    },
  };
}
