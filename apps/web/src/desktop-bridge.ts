import type {
  DesktopAppInfo,
  DesktopAuthStorageStatus,
  DesktopDeleteBookRequest,
  DesktopImportBookBytesRequest,
  DesktopImportBookRequest,
  DesktopLibraryBook,
  DesktopLibraryInfo,
  DesktopOAuthStartResult,
  DesktopOpenFolderRequest,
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
  readonly encoding?: "utf8" | "base64";
  readonly contentBase64?: string;
}

export interface DesktopSessionStatus {
  readonly signedIn: boolean;
}

export interface LectorDesktopBridge {
  readonly isElectron?: boolean;
  getAppInfo(): Promise<DesktopIpcResult<DesktopAppInfo>>;
  listBooks(): Promise<DesktopIpcResult<DesktopLibraryBook[]>>;
  importBook(
    request?: DesktopImportBookRequest,
  ): Promise<DesktopIpcResult<DesktopLibraryBook | null>>;
  importBookBytes?(
    request: DesktopImportBookBytesRequest,
  ): Promise<DesktopIpcResult<DesktopLibraryBook>>;
  getLibraryInfo?(): Promise<DesktopIpcResult<DesktopLibraryInfo>>;
  openFolder?(request?: DesktopOpenFolderRequest): Promise<DesktopIpcResult<{ opened: boolean }>>;
  readBook(request: DesktopReadBookRequest): Promise<DesktopIpcResult<DesktopBookContent>>;
  deleteBook(request: DesktopDeleteBookRequest): Promise<DesktopIpcResult<{ deleted: boolean }>>;
  getAuthStorageStatus(): Promise<DesktopIpcResult<DesktopAuthStorageStatus>>;
  startOAuth(): Promise<DesktopIpcResult<DesktopOAuthStartResult>>;
  getSessionStatus(): Promise<DesktopIpcResult<DesktopSessionStatus>>;
  signOut(): Promise<DesktopIpcResult<{ signedOut: boolean }>>;
  minimizeWindow?(): Promise<DesktopIpcResult<void> | void>;
  maximizeWindow?(): Promise<DesktopIpcResult<{ isMaximized: boolean }> | void>;
  closeWindow?(): Promise<DesktopIpcResult<void> | void>;
  reloadWindow?(): Promise<DesktopIpcResult<void> | void>;
  isMaximized?(): Promise<DesktopIpcResult<{ isMaximized: boolean }>>;
  onMaximizedChange?(cb: (isMaximized: boolean) => void): () => void;
  onSessionChanged?(cb: (status: DesktopSessionStatus) => void): () => void;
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
