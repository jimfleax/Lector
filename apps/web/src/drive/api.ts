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
  PublicIdSchema,
} from "@lector/contracts";
import {
  CSRF_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../auth/api-client.js";

export const DRIVE_DOWNLOAD_PATH_PREFIX = "/api/v1/integrations/google-drive/downloads/" as const;

export class DriveApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "DriveApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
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

function encodeDriveFileId(driveFileId: string): string {
  const trimmed = driveFileId.trim();
  if (trimmed.length === 0 || trimmed.length > 256) {
    throw new DriveApiError(400, "VALIDATION_ERROR", "Invalid Drive file id");
  }
  return encodeURIComponent(trimmed);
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
  return new DriveApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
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
    throw new DriveApiError(400, "VALIDATION_ERROR", "Download ticket or path is required");
  }
  if (trimmed.includes("://") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    throw new DriveApiError(400, "VALIDATION_ERROR", "Download URL must stay on backend route");
  }
  if (trimmed.startsWith("/")) {
    if (!trimmed.startsWith(DRIVE_DOWNLOAD_PATH_PREFIX)) {
      throw new DriveApiError(
        400,
        "VALIDATION_ERROR",
        "Download path must start with backend Drive downloads route",
      );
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

  function applyCsrfHeader(headers: Headers): void {
    const token = resolveCsrfTokenFromCookies(readCookie, options.getCsrfToken);
    if (token !== undefined) {
      headers.set(CSRF_HEADER_NAME, token);
    }
  }

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "POST" | "DELETE";
      body?: unknown;
      includeCsrfToken?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<unknown> {
    const headers = new Headers();
    headers.set("Accept", "application/json");
    if (init.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (init.includeCsrfToken) {
      applyCsrfHeader(headers);
    }

    const requestInit: RequestInit = {
      method: init.method,
      credentials: "include",
      headers,
      ...(init.signal !== undefined ? { signal: init.signal } : {}),
    };
    if (init.body !== undefined) {
      requestInit.body = JSON.stringify(init.body);
    }

    const response = await fetchImpl(`${baseUrl}${path}`, requestInit);
    const body = await parseJsonSafe(response);
    if (!response.ok) {
      throw toSafeDriveApiError(response.status, body);
    }
    return body;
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
        throw new DriveApiError(500, "INVALID_RESPONSE", "Expected begin connect response");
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
        throw new DriveApiError(500, "INVALID_RESPONSE", "Expected complete connect response");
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
              reject(new TypeError("Network error while uploading book to Google Drive"));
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
