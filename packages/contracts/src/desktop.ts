import { z } from "zod";
import { AuthenticatedSessionDataSchema } from "./auth.js";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";

/**
 * Frozen IPC channel allowlist for the Electron main <-> renderer bridge.
 */
export const DESKTOP_IPC_CHANNELS = Object.freeze([
  "app:getInfo",
  "library:listBooks",
  "library:importBook",
  "library:readBook",
  "library:deleteBook",
  "auth:getStorageStatus",
  "auth:startOAuth",
  "auth:getSessionStatus",
  "auth:signOut",
  "library:getInfo",
  "library:openFolder",
  "library:importBytes",
  "window:minimize",
  "window:maximize",
  "window:close",
  "window:reload",
  "window:isMaximized",
] as const);

export type DesktopIpcChannel = (typeof DESKTOP_IPC_CHANNELS)[number];

/**
 * Frozen IPC event allowlist pushed from Electron main -> renderer.
 */
export const DESKTOP_IPC_EVENTS = Object.freeze([
  "window:maximizedChanged",
  "auth:sessionChanged",
] as const);

export type DesktopIpcEvent = (typeof DESKTOP_IPC_EVENTS)[number];

const DesktopSha256Schema = z.string().regex(/^[a-fA-F0-9]{64}$/, {
  message: "sha256 must be a 64-character hex digest",
});

const DesktopSafeFilenameSchema = z
  .string()
  .min(1)
  .max(255)
  .refine((value) => !value.includes("\0"), {
    message: "originalFilename must not contain null bytes",
  })
  .refine((value) => !value.includes("/") && !value.includes("\\"), {
    message: "originalFilename must not contain path separators",
  })
  .refine((value) => value !== "." && value !== "..", {
    message: "originalFilename must not be a relative directory segment",
  });

function isStrictLoopbackRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== "http:") {
    return false;
  }

  if (url.hostname !== "127.0.0.1" && url.hostname !== "[::1]") {
    return false;
  }

  if (!url.port) {
    return false;
  }

  const portNum = Number(url.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return false;
  }

  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return false;
  }

  return true;
}

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

function isLoopbackOriginHostname(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "localhost";
}

function isStrictRuntimeOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && isLoopbackOriginHostname(url.hostname))
  ) {
    return false;
  }

  if (
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return false;
  }

  return value === url.origin;
}

export const DesktopSigningStatusSchema = z.enum(["unsigned", "self_signed", "signed"]);

export type DesktopSigningStatus = z.infer<typeof DesktopSigningStatusSchema>;

export const DesktopAppInfoSchema = z
  .object({
    appName: z.string().min(1).max(128),
    version: z.string().min(1).max(64),
    platform: z.enum(["linux", "darwin", "win32"]),
    arch: z.enum(["x64", "arm64", "ia32"]),
    electronVersion: z.string().min(1).max(64),
    isPackaged: z.boolean(),
    signingStatus: DesktopSigningStatusSchema,
  })
  .strict();

export type DesktopAppInfo = z.infer<typeof DesktopAppInfoSchema>;

export const DesktopBookFormatSchema = z.enum(["txt", "epub", "pdf", "html"]);

export type DesktopBookFormat = z.infer<typeof DesktopBookFormatSchema>;

export const DesktopLibraryBookSchema = z
  .object({
    bookId: PublicIdSchema,
    originalFilename: DesktopSafeFilenameSchema,
    format: DesktopBookFormatSchema,
    sizeBytes: z.number().int().min(0),
    sha256: DesktopSha256Schema,
    importedAt: z.string().datetime(),
    title: z.string().min(1).max(512).optional(),
    author: z.string().min(1).max(512).optional(),
  })
  .strict();

export type DesktopLibraryBook = z.infer<typeof DesktopLibraryBookSchema>;

export const DesktopImportBookRequestSchema = z
  .object({
    sourcePath: z
      .string()
      .min(1)
      .max(4096)
      .refine((value) => !value.includes("\0"), {
        message: "sourcePath must not contain null bytes",
      })
      .optional(),
  })
  .strict();

