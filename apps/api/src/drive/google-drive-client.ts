import { randomBytes } from "node:crypto";
import {
  DRIVE_FILE_SCOPE,
  DRIVE_MAX_BINARY_BYTES,
  validateDriveScopeOnlyDriveFile,
} from "@lector/domain";

export const GOOGLE_DRIVE_SCOPE = DRIVE_FILE_SCOPE;
export const GOOGLE_DRIVE_MAX_BINARY_BYTES = DRIVE_MAX_BINARY_BYTES;

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const DEFAULT_TIMEOUT_MS = 15_000;

const ALLOWED_GOOGLE_HOSTS = new Set([
  "accounts.google.com",
  "oauth2.googleapis.com",
  "www.googleapis.com",
]);

export type GoogleDriveClientErrorCode =
  | "OAUTH_ERROR"
  | "INVALID_SCOPE"
  | "REDIRECT_BLOCKED"
  | "PAYLOAD_TOO_LARGE"
  | "REQUEST_FAILED"
  | "INVALID_INPUT"
  | "DISALLOWED_HOST";

export class GoogleDriveClientError extends Error {
  readonly code: GoogleDriveClientErrorCode;
  readonly status?: number | undefined;

  constructor(code: GoogleDriveClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = "GoogleDriveClientError";
    this.code = code;
    this.status = status;
  }
}

export interface GoogleDriveClientOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface GoogleOAuthTokenResult {
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly expiresIn: number;
  readonly scope: string;
}

export interface GoogleDriveRevokeResult {
  readonly revoked: true;
  readonly alreadyRevoked: boolean;
}

export interface GoogleDriveFolderResult {
  readonly id: string;
  readonly name: string;
  readonly created: boolean;
}

export interface GoogleDriveFileMetadata {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size?: number | undefined;
  readonly sha256Checksum?: string | undefined;
  readonly trashed?: boolean | undefined;
  readonly parents?: readonly string[] | undefined;
}

export interface GoogleDriveDownloadStreamResult {
  readonly stream: ReadableStream<Uint8Array>;
  readonly contentType: string;
  readonly contentLength?: number | undefined;
}

export interface GoogleDriveClient {
  buildAuthUrl(input: { state: string; loginHint?: string | undefined }): string;
  exchangeCodeForTokens(code: string): Promise<GoogleOAuthTokenResult>;
  refreshAccessToken(refreshToken: string): Promise<GoogleOAuthTokenResult>;
  revokeToken(token: string): Promise<GoogleDriveRevokeResult>;
  ensureFolder(input: {
    accessToken: string;
    name: string;
    parentId?: string | undefined;
  }): Promise<GoogleDriveFolderResult>;
  getFileMetadata(input: { accessToken: string; fileId: string }): Promise<GoogleDriveFileMetadata>;
  downloadFileStream(input: {
    accessToken: string;
    fileId: string;
    maxBytes?: number | undefined;
  }): Promise<GoogleDriveDownloadStreamResult>;
  uploadFile(input: {
    accessToken: string;
    name: string;
    mimeType: string;
    parentId?: string | undefined;
    data: Uint8Array;
  }): Promise<GoogleDriveFileMetadata>;
  deleteFile(input: { accessToken: string; fileId: string }): Promise<void>;
}

/**
 * Escapes backslashes and single quotes for Google Drive `q` search literals.
 */
export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function assertAllowedUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || !ALLOWED_GOOGLE_HOSTS.has(url.hostname)) {
    throw new GoogleDriveClientError("DISALLOWED_HOST", "Disallowed Google API host");
  }
  return url;
}

function assertNonEmpty(value: string, label: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GoogleDriveClientError("INVALID_INPUT", `${label} must be non-empty`);
  }
}

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "application/epub+zip",
  "application/pdf",
  "text/plain",
  "text/html",
  "application/xhtml+xml",
  "application/octet-stream",
]);

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function normalizeUploadMimeType(rawMimeType: string): string {
  assertNonEmpty(rawMimeType, "mimeType");
  if (hasControlChars(rawMimeType)) {
    throw new GoogleDriveClientError(
      "INVALID_INPUT",
      "mimeType contains invalid control characters",
    );
  }
  const base = (rawMimeType.split(";")[0] ?? "").trim().toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(base)) {
    throw new GoogleDriveClientError("INVALID_INPUT", "Unsupported MIME type for Drive upload");
  }
  return base;
}

