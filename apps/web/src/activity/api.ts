import {
  ErrorEnvelopeSchema,
  PublicIdSchema,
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
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCookieValue } from "../auth/api-client.js";

export class ActivityApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ActivityApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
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

function toSafeActivityApiError(status: number, body: unknown): ActivityApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new ActivityApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new ActivityApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
}

export function createActivityApiClient(
  options: CreateActivityApiClientOptions,
): ActivityApiClient {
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
      method: "GET" | "POST" | "PATCH" | "PUT";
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
      throw toSafeActivityApiError(response.status, body);
    }
    return { status: response.status, body };
  }

  return {
    async startReadingSession(input: StartReadingSessionRequest): Promise<ReadingSession> {
      const validated = StartReadingSessionRequestSchema.parse(input);
      const { body } = await requestJson("/reading-sessions", {
        method: "POST",
        body: validated,
        includeCsrfToken: true,
      });
      return ReadingSessionEnvelopeSchema.parse(body).data;
    },

    async updateReadingSession(
      sessionId: string,
      input: UpdateReadingSessionRequest,
    ): Promise<ReadingSession> {
      const validated = UpdateReadingSessionRequestSchema.parse(input);
      const { body } = await requestJson(`/reading-sessions/${encodePublicId(sessionId)}`, {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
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
      const { body } = await requestJson(`/reading-activity${qs}`, { method: "GET" });
      const parsed = ReadingActivityEnvelopeSchema.parse(body);
      return {
        summary: parsed.data.summary,
        sessions: parsed.data.sessions,
        nextCursor: parsed.meta.nextCursor ?? null,
      };
    },

    async getReadingGoals(): Promise<ReadingGoal> {
      const { body } = await requestJson("/reading-goals", { method: "GET" });
      return ReadingGoalEnvelopeSchema.parse(body).data;
    },

    async upsertReadingGoals(input: UpsertReadingGoalRequest): Promise<ReadingGoal> {
      const validated = UpsertReadingGoalRequestSchema.parse(input);
      const { body } = await requestJson("/reading-goals", {
        method: "PUT",
        body: validated,
        includeCsrfToken: true,
      });
      return ReadingGoalEnvelopeSchema.parse(body).data;
    },
  };
}
