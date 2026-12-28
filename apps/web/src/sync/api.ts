import {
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
import {
  ApiError,
  buildQueryString,
  createHttpTransport,
  encodePublicId,
  extractErrorEnvelope,
} from "../lib/http.js";

/** Typed HTTP client for Phase 4 sync endpoints (NO /sync/ack). */
export class SyncApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "SyncApiError";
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
  readonly onUnauthorized?: (error: Error) => void;
}

export function createSyncApiClient(options: CreateSyncApiClientOptions): SyncApiClient {
  const transport = createHttpTransport({
    baseUrl: options.baseUrl,
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(response.status, body);
      return new SyncApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async pushSyncOperations(input: SyncPushRequest): Promise<SyncPushResponseData> {
      const validated = SyncPushRequestSchema.parse(input);
      const body = await transport.requestJson("/sync/push", {
        method: "POST",
        body: validated,
      });
      return SyncPushResponseEnvelopeSchema.parse(body).data;
    },

    async pullSyncChanges(query = {}): Promise<SyncPullResponseData> {
      const validated = SyncPullQuerySchema.parse(query);
      const qs = buildQueryString({
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await transport.requestJson(`/sync/pull${qs}`, { method: "GET" });
      return SyncPullResponseEnvelopeSchema.parse(body).data;
    },

    async getSyncStatus(): Promise<SyncStatusData> {
      const body = await transport.requestJson("/sync/status", { method: "GET" });
      return SyncStatusResponseEnvelopeSchema.parse(body).data;
    },

    async listSyncConflicts(query = {}): Promise<SyncPaginatedResult<SyncConflict>> {
      const validated = SyncConflictListQuerySchema.parse(query);
      const qs = buildQueryString({
        status: validated.status,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await transport.requestJson(`/sync/conflicts${qs}`, { method: "GET" });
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
      const body = await transport.requestJson(
        `/sync/conflicts/${encodePublicId(conflictId)}/resolve`,
        {
          method: "POST",
          body: validated,
        },
      );
      return SyncConflictResolveEnvelopeSchema.parse(body).data;
    },
  };
}
