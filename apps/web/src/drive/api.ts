import {
  type BookRecord,
  BookEnvelopeSchema,
  type DriveConnectBeginRequest,
  DriveConnectBeginRequestSchema,
  type DriveConnectBeginResponseData,
  type DriveConnectCompleteRequest,
  DriveConnectCompleteRequestSchema,
  type DriveConnectCompleteResponseData,
  DriveConnectResponseEnvelopeSchema,
  type DriveDeleteFileResponseData,
  DriveDeleteFileEnvelopeSchema,
  DriveDeleteFileRequestSchema,
  type DriveDisconnectResponseData,
  DriveDisconnectEnvelopeSchema,
  type DriveDownloadTicketResponseData,
  DriveDownloadTicketEnvelopeSchema,
  type DriveFolderEnsureData,
  DriveFolderEnsureEnvelopeSchema,
  type DriveImportRequest,
  DriveImportRequestSchema,
  type DriveStatusData,
  DriveStatusEnvelopeSchema,
  type DriveUploadResponseData,
  DriveUploadEnvelopeSchema,
  ErrorEnvelopeSchema,
} from "@lector/contracts";
import {
  ApiError,
  CSRF_HEADER_NAME,
  createHttpTransport,
  defaultGetCookie,
  encodePublicId,
  normalizeBaseUrl,
  parseJsonSafe,
  resolveCsrfTokenFromCookies,
} from "../lib/http.js";

export const DRIVE_DOWNLOAD_PATH_PREFIX = "/api/v1/integrations/google-drive/downloads/" as const;

export class DriveApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "DriveApiError";
  }
}

export interface DriveDownloadStreamResult {
  readonly stream: ReadableStream<Uint8Array>;
  readonly contentType?: string;
  readonly contentLength?: number;
  readBytes(): Promise<Uint8Array>;
}

export interface DriveUploadProgress {
  readonly loadedBytes: number;
  readonly totalBytes: number | null;
  readonly fraction: number | null;
}

export interface DriveApiClient {
  beginConnect(
    input?: Omit<DriveConnectBeginRequest, "mode">,
  ): Promise<DriveConnectBeginResponseData>;
  completeConnect(
    input: Omit<DriveConnectCompleteRequest, "mode">,
  ): Promise<DriveConnectCompleteResponseData>;
  getStatus(): Promise<DriveStatusData>;
  ensureFolder(): Promise<DriveFolderEnsureData>;
  importFile(input: DriveImportRequest): Promise<BookRecord>;
  createDownloadTicket(bookId: string): Promise<DriveDownloadTicketResponseData>;
  downloadByTicket(
    ticketOrPath: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<DriveDownloadStreamResult>;
  uploadBook(
    bookId: string,
    file: File | Blob,
    options?: {
      readonly fileName?: string;
      readonly signal?: AbortSignal;
      readonly onProgress?: (progress: DriveUploadProgress) => void;
    },
  ): Promise<DriveUploadResponseData>;
  disconnect(): Promise<DriveDisconnectResponseData>;
  retryRevoke(): Promise<DriveDisconnectResponseData>;
  deleteManagedFile(
    driveFileId: string,
    input: { readonly confirmed: true },
  ): Promise<DriveDeleteFileResponseData>;
}

export interface CreateDriveApiClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
  readonly getCsrfToken?: () => string | undefined;
  readonly onUnauthorized?: (error: Error) => void;
}

function encodeDriveFileId(driveFileId: string): string {
  const trimmed = driveFileId.trim();
  if (trimmed.length === 0 || trimmed.length > 256) {
    throw new DriveApiError(400, "VALIDATION_ERROR", "That Google Drive file isn't valid.");
  }
  return encodeURIComponent(trimmed);
}

function toSafeDriveApiError(status: number, body: unknown): DriveApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new DriveApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new DriveApiError(
    status,
    "REQUEST_FAILED",
    "Couldn't complete the Google Drive request. Please try again.",
  );
}

function parseContentLength(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const value = Number(header.trim());
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return undefined;
  }
  return value;
}

function resolveDownloadUrl(baseUrl: string, ticketOrPath: string): string {
  const trimmed = ticketOrPath.trim();
  if (trimmed.length === 0) {
    throw new DriveApiError(
      400,
      "VALIDATION_ERROR",
      "Couldn't start the download. Please try again.",
    );
  }
  if (trimmed.includes("://") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    throw new DriveApiError(
      400,
      "VALIDATION_ERROR",
      "Couldn't verify that download link. Please try again.",
    );
  }
  if (trimmed.startsWith("/")) {
    if (!trimmed.startsWith(DRIVE_DOWNLOAD_PATH_PREFIX)) {
      throw new DriveApiError(
        400,
        "VALIDATION_ERROR",
        "Couldn't verify that download link. Please try again.",
      );
    }
    if (/^https?:\/\//i.test(baseUrl)) {
      return `${new URL(baseUrl).origin}${trimmed}`;
    }
    return trimmed;
  }
  return `${baseUrl}/integrations/google-drive/downloads/${encodeURIComponent(trimmed)}`;
}

