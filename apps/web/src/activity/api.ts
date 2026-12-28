import {
  type ReadingActivityData,
  ReadingActivityEnvelopeSchema,
  type ReadingActivityQuery,
  ReadingActivityQuerySchema,
  type ReadingGoal,
  ReadingGoalEnvelopeSchema,
  type ReadingSession,
  ReadingSessionEnvelopeSchema,
  type StartReadingSessionRequest,
  StartReadingSessionRequestSchema,
  type UpdateReadingSessionRequest,
  UpdateReadingSessionRequestSchema,
  type UpsertReadingGoalRequest,
  UpsertReadingGoalRequestSchema,
} from "@lector/contracts";
import {
  ApiError,
  buildQueryString,
  createHttpTransport,
  encodePublicId,
  extractErrorEnvelope,
} from "../lib/http.js";

export class ActivityApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "ActivityApiError";
  }
}

export interface ReadingActivityPage extends ReadingActivityData {
  readonly nextCursor: string | null;
}

export interface ActivityApiClient {
  startReadingSession(input: StartReadingSessionRequest): Promise<ReadingSession>;
  updateReadingSession(
    sessionId: string,
    input: UpdateReadingSessionRequest,
  ): Promise<ReadingSession>;
  getReadingActivity(query?: Partial<ReadingActivityQuery>): Promise<ReadingActivityPage>;
  getReadingGoals(): Promise<ReadingGoal>;
  upsertReadingGoals(input: UpsertReadingGoalRequest): Promise<ReadingGoal>;
}

export interface CreateActivityApiClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly onUnauthorized?: (error: Error) => void;
}

export function createActivityApiClient(
  options: CreateActivityApiClientOptions,
): ActivityApiClient {
  const transport = createHttpTransport({
    baseUrl: options.baseUrl,
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(response.status, body);
      return new ActivityApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async startReadingSession(input: StartReadingSessionRequest): Promise<ReadingSession> {
      const validated = StartReadingSessionRequestSchema.parse(input);
      const body = await transport.requestJson("/reading-sessions", {
        method: "POST",
        body: validated,
      });
      return ReadingSessionEnvelopeSchema.parse(body).data;
    },

    async updateReadingSession(
      sessionId: string,
      input: UpdateReadingSessionRequest,
    ): Promise<ReadingSession> {
      const validated = UpdateReadingSessionRequestSchema.parse(input);
      const body = await transport.requestJson(`/reading-sessions/${encodePublicId(sessionId)}`, {
        method: "PATCH",
        body: validated,
      });
      return ReadingSessionEnvelopeSchema.parse(body).data;
    },

    async getReadingActivity(query = {}): Promise<ReadingActivityPage> {
      const validated = ReadingActivityQuerySchema.parse(query);
      const qs = buildQueryString({
        from: validated.from,
        to: validated.to,
        bookId: validated.bookId,
        cursor: validated.cursor,
        limit: validated.limit,
      });
      const body = await transport.requestJson(`/reading-activity${qs}`, { method: "GET" });
      const parsed = ReadingActivityEnvelopeSchema.parse(body);
      return {
        summary: parsed.data.summary,
        sessions: parsed.data.sessions,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async getReadingGoals(): Promise<ReadingGoal> {
      const body = await transport.requestJson("/reading-goals", { method: "GET" });
      return ReadingGoalEnvelopeSchema.parse(body).data;
    },

    async upsertReadingGoals(input: UpsertReadingGoalRequest): Promise<ReadingGoal> {
      const validated = UpsertReadingGoalRequestSchema.parse(input);
      const body = await transport.requestJson("/reading-goals", {
        method: "PUT",
        body: validated,
      });
      return ReadingGoalEnvelopeSchema.parse(body).data;
    },
  };
}
