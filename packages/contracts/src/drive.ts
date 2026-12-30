import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";
import { BookFormatSchema, BookRecordSchema } from "./library.js";

export const DRIVE_PROVIDER = "google_drive" as const;
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file" as const;
export const DRIVE_MAX_BINARY_BYTES = 50 * 1024 * 1024;
export const DRIVE_CONNECTION_STATUSES = [
  "connected",
  "revocation_pending",
  "disconnected",
  "error",
] as const;

export const DriveConnectionStatusSchema = z.enum(DRIVE_CONNECTION_STATUSES);
export type DriveConnectionStatus = z.infer<typeof DriveConnectionStatusSchema>;

const DRIVE_SUPPORTED_MIME_TYPES = new Set([
  "application/epub+zip",
  "application/pdf",
  "text/plain",
  "text/html",
  "application/xhtml+xml",
]);

const DRIVE_SUPPORTED_EXTENSIONS = [".epub", ".pdf", ".txt", ".html", ".htm"] as const;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasSupportedMimeOrExtension(mimeType?: string, fileName?: string): boolean {
  if (typeof mimeType === "string") {
    const baseMime = (mimeType.split(";")[0] ?? "").trim().toLowerCase();
    if (DRIVE_SUPPORTED_MIME_TYPES.has(baseMime)) return true;
  }
  if (typeof fileName === "string") {
    const lower = fileName.trim().toLowerCase();
    if (DRIVE_SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) return true;
  }
  return false;
}

export const SafeRelativeReturnPathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.includes("://") &&
      !value.includes("\\") &&
      !hasControlChars(value),
    {
      message: "returnPath must be a safe relative path starting with a single '/'",
    },
  );

/**
 * Public Drive connection status DTO.
 * Never includes refresh tokens, access tokens, or encryption envelope fields.
 */
export const DriveStatusDataSchema = z
  .object({
    status: DriveConnectionStatusSchema,
    provider: z.literal(DRIVE_PROVIDER),
    scopes: z.array(z.string().min(1).max(256)).max(20),
    hasRequiredScope: z.boolean(),
    folderId: z.string().min(1).max(256).optional(),
    booksFolderId: z.string().min(1).max(256).optional(),
    connectedAt: z.string().datetime().optional(),
    lastUsedAt: z.string().datetime().optional(),
    revocationPending: z.boolean(),
    revocationAttempts: z.number().int().nonnegative(),
    lastErrorCode: z.string().min(1).max(128).optional(),
  })
  .strict();

export type DriveStatusData = z.infer<typeof DriveStatusDataSchema>;

export const DriveStatusEnvelopeSchema = createDataEnvelopeSchema(DriveStatusDataSchema);
export type DriveStatusEnvelope = z.infer<typeof DriveStatusEnvelopeSchema>;

export const DriveConnectBeginRequestSchema = z
  .object({
    mode: z.literal("begin"),
    returnPath: SafeRelativeReturnPathSchema.optional(),
  })
  .strict();

export type DriveConnectBeginRequest = z.infer<typeof DriveConnectBeginRequestSchema>;

export const DriveConnectCompleteRequestSchema = z
  .object({
    mode: z.literal("complete"),
    code: z.string().min(1).max(2048),
    state: z.string().min(1).max(2048),
    redirectUri: z
      .string()
      .url()
      .max(2048)
      .refine((url) => url.startsWith("https://") || url.startsWith("http://localhost"), {
        message: "redirectUri must use https:// (or http://localhost for local dev)",
      })
      .optional(),
  })
  .strict();

export type DriveConnectCompleteRequest = z.infer<typeof DriveConnectCompleteRequestSchema>;

export const DriveConnectRequestSchema = z.discriminatedUnion("mode", [
  DriveConnectBeginRequestSchema,
  DriveConnectCompleteRequestSchema,
]);

export type DriveConnectRequest = z.infer<typeof DriveConnectRequestSchema>;

export const DriveConnectBeginResponseDataSchema = z
  .object({
    mode: z.literal("begin"),
    authorizationUrl: z
      .string()
      .url()
      .max(4096)
      .refine((url) => url.startsWith("https://"), {
        message: "authorizationUrl must use https://",
      }),
    state: z.string().min(1).max(2048),
    scopes: z.array(z.string().min(1).max(256)).min(1).max(20),
  })
  .strict();

export type DriveConnectBeginResponseData = z.infer<typeof DriveConnectBeginResponseDataSchema>;

export const DriveConnectCompleteResponseDataSchema = z
  .object({
    mode: z.literal("complete"),
    connection: DriveStatusDataSchema,
  })
  .strict();

export type DriveConnectCompleteResponseData = z.infer<
  typeof DriveConnectCompleteResponseDataSchema
>;

export const DriveConnectResponseDataSchema = z.discriminatedUnion("mode", [
  DriveConnectBeginResponseDataSchema,
  DriveConnectCompleteResponseDataSchema,
]);

export type DriveConnectResponseData = z.infer<typeof DriveConnectResponseDataSchema>;

