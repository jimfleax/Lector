import {
  CreateExportRequestSchema,
  type DeletionStatusData,
  DeletionStatusEnvelopeSchema,
  ErrorEnvelopeSchema,
  type ExportJob,
  ExportJobListEnvelopeSchema,
  type PrivacySettings,
  PrivacySettingsEnvelopeSchema,
  type StartDeletionRequest,
  StartDeletionEnvelopeSchema,
  StartDeletionRequestSchema,
  type StartDeletionResponseData,
  type UpdatePrivacySettingsRequest,
  UpdatePrivacySettingsRequestSchema,
} from "@lector/contracts";
import {
  CSRF_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../auth/api-client.js";

export const DELETION_RESUME_TOKEN_HEADER = "X-Deletion-Resume-Token";
export const EXPORT_JOB_ID_HEADER = "X-Export-Job-Id";

export class SettingsApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "SettingsApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
  }
}

export interface ExportDownloadResult {
  readonly blob: Blob;
  readonly jobId: string | undefined;
  readonly filename: string | undefined;
}

export interface SettingsApiClient {
  getPrivacySettings(): Promise<PrivacySettings>;
  updatePrivacySettings(patch: UpdatePrivacySettingsRequest): Promise<PrivacySettings>;
  listExportJobs(): Promise<ExportJob[]>;
  downloadExportZip(input?: { includeAiHistory?: boolean }): Promise<ExportDownloadResult>;
  startAccountDeletion(input: StartDeletionRequest): Promise<StartDeletionResponseData>;
  getDeletionStatus(resumeToken?: string): Promise<DeletionStatusData>;
  resumeAccountDeletion(
    resumeToken?: string,
    options?: { confirmDeleteManagedDriveFiles?: boolean },
  ): Promise<StartDeletionResponseData>;
}

export interface CreateSettingsApiClientOptions {
  readonly baseUrl?: string;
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

function toSettingsApiError(response: Response, body: unknown): SettingsApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new SettingsApiError(
      response.status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new SettingsApiError(
    response.status,
    "REQUEST_FAILED",
    `Settings request failed with status ${response.status}.`,
  );
}

function parseContentDispositionFilename(headerValue: string | null): string | undefined {
  if (!headerValue) {
    return undefined;
  }
  const match = /filename="([^"]+)"/i.exec(headerValue);
  return match?.[1] || undefined;
}

export function createSettingsApiClient(
  options: CreateSettingsApiClientOptions = {},
): SettingsApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "/api/v1");
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;

  function resolveCsrfToken(): string | undefined {
    return resolveCsrfTokenFromCookies(readCookie, options.getCsrfToken);
  }

  function buildHeaders(init: {
    accept?: string;
    hasJsonBody?: boolean;
    includeCsrfToken?: boolean;
    resumeToken?: string | undefined;
  }): Headers {
    const headers = new Headers();
    headers.set("Accept", init.accept ?? "application/json");
    if (init.hasJsonBody) {
      headers.set("Content-Type", "application/json");
    }
    if (init.includeCsrfToken) {
      const csrfToken = resolveCsrfToken();
      if (csrfToken !== undefined && csrfToken !== "") {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }
    if (init.resumeToken !== undefined && init.resumeToken.trim() !== "") {
      headers.set(DELETION_RESUME_TOKEN_HEADER, init.resumeToken);
    }
    return headers;
  }

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "POST" | "PATCH" | "DELETE";
      body?: unknown;
      includeCsrfToken?: boolean;
      resumeToken?: string | undefined;
    },
  ): Promise<unknown> {
    const headers = buildHeaders({
      hasJsonBody: init.body !== undefined,
      includeCsrfToken: init.includeCsrfToken ?? false,
      resumeToken: init.resumeToken,
    });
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
      throw toSettingsApiError(response, body);
    }
    return body;
  }

  return {
    async getPrivacySettings(): Promise<PrivacySettings> {
      const body = await requestJson("/users/me/privacy", { method: "GET" });
      return PrivacySettingsEnvelopeSchema.parse(body).data;
    },

    async updatePrivacySettings(patch: UpdatePrivacySettingsRequest): Promise<PrivacySettings> {
      const validated = UpdatePrivacySettingsRequestSchema.parse(patch);
      const body = await requestJson("/users/me/privacy", {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
      });
      return PrivacySettingsEnvelopeSchema.parse(body).data;
    },

    async listExportJobs(): Promise<ExportJob[]> {
      const body = await requestJson("/users/me/export", { method: "GET" });
      return ExportJobListEnvelopeSchema.parse(body).data.jobs;
    },

    async downloadExportZip(input?: { includeAiHistory?: boolean }): Promise<ExportDownloadResult> {
      const validated = CreateExportRequestSchema.parse({
        includeAiHistory: input?.includeAiHistory ?? false,
      });
      const headers = buildHeaders({
        accept: "application/zip, application/json",
        hasJsonBody: true,
        includeCsrfToken: true,
      });
      const response = await fetchImpl(`${baseUrl}/users/me/export`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify(validated),
      });
      if (!response.ok) {
        const body = await parseJsonSafe(response);
        throw toSettingsApiError(response, body);
      }
      const blob = await response.blob();
      const rawJobId = response.headers.get(EXPORT_JOB_ID_HEADER);
      return {
        blob,
        jobId: rawJobId && rawJobId.trim() !== "" ? rawJobId : undefined,
        filename: parseContentDispositionFilename(response.headers.get("Content-Disposition")),
      };
    },

    async startAccountDeletion(input: StartDeletionRequest): Promise<StartDeletionResponseData> {
      const validated = StartDeletionRequestSchema.parse(input);
      const body = await requestJson("/users/me", {
        method: "DELETE",
        body: validated,
        includeCsrfToken: true,
      });
      return StartDeletionEnvelopeSchema.parse(body).data;
    },

    async getDeletionStatus(resumeToken?: string): Promise<DeletionStatusData> {
      const body = await requestJson("/users/me/deletion", {
        method: "GET",
        resumeToken,
      });
      return DeletionStatusEnvelopeSchema.parse(body).data;
    },

    async resumeAccountDeletion(
      resumeToken?: string,
      resumeOptions?: { confirmDeleteManagedDriveFiles?: boolean },
    ): Promise<StartDeletionResponseData> {
      const payload: {
        confirmDeleteManagedDriveFiles?: boolean;
      } = {};
      if (resumeOptions?.confirmDeleteManagedDriveFiles !== undefined) {
        payload.confirmDeleteManagedDriveFiles = resumeOptions.confirmDeleteManagedDriveFiles;
      }
      const body = await requestJson("/users/me/deletion/resume", {
        method: "POST",
        body: payload,
        includeCsrfToken: true,
        resumeToken,
      });
      return StartDeletionEnvelopeSchema.parse(body).data;
    },
  };
}