export type DesktopImportBookRequest = z.infer<typeof DesktopImportBookRequestSchema>;

export const DesktopReadBookRequestSchema = z
  .object({
    bookId: PublicIdSchema,
  })
  .strict();

export type DesktopReadBookRequest = z.infer<typeof DesktopReadBookRequestSchema>;

export const DesktopDeleteBookRequestSchema = z
  .object({
    bookId: PublicIdSchema,
  })
  .strict();

export type DesktopDeleteBookRequest = z.infer<typeof DesktopDeleteBookRequestSchema>;

const DesktopFormatStorageBucketSchema = z
  .object({
    count: z.number().int().min(0),
    bytes: z.number().int().min(0),
  })
  .strict();

const DesktopSafePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !value.includes("\0"), {
    message: "path must not contain null bytes",
  });

export const DesktopLibraryInfoSchema = z
  .object({
    libraryDir: DesktopSafePathSchema,
    userDataDir: DesktopSafePathSchema,
    bookCount: z.number().int().min(0),
    totalBytes: z.number().int().min(0),
    userDataBytes: z.number().int().min(0),
    byFormat: z
      .object({
        txt: DesktopFormatStorageBucketSchema,
        epub: DesktopFormatStorageBucketSchema,
        pdf: DesktopFormatStorageBucketSchema,
        html: DesktopFormatStorageBucketSchema,
      })
      .strict(),
  })
  .strict();

export type DesktopLibraryInfo = z.infer<typeof DesktopLibraryInfoSchema>;

export const DesktopOpenFolderRequestSchema = z
  .object({
    target: z.enum(["library", "userData"]).default("library"),
  })
  .strict();

export type DesktopOpenFolderRequest = z.infer<typeof DesktopOpenFolderRequestSchema>;

const BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export const DesktopImportBookBytesRequestSchema = z
  .object({
    bookId: PublicIdSchema.optional(),
    originalFilename: DesktopSafeFilenameSchema,
    contentBase64: z.string().min(1).max(100_000_000).regex(BASE64_REGEX, {
      message: "contentBase64 must be valid base64",
    }),
    title: z.string().min(1).max(512).optional(),
    author: z.string().min(1).max(512).optional(),
  })
  .strict();

export type DesktopImportBookBytesRequest = z.infer<typeof DesktopImportBookBytesRequestSchema>;

export const DesktopBookContentSchema = z
  .object({
    bookId: PublicIdSchema,
    originalFilename: DesktopSafeFilenameSchema,
    format: DesktopBookFormatSchema,
    content: z.string(),
    encoding: z.enum(["utf8", "base64"]).optional(),
    contentBase64: z.string().optional(),
  })
  .strict();

export type DesktopBookContent = z.infer<typeof DesktopBookContentSchema>;

export const DesktopWindowStateSchema = z
  .object({
    isMaximized: z.boolean(),
  })
  .strict();

export type DesktopWindowState = z.infer<typeof DesktopWindowStateSchema>;

export const DesktopCredentialStorageModeSchema = z.enum(["os_encrypted", "session_only"]);

export type DesktopCredentialStorageMode = z.infer<typeof DesktopCredentialStorageModeSchema>;

export const DesktopAuthStorageStatusSchema = z
  .object({
    mode: DesktopCredentialStorageModeSchema,
    backend: z.string().min(1).max(128).optional(),
    persistentAllowed: z.boolean(),
    warning: z.string().min(1).max(512).optional(),
  })
  .strict();

export type DesktopAuthStorageStatus = z.infer<typeof DesktopAuthStorageStatusSchema>;

export const DesktopOAuthStartResultSchema = z
  .object({
    status: z.enum(["completed", "cancelled", "failed", "unconfigured"]),
    errorCode: z.string().min(1).max(64).optional(),
  })
  .strict();

export type DesktopOAuthStartResult = z.infer<typeof DesktopOAuthStartResultSchema>;

