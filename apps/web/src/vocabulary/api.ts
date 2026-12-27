import {
  type CreateVocabularyRequest,
  CreateVocabularyRequestSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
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
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCookieValue } from "../auth/api-client.js";
import type { PaginatedResult } from "../library/api.js";

export class VocabularyApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "VocabularyApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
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

function toSafeVocabularyApiError(status: number, body: unknown): VocabularyApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new VocabularyApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new VocabularyApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
}

export function createVocabularyApiClient(
  options: CreateVocabularyApiClientOptions,
): VocabularyApiClient {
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
      throw toSafeVocabularyApiError(response.status, body);
    }
    return { status: response.status, body };
  }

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
      const { body } = await requestJson(`/vocabulary${qs}`, { method: "GET" });
      const parsed = VocabularyListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async createVocabularyEntry(input: CreateVocabularyRequest): Promise<VocabularyEntry> {
      const validated = CreateVocabularyRequestSchema.parse(input);
      const { body } = await requestJson("/vocabulary", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return VocabularyEnvelopeSchema.parse(body).data;
    },

    async updateVocabularyEntry(
      entryId: string,
      input: UpdateVocabularyRequest,
    ): Promise<VocabularyEntry> {
      const validated = UpdateVocabularyRequestSchema.parse(input);
      const { body } = await requestJson(`/vocabulary/${encodePublicId(entryId)}`, {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
      });
      return VocabularyEnvelopeSchema.parse(body).data;
    },

    async deleteVocabularyEntry(entryId: string): Promise<TombstoneDeleteData> {
      const { body } = await requestJson(`/vocabulary/${encodePublicId(entryId)}`, {
        method: "DELETE",
        includeCsrfToken: true,
      });
      return TombstoneDeleteEnvelopeSchema.parse(body).data;
    },
  };
}