async function readAllStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function createDriveApiClient(options: CreateDriveApiClientOptions): DriveApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;
  const transport = createHttpTransport({
    baseUrl,
    fetchFn: fetchImpl,
    getCookie: readCookie,
    ...(options.getCsrfToken !== undefined ? { getCsrfToken: options.getCsrfToken } : {}),
    ...(options.onUnauthorized !== undefined ? { onUnauthorized: options.onUnauthorized } : {}),
    toError: (response, body) => toSafeDriveApiError(response.status, body),
  });

  function requestJson(
    path: string,
    init: {
      method: "GET" | "POST" | "DELETE";
      body?: unknown;
      includeCsrfToken?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<unknown> {
    return transport.requestJson(path, init);
  }

  return {
    async beginConnect(
      input: Omit<DriveConnectBeginRequest, "mode"> = {},
    ): Promise<DriveConnectBeginResponseData> {
      const payload = DriveConnectBeginRequestSchema.parse({ mode: "begin", ...input });
      const raw = await requestJson("/integrations/google-drive/connect", {
        method: "POST",
        body: payload,
        includeCsrfToken: true,
      });
      const parsed = DriveConnectResponseEnvelopeSchema.parse(raw);
      if (parsed.data.mode !== "begin") {
        throw new DriveApiError(
          500,
          "INVALID_RESPONSE",
          "Couldn't start connecting to Google Drive. Please try again.",
        );
      }
      return parsed.data;
    },

    async completeConnect(
      input: Omit<DriveConnectCompleteRequest, "mode">,
    ): Promise<DriveConnectCompleteResponseData> {
      const payload = DriveConnectCompleteRequestSchema.parse({ mode: "complete", ...input });
      const raw = await requestJson("/integrations/google-drive/connect", {
        method: "POST",
        body: payload,
        includeCsrfToken: true,
      });
      const parsed = DriveConnectResponseEnvelopeSchema.parse(raw);
      if (parsed.data.mode !== "complete") {
        throw new DriveApiError(
          500,
          "INVALID_RESPONSE",
          "Couldn't finish connecting to Google Drive. Please try again.",
        );
      }
      return parsed.data;
    },

    async getStatus(): Promise<DriveStatusData> {
      const raw = await requestJson("/integrations/google-drive/status", {
        method: "GET",
      });
      return DriveStatusEnvelopeSchema.parse(raw).data;
    },

    async ensureFolder(): Promise<DriveFolderEnsureData> {
      const raw = await requestJson("/integrations/google-drive/folder/ensure", {
        method: "POST",
        includeCsrfToken: true,
      });
      return DriveFolderEnsureEnvelopeSchema.parse(raw).data;
    },

    async importFile(input: DriveImportRequest): Promise<BookRecord> {
      const payload = DriveImportRequestSchema.parse(input);
      const raw = await requestJson("/integrations/google-drive/imports", {
        method: "POST",
        body: payload,
        includeCsrfToken: true,
      });
      return BookEnvelopeSchema.parse(raw).data;
    },

    async createDownloadTicket(bookId: string): Promise<DriveDownloadTicketResponseData> {
      const encodedBookId = encodePublicId(bookId);
      const raw = await requestJson(
        `/integrations/google-drive/books/${encodedBookId}/download-ticket`,
        {
          method: "POST",
          includeCsrfToken: true,
        },
      );
      return DriveDownloadTicketEnvelopeSchema.parse(raw).data;
    },

    async downloadByTicket(
      ticketOrPath: string,
      opts: { readonly signal?: AbortSignal } = {},
    ): Promise<DriveDownloadStreamResult> {
      const url = resolveDownloadUrl(baseUrl, ticketOrPath);
      const response = await fetchImpl(url, {
        method: "GET",
        credentials: "include",
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
      });

      if (!response.ok) {
        const body = await parseJsonSafe(response);
        throw toSafeDriveApiError(response.status, body);
      }

      const contentType = response.headers.get("Content-Type") ?? undefined;
      const contentLength = parseContentLength(response.headers.get("Content-Length"));
      if (response.body) {
        const stream = response.body;
        return {
          stream,
          ...(contentType !== undefined ? { contentType } : {}),
          ...(contentLength !== undefined ? { contentLength } : {}),
          readBytes: () => readAllStreamBytes(stream),
        };
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
      return {
        stream,
        ...(contentType !== undefined ? { contentType } : {}),
        contentLength: contentLength ?? bytes.byteLength,
        readBytes: async () => bytes,
      };
    },

    async uploadBook(
      bookId: string,
      file: File | Blob,
      opts: {
        readonly fileName?: string;
        readonly signal?: AbortSignal;
        readonly onProgress?: (progress: DriveUploadProgress) => void;
      } = {},
    ): Promise<DriveUploadResponseData> {
      const encodedBookId = encodePublicId(bookId);
      const formData = new FormData();
      const resolvedName =
        opts.fileName ?? (typeof File !== "undefined" && file instanceof File ? file.name : "book");
      formData.append("file", file, resolvedName);
      const url = `${baseUrl}/integrations/google-drive/books/${encodedBookId}/upload`;
      const csrfToken = resolveCsrfTokenFromCookies(readCookie, options.getCsrfToken);

      // Use XMLHttpRequest in real browsers when progress reporting is requested,
      // because fetch does not expose request-body upload progress events.
      if (
        opts.onProgress &&
        options.fetchFn === undefined &&
        typeof globalThis.XMLHttpRequest === "function"
      ) {
        const onProgress = opts.onProgress;
        const signal = opts.signal;
        const totalHint = file.size > 0 ? file.size : null;

        const body = await new Promise<{ ok: boolean; status: number; raw: unknown }>(
          (resolve, reject) => {
            if (signal?.aborted) {
              reject(signal.reason ?? new DOMException("Upload aborted", "AbortError"));
              return;
            }
            const xhr = new globalThis.XMLHttpRequest();
            const handleAbort = () => {
              xhr.abort();
            };
            const cleanup = () => {
              signal?.removeEventListener("abort", handleAbort);
            };
            signal?.addEventListener("abort", handleAbort, { once: true });

            xhr.open("POST", url, true);
            xhr.withCredentials = true;
            xhr.setRequestHeader("Accept", "application/json");
            if (csrfToken !== undefined) {
              xhr.setRequestHeader(CSRF_HEADER_NAME, csrfToken);
            }

            xhr.upload.onprogress = (event) => {
              const total = event.lengthComputable && event.total > 0 ? event.total : totalHint;
              onProgress({
                loadedBytes: event.loaded,
                totalBytes: total,
                fraction: total !== null && total > 0 ? Math.min(1, event.loaded / total) : null,
              });
            };

            xhr.onload = () => {
              cleanup();
              let parsed: unknown = null;
              if (xhr.responseText && xhr.responseText.trim() !== "") {
                try {
                  parsed = JSON.parse(xhr.responseText) as unknown;
                } catch {
                  parsed = null;
                }
              }
              resolve({
                ok: xhr.status >= 200 && xhr.status < 300,
                status: xhr.status,
                raw: parsed,
              });
            };

            xhr.onerror = () => {
              cleanup();
              reject(
                new TypeError(
                  "Connection lost while uploading to Google Drive. Please check your internet and try again.",
                ),
              );
            };

            xhr.onabort = () => {
              cleanup();
              reject(signal?.reason ?? new DOMException("Upload aborted", "AbortError"));
            };

            xhr.send(formData);
          },
        );

        if (!body.ok) {
          throw toSafeDriveApiError(body.status, body.raw);
        }
        return DriveUploadEnvelopeSchema.parse(body.raw).data;
      }

      const headers = new Headers();
      headers.set("Accept", "application/json");
      if (csrfToken !== undefined) {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }

      const response = await fetchImpl(url, {
        method: "POST",
        credentials: "include",
        headers,
        body: formData,
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
      });
      const body = await parseJsonSafe(response);
      if (!response.ok) {
        throw toSafeDriveApiError(response.status, body);
      }
      if (opts.onProgress && file.size > 0) {
        opts.onProgress({
          loadedBytes: file.size,
          totalBytes: file.size,
          fraction: 1,
        });
      }
      return DriveUploadEnvelopeSchema.parse(body).data;
    },

    async disconnect(): Promise<DriveDisconnectResponseData> {
      const raw = await requestJson("/integrations/google-drive/connection", {
        method: "DELETE",
        includeCsrfToken: true,
      });
      return DriveDisconnectEnvelopeSchema.parse(raw).data;
    },

    async retryRevoke(): Promise<DriveDisconnectResponseData> {
      const raw = await requestJson("/integrations/google-drive/connection/retry-revoke", {
        method: "POST",
        includeCsrfToken: true,
      });
      return DriveDisconnectEnvelopeSchema.parse(raw).data;
    },

    async deleteManagedFile(
      driveFileId: string,
      input: { readonly confirmed: true },
    ): Promise<DriveDeleteFileResponseData> {
      const payload = DriveDeleteFileRequestSchema.parse(input);
      const encodedFileId = encodeDriveFileId(driveFileId);
      const raw = await requestJson(`/integrations/google-drive/files/${encodedFileId}`, {
        method: "DELETE",
        body: payload,
        includeCsrfToken: true,
      });
      return DriveDeleteFileEnvelopeSchema.parse(raw).data;
    },
  };
}
