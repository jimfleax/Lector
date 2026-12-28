import {
  type CreateVocabularyRequest,
  CreateVocabularyRequestSchema,
  type TombstoneDeleteData,
  TombstoneDeleteEnvelopeSchema,
  type UpdateVocabularyRequest,
  UpdateVocabularyRequestSchema,
  type VocabularyEntry,
  VocabularyEnvelopeSchema,
  VocabularyListEnvelopeSchema,
  type VocabularyListQuery,
  VocabularyListQuerySchema,
} from "@lector/contracts";
import {
  ApiError,
  buildQueryString,
  createHttpTransport,
  encodePublicId,
  extractErrorEnvelope,
} from "../lib/http.js";
import type { PaginatedResult } from "../library/api.js";

export class VocabularyApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "VocabularyApiError";
  }
}

export interface VocabularyApiClient {
  listVocabulary(query?: Partial<VocabularyListQuery>): Promise<PaginatedResult<VocabularyEntry>>;
  createVocabularyEntry(input: CreateVocabularyRequest): Promise<VocabularyEntry>;
  updateVocabularyEntry(entryId: string, input: UpdateVocabularyRequest): Promise<VocabularyEntry>;
  deleteVocabularyEntry(entryId: string): Promise<TombstoneDeleteData>;
}

export interface CreateVocabularyApiClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly onUnauthorized?: (error: Error) => void;
}

export function createVocabularyApiClient(
  options: CreateVocabularyApiClientOptions,
): VocabularyApiClient {
  const transport = createHttpTransport({
    baseUrl: options.baseUrl,
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(response.status, body);
      return new VocabularyApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async listVocabulary(query = {}): Promise<PaginatedResult<VocabularyEntry>> {
      const validated = VocabularyListQuerySchema.parse(query);
      const qs = buildQueryString({
        bookId: validated.bookId,
        reviewStatus: validated.reviewStatus,
        q: validated.q,
        includeDeleted: validated.includeDeleted ? "true" : undefined,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await transport.requestJson(`/vocabulary${qs}`, { method: "GET" });
      const parsed = VocabularyListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createVocabularyEntry(input: CreateVocabularyRequest): Promise<VocabularyEntry> {
      const validated = CreateVocabularyRequestSchema.parse(input);
      const body = await transport.requestJson("/vocabulary", {
        method: "POST",
        body: validated,
      });
      return VocabularyEnvelopeSchema.parse(body).data;
    },

    async updateVocabularyEntry(
      entryId: string,
      input: UpdateVocabularyRequest,
    ): Promise<VocabularyEntry> {
      const validated = UpdateVocabularyRequestSchema.parse(input);
      const body = await transport.requestJson(`/vocabulary/${encodePublicId(entryId)}`, {
        method: "PATCH",
        body: validated,
      });
      return VocabularyEnvelopeSchema.parse(body).data;
    },

    async deleteVocabularyEntry(entryId: string): Promise<TombstoneDeleteData> {
      const body = await transport.requestJson(`/vocabulary/${encodePublicId(entryId)}`, {
        method: "DELETE",
      });
      return TombstoneDeleteEnvelopeSchema.parse(body).data;
    },
  };
}
