/**
 * Frozen IPC channel allowlist and strict payload validators mirroring
 * packages/contracts/src/desktop.ts (zero external runtime deps).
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
] as const);

export type DesktopIpcChannel = (typeof DESKTOP_IPC_CHANNELS)[number];

export interface DesktopIpcValidationError {
  code: string;
  message: string;
}

export type DesktopIpcValidationResult<T = unknown> =
  { ok: true; value: T } | { ok: false; error: DesktopIpcValidationError };

const ALLOWED_CHANNEL_SET = new Set<string>(DESKTOP_IPC_CHANNELS);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function fail(code: string, message: string): DesktopIpcValidationResult<never> {
  return { ok: false, error: { code, message } };
}

function validateEmptyPayload(payload: unknown): DesktopIpcValidationResult<undefined> {
  if (payload === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainObject(payload) || Object.keys(payload).length > 0) {
    return fail("INVALID_PAYLOAD", "Channel accepts no payload fields");
  }
  return { ok: true, value: undefined };
}

function validateBookIdPayload(payload: unknown): DesktopIpcValidationResult<{ bookId: string }> {
  if (!isPlainObject(payload)) {
    return fail("INVALID_PAYLOAD", "Payload must be an object");
  }
  const keys = Object.keys(payload);
  if (keys.length !== 1 || keys[0] !== "bookId") {
    return fail("INVALID_PAYLOAD", "Payload must contain only bookId");
  }
  const bookId = payload.bookId;
  if (typeof bookId !== "string" || !UUID_REGEX.test(bookId)) {
    return fail("INVALID_BOOK_ID", "bookId must be a valid UUID");
  }
  return { ok: true, value: { bookId } };
}

function validateImportBookPayload(
  payload: unknown,
): DesktopIpcValidationResult<{ sourcePath?: string }> {
  if (payload === undefined) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(payload)) {
    return fail("INVALID_PAYLOAD", "Payload must be an object");
  }
  const keys = Object.keys(payload);
  for (const key of keys) {
    if (key !== "sourcePath") {
      return fail("UNKNOWN_FIELD", `Unexpected payload field: ${key}`);
    }
  }
  if (!("sourcePath" in payload) || payload.sourcePath === undefined) {
    return { ok: true, value: {} };
  }
  const sourcePath = payload.sourcePath;
  if (typeof sourcePath !== "string" || sourcePath.length === 0 || sourcePath.length > 4096) {
    return fail("INVALID_SOURCE_PATH", "sourcePath must be a string of length 1..4096");
  }
  if (sourcePath.includes("\0")) {
    return fail("INVALID_SOURCE_PATH", "sourcePath must not contain null bytes");
  }
  return { ok: true, value: { sourcePath } };
}

export function isAllowedIpcChannel(channel: unknown): channel is DesktopIpcChannel {
  return typeof channel === "string" && ALLOWED_CHANNEL_SET.has(channel);
}

export function validateIpcPayload(channel: string, payload: unknown): DesktopIpcValidationResult {
  if (!isAllowedIpcChannel(channel)) {
    return fail("UNKNOWN_CHANNEL", `IPC channel is not allowlisted: ${channel}`);
  }

  switch (channel) {
    case "app:getInfo":
    case "library:listBooks":
    case "auth:getStorageStatus":
    case "auth:startOAuth":
    case "auth:getSessionStatus":
    case "auth:signOut":
      return validateEmptyPayload(payload);
    case "library:importBook":
      return validateImportBookPayload(payload);
    case "library:readBook":
    case "library:deleteBook":
      return validateBookIdPayload(payload);
  }
}
