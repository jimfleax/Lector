import {
  BookEnvelopeSchema,
  BookListEnvelopeSchema,
  type BookListQuery,
  BookListQuerySchema,
  type BookPreferences,
  BookPreferencesEnvelopeSchema,
  type BookRecord,
  type Collection,
  CollectionEnvelopeSchema,
  CollectionListEnvelopeSchema,
  type CollectionMembership,
  CollectionMembershipEnvelopeSchema,
  type CreateBookRequest,
  CreateBookRequestSchema,
  type CreateCollectionRequest,
  CreateCollectionRequestSchema,
  type ReadingProgress,
  ReadingProgressEnvelopeSchema,
  type UpdateBookPreferencesRequest,
  UpdateBookPreferencesRequestSchema,
  type UpdateBookRequest,
  UpdateBookRequestSchema,
  type UpdateCollectionRequest,
  UpdateCollectionRequestSchema,
  type UpsertReadingProgressRequest,
  UpsertReadingProgressRequestSchema,
} from "@lector/contracts";
import {
  ApiError,
  buildQueryString,
  createHttpTransport,
  encodePublicId,
  extractErrorEnvelope,
} from "../lib/http.js";

export class LibraryApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "LibraryApiError";
  }
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface LibraryApiClient {
  listBooks(query?: Partial<BookListQuery>): Promise<PaginatedResult<BookRecord>>;
  createBook(input: CreateBookRequest): Promise<BookRecord>;
  getBook(bookId: string): Promise<BookRecord>;
  updateBook(bookId: string, input: UpdateBookRequest): Promise<BookRecord>;
  deleteBook(bookId: string): Promise<void>;
  getBookPreferences(bookId: string): Promise<BookPreferences>;
  updateBookPreferences(
    bookId: string,
    input: UpdateBookPreferencesRequest,
  ): Promise<BookPreferences>;
  getProgress(bookId: string): Promise<ReadingProgress | null>;
  upsertProgress(bookId: string, input: UpsertReadingProgressRequest): Promise<ReadingProgress>;
  listCollections(query?: {
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedResult<Collection>>;
  createCollection(input: CreateCollectionRequest): Promise<Collection>;
  updateCollection(collectionId: string, input: UpdateCollectionRequest): Promise<Collection>;
  deleteCollection(collectionId: string): Promise<void>;
  addBookToCollection(collectionId: string, bookId: string): Promise<CollectionMembership>;
  removeBookFromCollection(collectionId: string, bookId: string): Promise<void>;
}

export interface CreateLibraryApiClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly onUnauthorized?: (error: Error) => void;
}

export function createLibraryApiClient(options: CreateLibraryApiClientOptions): LibraryApiClient {
  const transport = createHttpTransport({
    baseUrl: options.baseUrl,
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(response.status, body);
      return new LibraryApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async listBooks(query = {}): Promise<PaginatedResult<BookRecord>> {
      const validated = BookListQuerySchema.parse(query);
      const qs = buildQueryString({
        status: validated.status,
        format: validated.format,
        collectionId: validated.collectionId,
        q: validated.q,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await transport.requestJson(`/books${qs}`, { method: "GET" });
      const parsed = BookListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createBook(input: CreateBookRequest): Promise<BookRecord> {
      const validated = CreateBookRequestSchema.parse(input);
      const body = await transport.requestJson("/books", { method: "POST", body: validated });
      return BookEnvelopeSchema.parse(body).data;
    },

    async getBook(bookId: string): Promise<BookRecord> {
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}`, {
        method: "GET",
      });
      return BookEnvelopeSchema.parse(body).data;
    },

    async updateBook(bookId: string, input: UpdateBookRequest): Promise<BookRecord> {
      const validated = UpdateBookRequestSchema.parse(input);
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}`, {
        method: "PATCH",
        body: validated,
      });
      return BookEnvelopeSchema.parse(body).data;
    },

    async deleteBook(bookId: string): Promise<void> {
      await transport.requestVoid(`/books/${encodePublicId(bookId)}`, { method: "DELETE" });
    },

    async getBookPreferences(bookId: string): Promise<BookPreferences> {
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}/preferences`, {
        method: "GET",
      });
      return BookPreferencesEnvelopeSchema.parse(body).data;
    },

    async updateBookPreferences(
      bookId: string,
      input: UpdateBookPreferencesRequest,
    ): Promise<BookPreferences> {
      const validated = UpdateBookPreferencesRequestSchema.parse(input);
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}/preferences`, {
        method: "PUT",
        body: validated,
      });
      return BookPreferencesEnvelopeSchema.parse(body).data;
    },

    async getProgress(bookId: string): Promise<ReadingProgress | null> {
      try {
        const body = await transport.requestJson(`/books/${encodePublicId(bookId)}/progress`, {
          method: "GET",
        });
        if (body === null) {
          return null;
        }
        return ReadingProgressEnvelopeSchema.parse(body).data;
      } catch (error) {
        if (error instanceof LibraryApiError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },

    async upsertProgress(
      bookId: string,
      input: UpsertReadingProgressRequest,
    ): Promise<ReadingProgress> {
      const validated = UpsertReadingProgressRequestSchema.parse(input);
      const body = await transport.requestJson(`/books/${encodePublicId(bookId)}/progress`, {
        method: "PUT",
        body: validated,
      });
      return ReadingProgressEnvelopeSchema.parse(body).data;
    },

    async listCollections(query = {}): Promise<PaginatedResult<Collection>> {
      const qs = buildQueryString({
        cursor: query.cursor,
        limit: query.limit,
      });
      const body = await transport.requestJson(`/collections${qs}`, { method: "GET" });
      const parsed = CollectionListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createCollection(input: CreateCollectionRequest): Promise<Collection> {
      const validated = CreateCollectionRequestSchema.parse(input);
      const body = await transport.requestJson("/collections", {
        method: "POST",
        body: validated,
      });
      return CollectionEnvelopeSchema.parse(body).data;
    },

    async updateCollection(
      collectionId: string,
      input: UpdateCollectionRequest,
    ): Promise<Collection> {
      const validated = UpdateCollectionRequestSchema.parse(input);
      const body = await transport.requestJson(`/collections/${encodePublicId(collectionId)}`, {
        method: "PATCH",
        body: validated,
      });
      return CollectionEnvelopeSchema.parse(body).data;
    },

    async deleteCollection(collectionId: string): Promise<void> {
      await transport.requestVoid(`/collections/${encodePublicId(collectionId)}`, {
        method: "DELETE",
      });
    },

    async addBookToCollection(collectionId: string, bookId: string): Promise<CollectionMembership> {
      const body = await transport.requestJson(
        `/collections/${encodePublicId(collectionId)}/books/${encodePublicId(bookId)}`,
        { method: "PUT" },
      );
      return CollectionMembershipEnvelopeSchema.parse(body).data;
    },

    async removeBookFromCollection(collectionId: string, bookId: string): Promise<void> {
      await transport.requestVoid(
        `/collections/${encodePublicId(collectionId)}/books/${encodePublicId(bookId)}`,
        { method: "DELETE" },
      );
    },
  };
}
