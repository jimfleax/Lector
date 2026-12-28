import {
  CreateExportRequestSchema,
  type DeletionStatusData,
  DeletionStatusEnvelopeSchema,
  type ExportJob,
  ExportJobListEnvelopeSchema,
  type PrivacySettings,
  PrivacySettingsEnvelopeSchema,
  StartDeletionEnvelopeSchema,
  type StartDeletionRequest,
  StartDeletionRequestSchema,
  type StartDeletionResponseData,
  type UpdatePrivacySettingsRequest,
  UpdatePrivacySettingsRequestSchema,
} from "@lector/contracts";
import { ApiError, createHttpTransport, extractErrorEnvelope } from "../lib/http.js";

export const DELETION_RESUME_TOKEN_HEADER = "X-Deletion-Resume-Token";
export const EXPORT_JOB_ID_HEADER = "X-Export-Job-Id";

export class SettingsApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "SettingsApiError";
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
  readonly onUnauthorized?: (error: Error) => void;
}

function parseContentDispositionFilename(headerValue: string | null): string | undefined {
  if (!headerValue) {
    return undefined;
  }
  const match = /filename="([^"]+)"/i.exec(headerValue);
  return match?.[1] || undefined;
}

function resumeHeaders(resumeToken?: string): HeadersInit | undefined {
  if (resumeToken === undefined || resumeToken.trim() === "") {
    return undefined;
  }
  return { [DELETION_RESUME_TOKEN_HEADER]: resumeToken };
}

export function createSettingsApiClient(
  options: CreateSettingsApiClientOptions = {},
): SettingsApiClient {
  const transport = createHttpTransport({
    baseUrl: options.baseUrl ?? "/api/v1",
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError(response, body) {
      const info = extractErrorEnvelope(
        response.status,
        body,
        `Settings request failed with status ${response.status}.`,
      );
      return new SettingsApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  return {
    async getPrivacySettings(): Promise<PrivacySettings> {
      const body = await transport.requestJson("/users/me/privacy", { method: "GET" });
      return PrivacySettingsEnvelopeSchema.parse(body).data;
    },

    async updatePrivacySettings(patch: UpdatePrivacySettingsRequest): Promise<PrivacySettings> {
      const validated = UpdatePrivacySettingsRequestSchema.parse(patch);
      const body = await transport.requestJson("/users/me/privacy", {
        method: "PATCH",
        body: validated,
      });
      return PrivacySettingsEnvelopeSchema.parse(body).data;
    },

    async listExportJobs(): Promise<ExportJob[]> {
      const body = await transport.requestJson("/users/me/export", { method: "GET" });
      return ExportJobListEnvelopeSchema.parse(body).data.jobs;
    },

    async downloadExportZip(input?: { includeAiHistory?: boolean }): Promise<ExportDownloadResult> {
      const validated = CreateExportRequestSchema.parse({
        includeAiHistory: input?.includeAiHistory ?? false,
      });
      const response = await transport.requestRaw("/users/me/export", {
        method: "POST",
        accept: "application/zip, application/json",
        body: validated,
      });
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
      const body = await transport.requestJson("/users/me", {
        method: "DELETE",
        body: validated,
      });
      return StartDeletionEnvelopeSchema.parse(body).data;
    },

    async getDeletionStatus(resumeToken?: string): Promise<DeletionStatusData> {
      const headers = resumeHeaders(resumeToken);
      const body = await transport.requestJson("/users/me/deletion", {
        method: "GET",
        ...(headers !== undefined ? { headers } : {}),
      });
      return DeletionStatusEnvelopeSchema.parse(body).data;
    },

    async resumeAccountDeletion(
      resumeToken?: string,
      resumeOptions?: { confirmDeleteManagedDriveFiles?: boolean },
    ): Promise<StartDeletionResponseData> {
      const payload: { confirmDeleteManagedDriveFiles?: boolean } = {};
      if (resumeOptions?.confirmDeleteManagedDriveFiles !== undefined) {
        payload.confirmDeleteManagedDriveFiles = resumeOptions.confirmDeleteManagedDriveFiles;
      }
      const headers = resumeHeaders(resumeToken);
      const body = await transport.requestJson("/users/me/deletion/resume", {
        method: "POST",
        body: payload,
        ...(headers !== undefined ? { headers } : {}),
      });
      return StartDeletionEnvelopeSchema.parse(body).data;
    },
  };
}
