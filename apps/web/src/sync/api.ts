import {
  ErrorEnvelopeSchema,
  PublicIdSchema,
  type SyncConflict,
  SyncConflictListEnvelopeSchema,
  type SyncConflictListQuery,
  SyncConflictListQuerySchema,
  SyncConflictResolveEnvelopeSchema,
  type SyncConflictResolveRequest,
  SyncConflictResolveRequestSchema,
  type SyncPullQuery,
  SyncPullQuerySchema,
  type SyncPullResponseData,
  SyncPullResponseEnvelopeSchema,
  type SyncPushRequest,
  SyncPushRequestSchema,
  type SyncPushResponseData,
  SyncPushResponseEnvelopeSchema,
  type SyncStatusData,
  SyncStatusResponseEnvelopeSchema,
} from "@lector/contracts";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCookieValue } from "../auth/api-client.js";

/**
 * Typed HTTP client for Phase 4 sync endpoints (NO /sync/ack).
 */
export class SyncApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "SyncApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
  }
}

export interface SyncPaginatedResult<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface SyncApiClient {
  pushSyncOperations(input: SyncPushRequest): Promise<SyncPushResponseData>;
  pullSyncChanges(query?: Partial<SyncPullQuery>): Promise<SyncPullResponseData>;
  getSyncStatus(): Promise<SyncStatusData>;
  listSyncConflicts(
    query?: Partial<SyncConflictListQuery>,
  ): Promise<SyncPaginatedResult<SyncConflict>>;
  resolveSyncConflict(conflictId: string, input: SyncConflictResolveRequest): Promise<SyncConflict>;
}

export interface CreateSyncApiClientOptions {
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

function toSafeSyncApiError(status: number, body: unknown): SyncApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new SyncApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new SyncApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
}

export function createSyncApiClient(options: CreateSyncApiClientOptions): SyncApiClient {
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
      method: "GET" | "POST";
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
      throw toSafeSyncApiError(response.status, body);
    }
    return body;
  }

  return {
    async pushSyncOperations(input: SyncPushRequest): Promise<SyncPushResponseData> {
      const validated = SyncPushRequestSchema.parse(input);
      const body = await requestJson("/sync/push", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return SyncPushResponseEnvelopeSchema.parse(body).data;
    },

    async pullSyncChanges(query = {}): Promise<SyncPullResponseData> {
      const validated = SyncPullQuerySchema.parse(query);
      const qs = buildQueryString({
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await requestJson(`/sync/pull${qs}`, { method: "GET" });
      return SyncPullResponseEnvelopeSchema.parse(body).data;
    },

    async getSyncStatus(): Promise<SyncStatusData> {
      const body = await requestJson("/sync/status", { method: "GET" });
      return SyncStatusResponseEnvelopeSchema.parse(body).data;
    },

    async listSyncConflicts(query = {}): Promise<SyncPaginatedResult<SyncConflict>> {
      const validated = SyncConflictListQuerySchema.parse(query);
      const qs = buildQueryString({
        status: validated.status,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await requestJson(`/sync/conflicts${qs}`, { method: "GET" });
      const parsed = SyncConflictListEnvelopeSchema.parse(body);
      return {
        items: parsed.data,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async resolveSyncConflict(
      conflictId: string,
      input: SyncConflictResolveRequest,
    ): Promise<SyncConflict> {
      const validated = SyncConflictResolveRequestSchema.parse(input);
      const body = await requestJson(`/sync/conflicts/${encodePublicId(conflictId)}/resolve`, {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return SyncConflictResolveEnvelopeSchema.parse(body).data;
    },
  };
}