function createByteLimitTransform(maxBytes: number): TransformStream<Uint8Array, Uint8Array> {
  let bytesRead = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytesRead += chunk.byteLength;
      if (bytesRead > maxBytes) {
        controller.error(
          new GoogleDriveClientError(
            "PAYLOAD_TOO_LARGE",
            `Drive file exceeds maximum allowed size (${maxBytes} bytes)`,
            413,
          ),
        );
        return;
      }
      controller.enqueue(chunk);
    },
  });
}

function parseDriveFileMetadata(raw: Record<string, unknown>): GoogleDriveFileMetadata {
  const id = typeof raw.id === "string" ? raw.id : "";
  const name = typeof raw.name === "string" ? raw.name : "";
  const mimeType = typeof raw.mimeType === "string" ? raw.mimeType : "application/octet-stream";
  if (id.length === 0 || name.length === 0) {
    throw new GoogleDriveClientError("REQUEST_FAILED", "Invalid Drive file metadata response");
  }

  let size: number | undefined;
  if (typeof raw.size === "string" && /^\d+$/.test(raw.size)) {
    size = Number(raw.size);
  } else if (typeof raw.size === "number" && Number.isFinite(raw.size) && raw.size >= 0) {
    size = raw.size;
  }

  const parents = Array.isArray(raw.parents)
    ? raw.parents.filter((p): p is string => typeof p === "string")
    : undefined;

  const sha256Checksum =
    typeof raw.sha256Checksum === "string" && /^[0-9a-f]{64}$/i.test(raw.sha256Checksum)
      ? raw.sha256Checksum.toLowerCase()
      : undefined;

  return {
    id,
    name,
    mimeType,
    ...(size !== undefined ? { size } : {}),
    ...(sha256Checksum !== undefined ? { sha256Checksum } : {}),
    ...(typeof raw.trashed === "boolean" ? { trashed: raw.trashed } : {}),
    ...(parents !== undefined ? { parents } : {}),
  };
}

function parseTokenResponse(
  raw: Record<string, unknown>,
  requireScopeValidation: boolean,
): GoogleOAuthTokenResult {
  const accessToken = typeof raw.access_token === "string" ? raw.access_token : "";
  const refreshToken = typeof raw.refresh_token === "string" ? raw.refresh_token : undefined;
  const expiresIn =
    typeof raw.expires_in === "number" && Number.isFinite(raw.expires_in) ? raw.expires_in : 0;
  const scope = typeof raw.scope === "string" ? raw.scope : "";

  if (accessToken.length === 0) {
    throw new GoogleDriveClientError("OAUTH_ERROR", "Google OAuth response missing access token");
  }

  if (requireScopeValidation && scope.length > 0) {
    const scopeCheck = validateDriveScopeOnlyDriveFile(scope.split(/\s+/));
    if (!scopeCheck.ok) {
      throw new GoogleDriveClientError("INVALID_SCOPE", "Google OAuth returned disallowed scope");
    }
  }

  return {
    accessToken,
    ...(refreshToken !== undefined ? { refreshToken } : {}),
    expiresIn,
    scope,
  };
}

/**
 * Creates a pure `fetch`-based Google Drive v3 + OAuth2 client.
 * Never logs or echoes Google access tokens, refresh tokens, or client secrets in errors.
 */
