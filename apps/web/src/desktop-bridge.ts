import type {
  DesktopAppInfo,
  DesktopAuthStorageStatus,
  DesktopDeleteBookRequest,
  DesktopImportBookRequest,
  DesktopLibraryBook,
  DesktopOAuthStartResult,
  DesktopReadBookRequest,
} from "@lector/contracts";

export type DesktopIpcResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

export interface DesktopBookContent {
  readonly bookId: string;
  readonly originalFilename: string;
  readonly format: "txt" | "epub" | "pdf" | "html";
  readonly content: string;
}

export interface DesktopSessionStatus {
  readonly signedIn: boolean;
}

export interface LectorDesktopBridge {
  getAppInfo(): Promise<DesktopIpcResult<DesktopAppInfo>>;
  listBooks(): Promise<DesktopIpcResult<DesktopLibraryBook[]>>;
  importBook(
    request?: DesktopImportBookRequest,
  ): Promise<DesktopIpcResult<DesktopLibraryBook | null>>;
  readBook(request: DesktopReadBookRequest): Promise<DesktopIpcResult<DesktopBookContent>>;
  deleteBook(request: DesktopDeleteBookRequest): Promise<DesktopIpcResult<{ deleted: boolean }>>;
  getAuthStorageStatus(): Promise<DesktopIpcResult<DesktopAuthStorageStatus>>;
  startOAuth(): Promise<DesktopIpcResult<DesktopOAuthStartResult>>;
  getSessionStatus(): Promise<DesktopIpcResult<DesktopSessionStatus>>;
  signOut(): Promise<DesktopIpcResult<{ signedOut: boolean }>>;
}

interface WindowWithDesktopBridge {
  lectorDesktop?: unknown;
}

export function getDesktopBridge(...args: [win?: unknown]): LectorDesktopBridge | null {
  const candidate = args.length > 0 ? args[0] : typeof window !== "undefined" ? window : undefined;
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  const bridge = (candidate as WindowWithDesktopBridge).lectorDesktop;
  if (typeof bridge !== "object" || bridge === null) {
    return null;
  }
  return bridge as LectorDesktopBridge;
}
