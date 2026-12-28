import { contextBridge, ipcRenderer } from "electron";

interface DesktopImportRequest {
  sourcePath?: string;
}

interface DesktopBookIdRequest {
  bookId: string;
}

const api = Object.freeze({
  getAppInfo: () => ipcRenderer.invoke("app:getInfo"),
  listBooks: () => ipcRenderer.invoke("library:listBooks"),
  importBook: (request?: DesktopImportRequest) =>
    ipcRenderer.invoke("library:importBook", request ?? {}),
  readBook: (request: DesktopBookIdRequest) => ipcRenderer.invoke("library:readBook", request),
  deleteBook: (request: DesktopBookIdRequest) => ipcRenderer.invoke("library:deleteBook", request),
  getAuthStorageStatus: () => ipcRenderer.invoke("auth:getStorageStatus"),
  startOAuth: () => ipcRenderer.invoke("auth:startOAuth"),
  getSessionStatus: () => ipcRenderer.invoke("auth:getSessionStatus"),
  signOut: () => ipcRenderer.invoke("auth:signOut"),
});

contextBridge.exposeInMainWorld("lectorDesktop", api);