export const DesktopGoogleExchangeRequestSchema = z
  .object({
    code: z.string().min(1).max(2048),
    codeVerifier: z.string().min(43).max(128),
    redirectUri: z.string().min(1).max(2048).refine(isStrictLoopbackRedirectUri, {
      message:
        "redirectUri must be an http://127.0.0.1:<port>/... or http://[::1]:<port>/... loopback URI",
    }),
    state: z.string().min(1).max(512),
    deviceName: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type DesktopGoogleExchangeRequest = z.infer<typeof DesktopGoogleExchangeRequestSchema>;

const DesktopLoopbackRedirectUriSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(isStrictLoopbackRedirectUri, {
    message:
      "redirectUri must be an http://127.0.0.1:<port>/... or http://[::1]:<port>/... loopback URI",
  });

const DesktopRuntimeOriginSchema = z.string().min(1).max(2048).refine(isStrictRuntimeOrigin, {
  message: "origin must be an https:// origin or loopback http:// origin with no path/query/hash",
});

export const DesktopHandoffCodeSchema = z.string().min(16).max(256).regex(BASE64URL_REGEX, {
  message: "handoff code must contain only base64url-safe characters",
});

export type DesktopHandoffCode = z.infer<typeof DesktopHandoffCodeSchema>;

export const DesktopHandoffRequestSchema = z
  .object({
    redirectUri: DesktopLoopbackRedirectUriSchema,
    state: z.string().min(16).max(512),
    codeChallenge: z.string().min(43).max(128).regex(BASE64URL_REGEX, {
      message: "codeChallenge must be a base64url-encoded SHA-256 digest",
    }),
    codeChallengeMethod: z.literal("S256"),
    deviceName: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type DesktopHandoffRequest = z.infer<typeof DesktopHandoffRequestSchema>;

export const DesktopHandoffResponseDataSchema = z
  .object({
    code: DesktopHandoffCodeSchema,
    expiresAt: z.string().datetime(),
    redirectUrl: DesktopLoopbackRedirectUriSchema,
  })
  .strict();

export type DesktopHandoffResponseData = z.infer<typeof DesktopHandoffResponseDataSchema>;

export const DesktopHandoffEnvelopeSchema = createDataEnvelopeSchema(
  DesktopHandoffResponseDataSchema,
);

export type DesktopHandoffEnvelope = z.infer<typeof DesktopHandoffEnvelopeSchema>;

export const DesktopHandoffExchangeRequestSchema = z
  .object({
    code: DesktopHandoffCodeSchema,
    codeVerifier: z.string().min(43).max(128),
    redirectUri: DesktopLoopbackRedirectUriSchema,
    state: z.string().min(16).max(512),
    deviceName: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type DesktopHandoffExchangeRequest = z.infer<typeof DesktopHandoffExchangeRequestSchema>;

export const DesktopHandoffExchangeDataSchema = AuthenticatedSessionDataSchema.extend({
  sessionToken: z.string().min(1).max(2048).optional(),
}).strict();

export type DesktopHandoffExchangeData = z.infer<typeof DesktopHandoffExchangeDataSchema>;

export const DesktopHandoffExchangeEnvelopeSchema = createDataEnvelopeSchema(
  DesktopHandoffExchangeDataSchema,
);

export type DesktopHandoffExchangeEnvelope = z.infer<typeof DesktopHandoffExchangeEnvelopeSchema>;

export const DesktopRuntimeConfigSchema = z
  .object({
    webOrigin: DesktopRuntimeOriginSchema.optional(),
    apiOrigin: DesktopRuntimeOriginSchema.optional(),
  })
  .strict();

export type DesktopRuntimeConfig = z.infer<typeof DesktopRuntimeConfigSchema>;

export const DesktopIpcErrorSchema = z
  .object({
    code: z.string().min(1).max(64),
    message: z.string().min(1).max(512),
  })
  .strict();

export type DesktopIpcError = z.infer<typeof DesktopIpcErrorSchema>;

export function createDesktopIpcResultSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.discriminatedUnion("ok", [
    z
      .object({
        ok: z.literal(true),
        data: dataSchema,
      })
      .strict(),
    z
      .object({
        ok: z.literal(false),
        error: DesktopIpcErrorSchema,
      })
      .strict(),
  ]);
}

export const DesktopIpcResultSchema = createDesktopIpcResultSchema;
