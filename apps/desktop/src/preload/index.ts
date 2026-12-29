import { contextBridge, ipcRenderer } from "electron";

interface DesktopImportRequest {
  sourcePath?: string;
}

interface DesktopImportBytesRequest {
  originalFilename: string;
  contentBase64: string;
  title?: string;
  author?: string;
}

interface DesktopBookIdRequest {
  bookId: string;
}

interface DesktopOpenFolderRequest {
  target?: "library" | "userData";
}

const api = Object.freeze({
  isElectron: true as const,
  getAppInfo: () => ipcRenderer.invoke("app:getInfo"),
  listBooks: () => ipcRenderer.invoke("library:listBooks"),
  importBook: (request?: DesktopImportRequest) =>
    ipcRenderer.invoke("library:importBook", request ?? {}),
  importBookBytes: (request: DesktopImportBytesRequest) =>
    ipcRenderer.invoke("library:importBytes", request),
  readBook: (request: DesktopBookIdRequest) => ipcRenderer.invoke("library:readBook", request),
  deleteBook: (request: DesktopBookIdRequest) => ipcRenderer.invoke("library:deleteBook", request),
  getLibraryInfo: () => ipcRenderer.invoke("library:getInfo"),
  openFolder: (request?: DesktopOpenFolderRequest) =>
    ipcRenderer.invoke("library:openFolder", request ?? {}),
  getAuthStorageStatus: () => ipcRenderer.invoke("auth:getStorageStatus"),
  startOAuth: () => ipcRenderer.invoke("auth:startOAuth"),
  getSessionStatus: () => ipcRenderer.invoke("auth:getSessionStatus"),
  signOut: () => ipcRenderer.invoke("auth:signOut"),
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  maximizeWindow: () => ipcRenderer.invoke("window:maximize"),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  reloadWindow: () => ipcRenderer.invoke("window:reload"),
  isMaximized: () => ipcRenderer.invoke("window:isMaximized"),
  onMaximizedChange: (cb: (isMaximized: boolean) => void): (() => void) => {
    const listener = (_evt: unknown, isMaximized: boolean) => {
      cb(Boolean(isMaximized));
    };
    ipcRenderer.on("window:maximizedChanged", listener);
    return () => {
      ipcRenderer.removeListener("window:maximizedChanged", listener);
    };
  },
  onSessionChanged: (cb: (status: { signedIn: boolean }) => void): (() => void) => {
    const listener = (_evt: unknown, status: { signedIn?: unknown } | null | undefined) => {
      cb({ signedIn: Boolean(status?.signedIn) });
    };
    ipcRenderer.on("auth:sessionChanged", listener);
    return () => {
      ipcRenderer.removeListener("auth:sessionChanged", listener);
    };
  },
});

contextBridge.exposeInMainWorld("lectorDesktop", api);
