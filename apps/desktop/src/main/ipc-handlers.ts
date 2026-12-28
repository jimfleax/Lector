import {
  type DesktopAppInfo,
  type DesktopAuthStorageStatus,
  DesktopDeleteBookRequestSchema,
  type DesktopIpcChannel,
  DesktopImportBookRequestSchema,
  type DesktopLibraryBook,
  type DesktopOAuthStartResult,
  DesktopReadBookRequestSchema,
} from "@lector/contracts";
import {
  buildGoogleDesktopAuthUrl,
  DESKTOP_IPC_CHANNELS,
  type DesktopCredentialStore,
  deleteLibraryBook,
  type ExternalBrowserOpener,
  generateOAuthState,
  generatePkcePair,
  importBookFromPath,
  isAllowedIpcChannel,
  listLibraryBooks,
  readLibraryBookBytes,
  startLoopbackOAuthServer,
} from "@lector/platform-desktop";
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

export interface CreateDesktopMainHandlersOptions {
  libraryDir: string;
  credentialStore: DesktopCredentialStore;
  getAppInfo: () => DesktopAppInfo | Promise<DesktopAppInfo>;
  pickBookPath?: (() => Promise<string | null>) | undefined;
  googleDesktopClientId?: string | undefined;
  openExternalUrl?: ExternalBrowserOpener | undefined;
  oauthTimeoutMs?: number | undefined;
  onOAuthCallback?:
    | ((params: {
        code: string;
        codeVerifier: string;
        redirectUri: string;
        state: string;
      }) => Promise<void>)
    | undefined;
}

const SESSION_CREDENTIAL_KEY = "session";

export function createDesktopMainHandlers(
  options: CreateDesktopMainHandlersOptions,
): DesktopIpcHandlers {
  const {
    libraryDir,
    credentialStore,
    getAppInfo,
    pickBookPath,
    googleDesktopClientId,
    openExternalUrl,
    oauthTimeoutMs,
    onOAuthCallback,
  } = options;

  return {
    getAppInfo: async () => await getAppInfo(),
    listBooks: async () => listLibraryBooks(libraryDir),
    importBook: async (request) => {
      if (request.sourcePath) {
        return importBookFromPath(libraryDir, request.sourcePath);
      }
      const pickedPath = await pickBookPath?.();
      if (!pickedPath) {
        return null;
      }
      return importBookFromPath(libraryDir, pickedPath);
    },
    readBook: async (request) => {
      const books = listLibraryBooks(libraryDir);
      const record = books.find((entry) => entry.bookId === request.bookId);
      if (!record) {
        throw new Error("Book not found");
      }
      const bytes = readLibraryBookBytes(libraryDir, request.bookId);
      const content =
        record.format === "txt" || record.format === "html"
          ? bytes.toString("utf8")
          : `[${record.format.toUpperCase()} preview unavailable in unsigned alpha shell]`;
      return {
        bookId: record.bookId,
        originalFilename: record.originalFilename,
        format: record.format,
        content,
      };
    },
    deleteBook: async (request) => ({
      deleted: deleteLibraryBook(libraryDir, request.bookId),
    }),
    getAuthStorageStatus: async () => credentialStore.getStorageStatus(),
    startOAuth: async () => {
      const clientId = googleDesktopClientId?.trim();
      if (!clientId || !onOAuthCallback) {
        return {
          status: "unconfigured",
          errorCode: "OAUTH_NOT_CONFIGURED",
        };
      }

      const pkce = generatePkcePair();
      const state = generateOAuthState();
      const server = await startLoopbackOAuthServer({
        expectedState: state,
        ...(oauthTimeoutMs !== undefined ? { timeoutMs: oauthTimeoutMs } : {}),
      });

      const callbackPromise = server.waitForCallback;
      callbackPromise.catch(() => {});

      try {
        const authUrl = buildGoogleDesktopAuthUrl({
          clientId,
          redirectUri: server.redirectUri,
          codeChallenge: pkce.codeChallenge,
          state,
        });

        await openExternalUrl?.(authUrl);
        const callback = await callbackPromise;
        await onOAuthCallback?.({
          code: callback.code,
          codeVerifier: pkce.codeVerifier,
          redirectUri: server.redirectUri,
          state: callback.state,
        });
        return { status: "completed" };
      } catch {
        return {
          status: "failed",
          errorCode: "OAUTH_FAILED",
        };
      } finally {
        await server.close().catch(() => {});
      }
    },
    getSessionStatus: async () => ({
      signedIn: credentialStore.getToken(SESSION_CREDENTIAL_KEY) !== null,
    }),
    signOut: async () => {
      credentialStore.deleteToken(SESSION_CREDENTIAL_KEY);
      return { signedOut: true };
    },
  };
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
    if (!isAllowedIpcChannel(channel)) {
      continue;
    }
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