export function createGoogleDriveClient(options: GoogleDriveClientOptions): GoogleDriveClient {
  assertNonEmpty(options.clientId, "clientId");
  assertNonEmpty(options.clientSecret, "clientSecret");
  assertNonEmpty(options.redirectUri, "redirectUri");

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function doFetch(
    rawUrl: string,
    init: RequestInit,
    redirectErrorOnThrow: boolean,
  ): Promise<Response> {
    const url = assertAllowedUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url.toString(), {
        ...init,
        signal: controller.signal,
      });
    } catch (err) {
      if (redirectErrorOnThrow && err instanceof TypeError) {
        throw new GoogleDriveClientError(
          "REDIRECT_BLOCKED",
          "Google Drive download redirect blocked",
        );
      }
      throw new GoogleDriveClientError("REQUEST_FAILED", "Google Drive API request failed");
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    buildAuthUrl({ state, loginHint }) {
      assertNonEmpty(state, "state");
      const url = assertAllowedUrl(GOOGLE_AUTH_URL);
      url.searchParams.set("client_id", options.clientId);
      url.searchParams.set("redirect_uri", options.redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", GOOGLE_DRIVE_SCOPE);
      url.searchParams.set("include_granted_scopes", "false");
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      url.searchParams.set("state", state);
      if (loginHint !== undefined && loginHint.trim().length > 0) {
        url.searchParams.set("login_hint", loginHint.trim());
      }
      return url.toString();
    },

    async exchangeCodeForTokens(code: string): Promise<GoogleOAuthTokenResult> {
      assertNonEmpty(code, "code");
      const body = new URLSearchParams({
        code,
        client_id: options.clientId,
        client_secret: options.clientSecret,
        redirect_uri: options.redirectUri,
        grant_type: "authorization_code",
      });
      const response = await doFetch(
        GOOGLE_TOKEN_URL,
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
          redirect: "error",
        },
        false,
      );
      if (!response.ok) {
        throw new GoogleDriveClientError(
          "OAUTH_ERROR",
          `Google OAuth token exchange failed (status ${response.status})`,
          response.status,
        );
      }
      const raw = (await response.json()) as Record<string, unknown>;
      return parseTokenResponse(raw, true);
    },

    async refreshAccessToken(refreshToken: string): Promise<GoogleOAuthTokenResult> {
      assertNonEmpty(refreshToken, "refreshToken");
      const body = new URLSearchParams({
        refresh_token: refreshToken,
        client_id: options.clientId,
        client_secret: options.clientSecret,
        grant_type: "refresh_token",
      });
      const response = await doFetch(
        GOOGLE_TOKEN_URL,
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
          redirect: "error",
        },
        false,
      );
      if (!response.ok) {
        throw new GoogleDriveClientError(
          "OAUTH_ERROR",
          `Google OAuth token refresh failed (status ${response.status})`,
          response.status,
        );
      }
      const raw = (await response.json()) as Record<string, unknown>;
      return parseTokenResponse(raw, false);
    },

    async revokeToken(token: string): Promise<GoogleDriveRevokeResult> {
      assertNonEmpty(token, "token");
      const body = new URLSearchParams({ token });
      const response = await doFetch(
        GOOGLE_REVOKE_URL,
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
          redirect: "error",
        },
        false,
      );
      if (response.ok) {
        return { revoked: true, alreadyRevoked: false };
      }

      if (response.status === 400) {
        let errorCode = "";
        try {
          const parsed = (await response.json()) as { error?: unknown };
          errorCode = typeof parsed.error === "string" ? parsed.error : "";
        } catch {
          errorCode = "";
        }
        if (errorCode === "invalid_token") {
          return { revoked: true, alreadyRevoked: true };
        }
      }

      throw new GoogleDriveClientError(
        "OAUTH_ERROR",
        `Google OAuth token revoke failed (status ${response.status})`,
        response.status,
      );
    },

    async ensureFolder({ accessToken, name, parentId }): Promise<GoogleDriveFolderResult> {
      assertNonEmpty(accessToken, "accessToken");
      assertNonEmpty(name, "name");

      const queryParts = [
        `mimeType = '${FOLDER_MIME_TYPE}'`,
        `name = '${escapeDriveQueryValue(name)}'`,
        "trashed = false",
      ];
      if (parentId !== undefined && parentId.trim().length > 0) {
        queryParts.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
      }

      const listUrl = assertAllowedUrl(GOOGLE_DRIVE_FILES_URL);
      listUrl.searchParams.set("q", queryParts.join(" and "));
      listUrl.searchParams.set("fields", "files(id,name)");
      listUrl.searchParams.set("pageSize", "1");

      const listRes = await doFetch(
        listUrl.toString(),
        {
          method: "GET",
          headers: { authorization: `Bearer ${accessToken}` },
          redirect: "error",
        },
        false,
      );
      if (!listRes.ok) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          `Google Drive folder lookup failed (status ${listRes.status})`,
          listRes.status,
        );
      }

      const listData = (await listRes.json()) as { files?: Array<{ id?: string; name?: string }> };
      const existing = listData.files?.[0];
      if (existing?.id && existing.name) {
        return { id: existing.id, name: existing.name, created: false };
      }

      const createRes = await doFetch(
        `${GOOGLE_DRIVE_FILES_URL}?fields=id,name`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            name,
            mimeType: FOLDER_MIME_TYPE,
            ...(parentId !== undefined && parentId.trim().length > 0
              ? { parents: [parentId] }
              : {}),
          }),
          redirect: "error",
        },
        false,
      );
      if (!createRes.ok) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          `Google Drive folder creation failed (status ${createRes.status})`,
          createRes.status,
        );
      }

      const created = (await createRes.json()) as { id?: string; name?: string };
      if (!created.id || !created.name) {
        throw new GoogleDriveClientError("REQUEST_FAILED", "Invalid Drive folder response");
      }
      return { id: created.id, name: created.name, created: true };
    },

    async getFileMetadata({ accessToken, fileId }): Promise<GoogleDriveFileMetadata> {
      assertNonEmpty(accessToken, "accessToken");
      assertNonEmpty(fileId, "fileId");

      const url = assertAllowedUrl(
        `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,trashed,parents,sha256Checksum`,
      );
      const response = await doFetch(
        url.toString(),
        {
          method: "GET",
          headers: { authorization: `Bearer ${accessToken}` },
          redirect: "error",
        },
        false,
      );
      if (!response.ok) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          `Google Drive metadata request failed (status ${response.status})`,
          response.status,
        );
      }

      const raw = (await response.json()) as Record<string, unknown>;
      return parseDriveFileMetadata(raw);
    },

    async downloadFileStream({
      accessToken,
      fileId,
      maxBytes = GOOGLE_DRIVE_MAX_BINARY_BYTES,
    }): Promise<GoogleDriveDownloadStreamResult> {
      assertNonEmpty(accessToken, "accessToken");
      assertNonEmpty(fileId, "fileId");
      if (
        !Number.isInteger(maxBytes) ||
        maxBytes <= 0 ||
        maxBytes > GOOGLE_DRIVE_MAX_BINARY_BYTES
      ) {
        throw new GoogleDriveClientError("INVALID_INPUT", "Invalid maxBytes limit");
      }

      const url = assertAllowedUrl(
        `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
      );
      const response = await doFetch(
        url.toString(),
        {
          method: "GET",
          headers: { authorization: `Bearer ${accessToken}` },
          redirect: "error",
        },
        true,
      );
      if (!response.ok) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          `Google Drive download failed (status ${response.status})`,
          response.status,
        );
      }

      const rawLength = response.headers.get("content-length");
      const contentLength =
        rawLength !== null && /^\d+$/.test(rawLength.trim()) ? Number(rawLength.trim()) : undefined;
      if (contentLength !== undefined && contentLength > maxBytes) {
        await response.body?.cancel();
        throw new GoogleDriveClientError(
          "PAYLOAD_TOO_LARGE",
          `Drive file exceeds maximum allowed size (${maxBytes} bytes)`,
          413,
        );
      }

      if (response.body === null) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          "Google Drive download returned empty body",
        );
      }

      return {
        stream: response.body.pipeThrough(createByteLimitTransform(maxBytes)),
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        ...(contentLength !== undefined ? { contentLength } : {}),
      };
    },

    async uploadFile({
      accessToken,
      name,
      mimeType,
      parentId,
      data,
    }): Promise<GoogleDriveFileMetadata> {
      assertNonEmpty(accessToken, "accessToken");
      assertNonEmpty(name, "name");
      const safeMimeType = normalizeUploadMimeType(mimeType);
      if (data.byteLength > GOOGLE_DRIVE_MAX_BINARY_BYTES) {
        throw new GoogleDriveClientError(
          "PAYLOAD_TOO_LARGE",
          `Upload exceeds maximum allowed size (${GOOGLE_DRIVE_MAX_BINARY_BYTES} bytes)`,
          413,
        );
      }

      const boundary = `lector_drive_${randomBytes(16).toString("hex")}`;
      const metadata = JSON.stringify({
        name,
        mimeType: safeMimeType,
        ...(parentId !== undefined && parentId.trim().length > 0 ? { parents: [parentId] } : {}),
      });
      const preamble = Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${safeMimeType}\r\n\r\n`,
        "utf8",
      );
      const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
      const multipartBody = Buffer.concat([preamble, Buffer.from(data), epilogue]);

      const url = assertAllowedUrl(
        `${GOOGLE_DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,mimeType,size,parents`,
      );
      const response = await doFetch(
        url.toString(),
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
          redirect: "error",
        },
        false,
      );
      if (!response.ok) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          `Google Drive upload failed (status ${response.status})`,
          response.status,
        );
      }

      const raw = (await response.json()) as Record<string, unknown>;
      return parseDriveFileMetadata(raw);
    },

    async deleteFile({ accessToken, fileId }): Promise<void> {
      assertNonEmpty(accessToken, "accessToken");
      assertNonEmpty(fileId, "fileId");

      const url = assertAllowedUrl(`${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`);
      const response = await doFetch(
        url.toString(),
        {
          method: "DELETE",
          headers: { authorization: `Bearer ${accessToken}` },
          redirect: "error",
        },
        false,
      );
      if (!response.ok) {
        throw new GoogleDriveClientError(
          "REQUEST_FAILED",
          `Google Drive delete failed (status ${response.status})`,
          response.status,
        );
      }
    },
  };
}
