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
  ErrorEnvelopeSchema,
  PublicIdSchema,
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
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCookieValue } from "../auth/api-client.js";

export class LibraryApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "LibraryApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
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

function toSafeLibraryApiError(status: number, body: unknown): LibraryApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new LibraryApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new LibraryApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
}

export function createLibraryApiClient(options: CreateLibraryApiClientOptions): LibraryApiClient {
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
      method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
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
      throw toSafeLibraryApiError(response.status, body);
    }
    return { status: response.status, body };
  }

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
      const { body } = await requestJson(`/books${qs}`, { method: "GET" });
      const parsed = BookListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createBook(input: CreateBookRequest): Promise<BookRecord> {
      const validated = CreateBookRequestSchema.parse(input);
      const { body } = await requestJson("/books", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return BookEnvelopeSchema.parse(body).data;
    },

    async getBook(bookId: string): Promise<BookRecord> {
      const { body } = await requestJson(`/books/${encodePublicId(bookId)}`, {
        method: "GET",
      });
      return BookEnvelopeSchema.parse(body).data;
    },

    async updateBook(bookId: string, input: UpdateBookRequest): Promise<BookRecord> {
      const validated = UpdateBookRequestSchema.parse(input);
      const { body } = await requestJson(`/books/${encodePublicId(bookId)}`, {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
      });
      return BookEnvelopeSchema.parse(body).data;
    },

    async deleteBook(bookId: string): Promise<void> {
      await requestJson(`/books/${encodePublicId(bookId)}`, {
        method: "DELETE",
        includeCsrfToken: true,
      });
    },

    async getBookPreferences(bookId: string): Promise<BookPreferences> {
      const { body } = await requestJson(`/books/${encodePublicId(bookId)}/preferences`, {
        method: "GET",
      });
      return BookPreferencesEnvelopeSchema.parse(body).data;
    },

    async updateBookPreferences(
      bookId: string,
      input: UpdateBookPreferencesRequest,
    ): Promise<BookPreferences> {
      const validated = UpdateBookPreferencesRequestSchema.parse(input);
      const { body } = await requestJson(`/books/${encodePublicId(bookId)}/preferences`, {
        method: "PUT",
        body: validated,
        includeCsrfToken: true,
      });
      return BookPreferencesEnvelopeSchema.parse(body).data;
    },

    async getProgress(bookId: string): Promise<ReadingProgress | null> {
      try {
        const { body } = await requestJson(`/books/${encodePublicId(bookId)}/progress`, {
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
      const { body } = await requestJson(`/books/${encodePublicId(bookId)}/progress`, {
        method: "PUT",
        body: validated,
        includeCsrfToken: true,
      });
      return ReadingProgressEnvelopeSchema.parse(body).data;
    },

    async listCollections(query = {}): Promise<PaginatedResult<Collection>> {
      const qs = buildQueryString({
        cursor: query.cursor,
        limit: query.limit,
      });
      const { body } = await requestJson(`/collections${qs}`, { method: "GET" });
      const parsed = CollectionListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createCollection(input: CreateCollectionRequest): Promise<Collection> {
      const validated = CreateCollectionRequestSchema.parse(input);
      const { body } = await requestJson("/collections", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return CollectionEnvelopeSchema.parse(body).data;
    },

    async updateCollection(
      collectionId: string,
      input: UpdateCollectionRequest,
    ): Promise<Collection> {
      const validated = UpdateCollectionRequestSchema.parse(input);
      const { body } = await requestJson(`/collections/${encodePublicId(collectionId)}`, {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
      });
      return CollectionEnvelopeSchema.parse(body).data;
    },

    async deleteCollection(collectionId: string): Promise<void> {
      await requestJson(`/collections/${encodePublicId(collectionId)}`, {
        method: "DELETE",
        includeCsrfToken: true,
      });
    },

    async addBookToCollection(collectionId: string, bookId: string): Promise<CollectionMembership> {
      const { body } = await requestJson(
        `/collections/${encodePublicId(collectionId)}/books/${encodePublicId(bookId)}`,
        {
          method: "POST",
          includeCsrfToken: true,
        },
      );
      return CollectionMembershipEnvelopeSchema.parse(body).data;
    },

    async removeBookFromCollection(collectionId: string, bookId: string): Promise<void> {
      await requestJson(
        `/collections/${encodePublicId(collectionId)}/books/${encodePublicId(bookId)}`,
        {
          method: "DELETE",
          includeCsrfToken: true,
        },
      );
    },
  };
}
