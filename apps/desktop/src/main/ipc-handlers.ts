import {
  DESKTOP_IPC_CHANNELS,
  type DesktopAppInfo,
  type DesktopAuthStorageStatus,
  DesktopDeleteBookRequestSchema,
  type DesktopIpcChannel,
  DesktopImportBookRequestSchema,
  type DesktopLibraryBook,
  type DesktopOAuthStartResult,
  DesktopReadBookRequestSchema,
} from "@lector/contracts";
import { isAllowedNavigationUrl } from "./security.js";

export type DesktopIpcResult<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export interface DesktopBookContent {
  bookId: string;
  originalFilename: string;
  format: "txt" | "epub" | "pdf" | "html";
  content: string;
}

export interface DesktopSessionStatus {
  signedIn: boolean;
}

export interface DesktopIpcHandlers {
  getAppInfo: () => Promise<DesktopAppInfo>;
  listBooks: () => Promise<DesktopLibraryBook[]>;
  importBook: (request: { sourcePath?: string | undefined }) => Promise<DesktopLibraryBook | null>;
  readBook: (request: { bookId: string }) => Promise<DesktopBookContent>;
  deleteBook: (request: { bookId: string }) => Promise<{ deleted: boolean }>;
  getAuthStorageStatus: () => Promise<DesktopAuthStorageStatus>;
  startOAuth: () => Promise<DesktopOAuthStartResult>;
  getSessionStatus: () => Promise<DesktopSessionStatus>;
  signOut: () => Promise<{ signedOut: boolean }>;
}

export interface IpcInvokeEventLike {
  senderFrame: { url: string } | null;
}

export interface IpcMainLike {
  handle: (
    channel: string,
    listener: (event: IpcInvokeEventLike, payload?: unknown) => Promise<unknown>,
  ) => void;
}

export interface RegisterDesktopIpcOptions {
  allowedOrigin: string;
  handlers: DesktopIpcHandlers;
}

function errorResult(code: string, message: string): DesktopIpcResult<never> {
  return {
    ok: false,
    error: { code, message },
  };
}

function okResult<T>(data: T): DesktopIpcResult<T> {
  return { ok: true, data };
}

function isAuthorizedFrame(event: IpcInvokeEventLike, allowedOrigin: string): boolean {
  const frameUrl = event.senderFrame?.url;
  if (!frameUrl) {
    return false;
  }
  return isAllowedNavigationUrl(frameUrl, allowedOrigin);
}

export function registerDesktopIpcHandlers(
  ipcMain: IpcMainLike,
  options: RegisterDesktopIpcOptions,
): void {
  const { allowedOrigin, handlers } = options;

  const dispatch: Record<
    DesktopIpcChannel,
    (payload: unknown) => Promise<DesktopIpcResult<unknown>>
  > = {
    "app:getInfo": async () => okResult(await handlers.getAppInfo()),
    "library:listBooks": async () => okResult(await handlers.listBooks()),
    "library:importBook": async (payload) => {
      const parsed = DesktopImportBookRequestSchema.safeParse(payload ?? {});
      if (!parsed.success) {
        return errorResult("INVALID_PAYLOAD", "Invalid import book request");
      }
      return okResult(await handlers.importBook(parsed.data));
    },
    "library:readBook": async (payload) => {
      const parsed = DesktopReadBookRequestSchema.safeParse(payload);
      if (!parsed.success) {
        return errorResult("INVALID_PAYLOAD", "Invalid read book request");
      }
      return okResult(await handlers.readBook(parsed.data));
    },
    "library:deleteBook": async (payload) => {
      const parsed = DesktopDeleteBookRequestSchema.safeParse(payload);
      if (!parsed.success) {
        return errorResult("INVALID_PAYLOAD", "Invalid delete book request");
      }
      return okResult(await handlers.deleteBook(parsed.data));
    },
    "auth:getStorageStatus": async () => okResult(await handlers.getAuthStorageStatus()),
    "auth:startOAuth": async () => okResult(await handlers.startOAuth()),
    "auth:getSessionStatus": async () => okResult(await handlers.getSessionStatus()),
    "auth:signOut": async () => okResult(await handlers.signOut()),
  };

  for (const channel of DESKTOP_IPC_CHANNELS) {
    ipcMain.handle(channel, async (event, payload) => {
      if (!isAuthorizedFrame(event, allowedOrigin)) {
        return errorResult("UNAUTHORIZED_FRAME", "IPC request rejected from unauthorized frame");
      }

      try {
        return await dispatch[channel](payload);
      } catch {
        return errorResult("INTERNAL_ERROR", "Desktop operation failed");
      }
    });
  }
}