export const DriveConnectResponseEnvelopeSchema = createDataEnvelopeSchema(
  DriveConnectResponseDataSchema,
);
export type DriveConnectResponseEnvelope = z.infer<typeof DriveConnectResponseEnvelopeSchema>;

export const DriveFolderEnsureDataSchema = z
  .object({
    rootFolderId: z.string().min(1).max(256),
    booksFolderId: z.string().min(1).max(256),
    created: z.boolean(),
  })
  .strict();

export type DriveFolderEnsureData = z.infer<typeof DriveFolderEnsureDataSchema>;

export const DriveFolderEnsureEnvelopeSchema = createDataEnvelopeSchema(
  DriveFolderEnsureDataSchema,
);
export type DriveFolderEnsureEnvelope = z.infer<typeof DriveFolderEnsureEnvelopeSchema>;

/**
 * Registers an explicitly Picker-selected Drive file.
 * Accepts supported formats (`epub|pdf|txt|html`) only and enforces the 50 MiB cap.
 */
export const DriveImportRequestSchema = z
  .object({
    driveFileId: z.string().min(1).max(256),
    driveRevisionId: z.string().min(1).max(256).optional(),
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.string().trim().min(1).max(256).optional(),
    format: BookFormatSchema.optional(),
    sizeBytes: z.number().int().nonnegative().max(DRIVE_MAX_BINARY_BYTES).optional(),
    title: z.string().trim().min(1).max(500).optional(),
    authors: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
    publicId: PublicIdSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.format === undefined && !hasSupportedMimeOrExtension(data.mimeType, data.fileName)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fileName"],
        message: "Supported ebook formats for Drive import are epub, pdf, txt, and html.",
      });
    }
  });

export type DriveImportRequest = z.infer<typeof DriveImportRequestSchema>;

/**
 * Short-lived backend-proxied download ticket response.
 * Never includes Google access or refresh tokens.
 */
export const DriveDownloadTicketResponseDataSchema = z
  .object({
    ticket: z.string().min(1).max(2048),
    downloadPath: z
      .string()
      .min(1)
      .max(2048)
      .refine((p) => p.startsWith("/api/v1/integrations/google-drive/downloads/"), {
        message: "downloadPath must be a backend Drive download route",
      }),
    expiresAt: z.string().datetime(),
    bookId: PublicIdSchema,
    driveFileId: z.string().min(1).max(256),
    expectedSizeBytes: z.number().int().nonnegative().max(DRIVE_MAX_BINARY_BYTES).optional(),
    contentType: z.string().min(1).max(256).optional(),
  })
  .strict();

export type DriveDownloadTicketResponseData = z.infer<typeof DriveDownloadTicketResponseDataSchema>;

export const DriveDownloadTicketEnvelopeSchema = createDataEnvelopeSchema(
  DriveDownloadTicketResponseDataSchema,
);
export type DriveDownloadTicketEnvelope = z.infer<typeof DriveDownloadTicketEnvelopeSchema>;

export const DriveUploadResponseDataSchema = z
  .object({
    book: BookRecordSchema,
    driveFileId: z.string().min(1).max(256),
    driveRevisionId: z.string().min(1).max(256).optional(),
    isLectorManaged: z.literal(true),
    folderId: z.string().min(1).max(256),
  })
  .strict();

export type DriveUploadResponseData = z.infer<typeof DriveUploadResponseDataSchema>;

export const DriveUploadEnvelopeSchema = createDataEnvelopeSchema(DriveUploadResponseDataSchema);
export type DriveUploadEnvelope = z.infer<typeof DriveUploadEnvelopeSchema>;

export const DriveDisconnectResponseDataSchema = z
  .object({
    status: z.enum(["disconnected", "revocation_pending"]),
    remoteRevoked: z.boolean(),
    credentialsDeleted: z.boolean(),
    revocationPending: z.boolean(),
  })
  .strict();

export type DriveDisconnectResponseData = z.infer<typeof DriveDisconnectResponseDataSchema>;

export const DriveDisconnectEnvelopeSchema = createDataEnvelopeSchema(
  DriveDisconnectResponseDataSchema,
);
export type DriveDisconnectEnvelope = z.infer<typeof DriveDisconnectEnvelopeSchema>;

export const DriveDeleteFileRequestSchema = z
  .object({
    confirmed: z.literal(true),
  })
  .strict();

export type DriveDeleteFileRequest = z.infer<typeof DriveDeleteFileRequestSchema>;

export const DriveDeleteFileResponseDataSchema = z
  .object({
    driveFileId: z.string().min(1).max(256),
    deleted: z.literal(true),
    isLectorManaged: z.literal(true),
  })
  .strict();

export type DriveDeleteFileResponseData = z.infer<typeof DriveDeleteFileResponseDataSchema>;

export const DriveDeleteFileEnvelopeSchema = createDataEnvelopeSchema(
  DriveDeleteFileResponseDataSchema,
);
export type DriveDeleteFileEnvelope = z.infer<typeof DriveDeleteFileEnvelopeSchema>;
