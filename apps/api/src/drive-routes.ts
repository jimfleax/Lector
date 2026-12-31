import { type OpenAPIHono, createRoute } from "@hono/zod-openapi";
import {
  beginDriveConnect,
  completeDriveConnect,
  createDriveDownloadTicket,
  deleteManagedDriveFile,
  disconnectDrive,
  ensureDriveFolder,
  getDriveStatus,
  importDriveFile,
  streamDriveDownload,
  uploadBookToDrive,
} from "@lector/application";
import {
  BookEnvelopeSchema,
  DRIVE_MAX_BINARY_BYTES,
  DriveConnectRequestSchema,
  DriveConnectResponseEnvelopeSchema,
  DriveDeleteFileEnvelopeSchema,
  DriveDeleteFileRequestSchema,
  DriveDisconnectEnvelopeSchema,
  DriveDownloadTicketEnvelopeSchema,
  DriveFolderEnsureEnvelopeSchema,
  DriveImportRequestSchema,
  DriveStatusEnvelopeSchema,
  DriveUploadEnvelopeSchema,
  ErrorEnvelopeSchema,
  PublicIdSchema,
} from "@lector/contracts";
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  toDriveConnectBeginDto,
  toDriveConnectCompleteDto,
  toDriveDeleteFileDto,
  toDriveDisconnectDto,
  toDriveDownloadTicketDto,
  toDriveFolderEnsureDto,
  toDriveStatusDto,
  toDriveUploadDto,
} from "./drive-mappers.js";
import type { LibraryRouteHelpers, SessionCheckSuccess } from "./library-routes.js";
import { toBookDto } from "./mappers.js";
import type { ResolvedDriveDeps } from "./runtime.js";
import { PRIVATE_NO_STORE, setNoStoreHeaders } from "./security/cache-headers.js";

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DRIVE_CALLBACK_PATH = "/api/v1/integrations/google-drive/callback";
const MAX_OAUTH_PARAM_LENGTH = 4096;
const MULTIPART_OVERHEAD_BYTES = 1024 * 1024; // 1 MiB allowance for multipart boundaries/headers
const verifiedSessionByContext = new WeakMap<AppContext, SessionCheckSuccess>();

const errorContent = {
  "application/json": {
    schema: ErrorEnvelopeSchema,
  },
};

const BookIdParamSchema = z
  .object({
    bookId: PublicIdSchema,
  })
  .strict();

const TicketParamSchema = z
  .object({
    ticket: z.string().min(1).max(2048),
  })
  .strict();

const DriveFileIdParamSchema = z
  .object({
    fileId: z.string().min(1).max(256),
  })
  .strict();

const connectDriveRoute = createRoute({
  method: "post",
  path: "/api/v1/integrations/google-drive/connect",
  tags: ["Google Drive"],
  summary: "Begin or complete Google Drive OAuth connection (drive.file scope only)",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: DriveConnectRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "OAuth authorization URL or completed connection status",
      content: { "application/json": { schema: DriveConnectResponseEnvelopeSchema } },
    },
    400: { description: "Validation error or invalid state", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or disallowed scope", content: errorContent },
    502: { description: "Upstream Google Drive error", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const getDriveStatusRoute = createRoute({
  method: "get",
  path: "/api/v1/integrations/google-drive/status",
  tags: ["Google Drive"],
  summary: "Get non-secret Google Drive connection status",
  responses: {
    200: {
      description: "Current Drive connection status",
      content: { "application/json": { schema: DriveStatusEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const ensureDriveFolderRoute = createRoute({
  method: "post",
  path: "/api/v1/integrations/google-drive/folder/ensure",
  tags: ["Google Drive"],
  summary: "Ensure Lector and Lector/Books folders exist in Google Drive",
  responses: {
    200: {
      description: "Ensured Drive folder identifiers",
      content: { "application/json": { schema: DriveFolderEnsureEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or Drive not connected", content: errorContent },
    502: { description: "Upstream Google Drive error", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const importDriveFileRoute = createRoute({
  method: "post",
  path: "/api/v1/integrations/google-drive/imports",
  tags: ["Google Drive"],
  summary: "Register an explicitly Picker-selected Google Drive file as a book",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: DriveImportRequestSchema } },
    },
  },
  responses: {
    201: {
      description: "Book record created from Drive file",
      content: { "application/json": { schema: BookEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or Drive not connected", content: errorContent },
    404: { description: "Drive file not found", content: errorContent },
    413: { description: "File exceeds 50 MiB limit", content: errorContent },
    502: { description: "Upstream Google Drive error", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const createDownloadTicketRoute = createRoute({
  method: "post",
  path: "/api/v1/integrations/google-drive/books/{bookId}/download-ticket",
  tags: ["Google Drive"],
  summary: "Issue a short-lived signed backend download ticket for a Drive-backed book",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Signed download ticket and backend download path (zero Google tokens)",
      content: { "application/json": { schema: DriveDownloadTicketEnvelopeSchema } },
    },
    400: { description: "Validation error or book not linked to Drive", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or Drive not connected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const streamDownloadRoute = createRoute({
  method: "get",
  path: "/api/v1/integrations/google-drive/downloads/{ticket}",
  tags: ["Google Drive"],
  summary: "Stream a Drive-backed book binary using a signed ticket (max 50 MiB)",
  request: {
    params: TicketParamSchema,
  },
  responses: {
    200: {
      description: "Proxied binary stream with no-store and nosniff headers",
      content: {
        "application/octet-stream": {
          schema: z.string().openapi({ format: "binary" }),
        },
      },
    },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "Invalid, expired, or mismatched download ticket", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    413: { description: "File exceeds 50 MiB limit", content: errorContent },
    502: { description: "Upstream Google Drive error", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const uploadBookRoute = createRoute({
  method: "post",
  path: "/api/v1/integrations/google-drive/books/{bookId}/upload",
  tags: ["Google Drive"],
  summary: "Upload a book binary into Lector/Books on Google Drive (marks isLectorManaged: true)",
  request: {
    params: BookIdParamSchema,
  },
  responses: {
    200: {
      description: "Updated book with Lector-managed Drive source",
      content: { "application/json": { schema: DriveUploadEnvelopeSchema } },
    },
    400: { description: "Validation error", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected or Drive not connected", content: errorContent },
    404: { description: "Book not found", content: errorContent },
    413: { description: "Upload exceeds 50 MiB limit", content: errorContent },
    502: { description: "Upstream Google Drive error", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const disconnectDriveRoute = createRoute({
  method: "delete",
  path: "/api/v1/integrations/google-drive/connection",
  tags: ["Google Drive"],
  summary: "Disconnect Google Drive and revoke refresh token remotely",
  responses: {
    200: {
      description: "Disconnection status (disconnected or revocation_pending)",
      content: { "application/json": { schema: DriveDisconnectEnvelopeSchema } },
    },
    401: { description: "Authentication required", content: errorContent },
    403: { description: "CSRF rejected", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

const deleteManagedFileRoute = createRoute({
  method: "delete",
  path: "/api/v1/integrations/google-drive/files/{fileId}",
  tags: ["Google Drive"],
  summary: "Delete a Lector-managed Google Drive file (requires confirmed: true)",
  request: {
    params: DriveFileIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: DriveDeleteFileRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "Managed Drive file deleted",
      content: { "application/json": { schema: DriveDeleteFileEnvelopeSchema } },
    },
    400: { description: "Validation error or missing confirmation", content: errorContent },
    401: { description: "Authentication required", content: errorContent },
    403: {
      description: "CSRF rejected or file is not Lector-managed",
      content: errorContent,
    },
    502: { description: "Upstream Google Drive error", content: errorContent },
    503: { description: "Google Drive integration not configured", content: errorContent },
  },
});

function unauthResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    { error: { code: "UNAUTHENTICATED" as const, message: "Please sign in to continue.", requestId } },
    401,
  );
}

function unconfiguredResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code: "CONFIG_UNAVAILABLE" as const,
        message: "Google Drive isn't available right now. Please try again later.",
        requestId,
      },
    },
    503,
  );
}

function payloadTooLargeResponse(c: AppContext, resolveRequestId: (c: AppContext) => string) {
  const requestId = resolveRequestId(c);
  return c.json(
    {
      error: {
        code: "PAYLOAD_TOO_LARGE" as const,
        message: "This file is too large for Google Drive (maximum 50 MB).",
        requestId,
      },
    },
    413,
  );
}

function validationErrorResponse(
  c: AppContext,
  resolveRequestId: (c: AppContext) => string,
  message: string,
) {
  const requestId = resolveRequestId(c);
  return c.json({ error: { code: "VALIDATION_ERROR" as const, message, requestId } }, 400);
}

async function requireDriveContext(
  c: AppContext,
  helpers: LibraryRouteHelpers,
): Promise<
  | {
      readonly ok: true;
      readonly session: SessionCheckSuccess;
      readonly deps: ResolvedDriveDeps;
    }
  | { readonly ok: false; readonly status: 401 | 503 }
> {
  const sessionCheck = verifiedSessionByContext.get(c);
  if (sessionCheck === undefined) {
    return { ok: false, status: 401 };
  }

  const deps = await helpers.runtime.resolveDriveDeps();
  if (deps === null) {
    return { ok: false, status: 503 };
  }

  return { ok: true, session: sessionCheck, deps };
}

function asyncIterableToReadableStream(
  iterable: AsyncIterable<Uint8Array>,
): ReadableStream<Uint8Array> {
  const iterator = iterable[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await iterator.next();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      if (typeof iterator.return === "function") {
        await iterator.return();
      }
    },
  });
}

function sanitizeContentType(raw: string | undefined): string {
  if (!raw) return "application/octet-stream";
  const base = (raw.split(";")[0] ?? "").trim().toLowerCase();
  if (
    base === "application/epub+zip" ||
    base === "application/pdf" ||
    base === "text/plain" ||
    base === "text/html" ||
    base === "application/xhtml+xml" ||
    base === "application/octet-stream"
  ) {
    return base;
  }
  return "application/octet-stream";
}

function inferExtensionFromMime(mimeType: string): string {
  switch (mimeType) {
    case "application/epub+zip":
      return ".epub";
    case "application/pdf":
      return ".pdf";
    case "text/plain":
      return ".txt";
    case "text/html":
    case "application/xhtml+xml":
      return ".html";
    default:
      return ".bin";
  }
}

async function parseUploadBody(
  c: AppContext,
  bookId: string,
): Promise<
  | {
      readonly ok: true;
      readonly fileName: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
    }
  | { readonly ok: false; readonly status: 400 | 413; readonly message: string }
> {
  const contentTypeHeader = c.req.header("content-type") ?? "";
  const lowerCt = contentTypeHeader.toLowerCase();

  if (lowerCt.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return { ok: false, status: 400, message: "We couldn't read that uploaded file. Please try again." };
    }
    const fileField = formData.get("file");
    if (!(fileField instanceof File)) {
      return { ok: false, status: 400, message: "Please choose a file to upload." };
    }
    if (fileField.size === 0) {
      return { ok: false, status: 400, message: "That file appears to be empty." };
    }
    if (fileField.size > DRIVE_MAX_BINARY_BYTES) {
      return { ok: false, status: 413, message: "This file is too large for Google Drive (maximum 50 MB)." };
    }
    const rawName = formData.get("fileName");
    const fileName =
      typeof rawName === "string" && rawName.trim().length > 0
        ? rawName.trim()
        : fileField.name.trim() || `${bookId}${inferExtensionFromMime(fileField.type)}`;
    const mimeType =
      (fileField.type.split(";")[0] ?? "").trim().toLowerCase() || "application/octet-stream";
    const buffer = new Uint8Array(await fileField.arrayBuffer());
    return { ok: true, fileName, mimeType, bytes: buffer };
  }

  const rawBytes = new Uint8Array(await c.req.arrayBuffer());
  if (rawBytes.byteLength === 0) {
    return { ok: false, status: 400, message: "That file appears to be empty." };
  }
  if (rawBytes.byteLength > DRIVE_MAX_BINARY_BYTES) {
    return { ok: false, status: 413, message: "This file is too large for Google Drive (maximum 50 MB)." };
  }
  const mimeType =
    (contentTypeHeader.split(";")[0] ?? "").trim().toLowerCase() || "application/octet-stream";
  const headerName = c.req.header("x-file-name")?.trim();
  const fileName =
    headerName && headerName.length > 0
      ? headerName
      : `${bookId}${inferExtensionFromMime(mimeType)}`;

  return { ok: true, fileName, mimeType, bytes: rawBytes };
}

/**
 * Registers all 9 Google Drive integration routes under `/api/v1/integrations/google-drive/*`.
 */
export function registerDriveRoutes(
  instance: OpenAPIHono<{ Variables: AppVariables }>,
  helpers: LibraryRouteHelpers,
): void {
  const { resolveRequestId } = helpers;

  const driveGuard = async (c: AppContext, next: Next): Promise<Response | undefined> => {
    if (c.req.method === "GET" && c.req.path === DRIVE_CALLBACK_PATH) {
      await next();
      return;
    }
    const sessionCheck = await helpers.requireActiveSession(c);
    if (!sessionCheck.ok) {
      return sessionCheck.response;
    }
    if (MUTATING_METHODS.has(c.req.method)) {
      const csrfResult = helpers.checkDoubleSubmitCsrf(
        c,
        sessionCheck.config.webOrigin,
        sessionCheck.isSecure,
        sessionCheck.cookies,
      );
      if (!csrfResult.ok) {
        return helpers.csrfRejectedResponse(c);
      }
    }
    verifiedSessionByContext.set(c, sessionCheck);
    await next();
  };

  instance.use("/api/v1/integrations/google-drive/*", driveGuard);

  instance.get(DRIVE_CALLBACK_PATH, (c) => {
    setNoStoreHeaders(c);
    const webOrigin = helpers.runtime.getConfig().webOrigin;
    const target = new URL("/drive", webOrigin);

    const rawError = c.req.query("error");
    if (rawError !== undefined && rawError.length > 0) {
      const safeError = rawError === "access_denied" ? "access_denied" : "oauth_failed";
      target.searchParams.set("drive_error", safeError);
      return c.redirect(target.toString(), 302);
    }

    const code = c.req.query("code")?.trim();
    const state = c.req.query("state")?.trim();
    if (
      !code ||
      !state ||
      code.length > MAX_OAUTH_PARAM_LENGTH ||
      state.length > MAX_OAUTH_PARAM_LENGTH
    ) {
      target.searchParams.set("drive_error", "missing_code");
      return c.redirect(target.toString(), 302);
    }

    target.searchParams.set("drive_code", code);
    target.searchParams.set("drive_state", state);
    return c.redirect(target.toString(), 302);
  });

  instance.use(
    "/api/v1/integrations/google-drive/books/:bookId/upload",
    bodyLimit({
      maxSize: DRIVE_MAX_BINARY_BYTES + MULTIPART_OVERHEAD_BYTES,
      onError: (c) => payloadTooLargeResponse(c as AppContext, resolveRequestId),
    }),
  );

  instance.openapi(connectDriveRoute, async (c) => {
    setNoStoreHeaders(c);
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const requestId = resolveRequestId(c);

    if (body.mode === "begin") {
      const result = await beginDriveConnect(ctx.deps, ctx.session.active.actor, {
        returnPath: body.returnPath,
      });
      return c.json(
        {
          data: toDriveConnectBeginDto(result),
          meta: { requestId },
        },
        200,
      );
    }

    const status = await completeDriveConnect(ctx.deps, ctx.session.active.actor, {
      code: body.code,
      state: body.state,
      redirectUri: body.redirectUri,
    });
    return c.json(
      {
        data: toDriveConnectCompleteDto(status),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(getDriveStatusRoute, async (c) => {
    setNoStoreHeaders(c);
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const status = await getDriveStatus(ctx.deps, ctx.session.active.actor);
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toDriveStatusDto(status),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(ensureDriveFolderRoute, async (c) => {
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const folder = await ensureDriveFolder(ctx.deps, ctx.session.active.actor);
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toDriveFolderEnsureDto(folder),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(importDriveFileRoute, async (c) => {
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const body = c.req.valid("json");
    const book = await importDriveFile(ctx.deps, ctx.session.active.actor, {
      driveFileId: body.driveFileId,
      driveRevisionId: body.driveRevisionId,
      fileName: body.fileName,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      title: body.title,
      authors: body.authors,
      publicId: body.publicId,
    });
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toBookDto(book),
        meta: { requestId },
      },
      201,
    );
  });

  instance.openapi(createDownloadTicketRoute, async (c) => {
    setNoStoreHeaders(c);
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const ticket = await createDriveDownloadTicket(ctx.deps, ctx.session.active.actor, bookId);
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toDriveDownloadTicketDto(ticket),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(streamDownloadRoute, async (c) => {
    setNoStoreHeaders(c);
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { ticket } = c.req.valid("param");
    const download = await streamDriveDownload(ctx.deps, ctx.session.active.actor, ticket);
    const requestId = resolveRequestId(c);

    const headers = new Headers();
    headers.set("Content-Type", sanitizeContentType(download.contentType));
    headers.set("Cache-Control", PRIVATE_NO_STORE);
    headers.set("Pragma", "no-cache");
    headers.set("Vary", "Cookie");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Request-Id", requestId);
    if (download.contentLength !== undefined) {
      headers.set("Content-Length", String(download.contentLength));
    }

    return new Response(asyncIterableToReadableStream(download.stream), {
      status: 200,
      headers,
    });
  });

  instance.openapi(uploadBookRoute, async (c) => {
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { bookId } = c.req.valid("param");
    const parsed = await parseUploadBody(c, bookId);
    if (!parsed.ok) {
      return parsed.status === 413
        ? payloadTooLargeResponse(c, resolveRequestId)
        : validationErrorResponse(c, resolveRequestId, parsed.message);
    }

    const result = await uploadBookToDrive(ctx.deps, ctx.session.active.actor, bookId, {
      fileName: parsed.fileName,
      mimeType: parsed.mimeType,
      bytes: parsed.bytes,
    });
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toDriveUploadDto(result),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(disconnectDriveRoute, async (c) => {
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const result = await disconnectDrive(ctx.deps, ctx.session.active.actor);
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toDriveDisconnectDto(result),
        meta: { requestId },
      },
      200,
    );
  });

  instance.openapi(deleteManagedFileRoute, async (c) => {
    const ctx = await requireDriveContext(c, helpers);
    if (!ctx.ok) {
      return ctx.status === 401
        ? unauthResponse(c, resolveRequestId)
        : unconfiguredResponse(c, resolveRequestId);
    }

    const { fileId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await deleteManagedDriveFile(
      ctx.deps,
      ctx.session.active.actor,
      fileId,
      body.confirmed,
    );
    const requestId = resolveRequestId(c);
    return c.json(
      {
        data: toDriveDeleteFileDto(result),
        meta: { requestId },
      },
      200,
    );
  });
}
