import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron";
import type { DesktopAppInfo, DesktopAuthStorageStatus } from "@lector/contracts";
import { registerDesktopIpcHandlers } from "./ipc-handlers.js";
import { LocalDesktopLibrary } from "./local-library.js";
import { configureDesktopCsp, createDesktopWindow, getRendererAllowedOrigin } from "./window.js";

function normalizePlatform(value: NodeJS.Platform): DesktopAppInfo["platform"] {
  if (value === "darwin" || value === "win32") {
    return value;
  }
  return "linux";
}

function normalizeArch(value: string): DesktopAppInfo["arch"] {
  if (value === "arm64" || value === "ia32") {
    return value;
  }
  return "x64";
}

function getAuthStorageStatus(): DesktopAuthStorageStatus {
  const isAvailable = safeStorage.isEncryptionAvailable();
  if (isAvailable) {
    return {
      mode: "os_encrypted",
      backend: "electron_safe_storage",
      persistentAllowed: true,
    };
  }

  return {
    mode: "session_only",
    persistentAllowed: false,
    warning: "OS keyring unavailable; credentials will not be persisted across restarts.",
  };
}

async function bootstrap(): Promise<void> {
  await app.whenReady();

  const library = new LocalDesktopLibrary(app.getPath("userData"));
  const allowedOrigin = getRendererAllowedOrigin();

  configureDesktopCsp(process.env["LECTOR_API_ORIGIN"]);

  registerDesktopIpcHandlers(ipcMain, {
    allowedOrigin,
    handlers: {
      getAppInfo: async () => ({
        appName: "Lector",
        version: app.getVersion(),
        platform: normalizePlatform(process.platform),
        arch: normalizeArch(process.arch),
        electronVersion: process.versions.electron,
        isPackaged: app.isPackaged,
        signingStatus: "unsigned_alpha",
      }),
      listBooks: async () => library.listBooks(),
      importBook: async (request) => {
        if (request.sourcePath) {
          return library.importFromPath(request.sourcePath);
        }
        const selection = await dialog.showOpenDialog({
          title: "Import book",
          properties: ["openFile"],
          filters: [{ name: "Books", extensions: ["txt", "html", "htm", "epub", "pdf"] }],
        });
        const pickedPath = selection.filePaths[0];
        if (selection.canceled || !pickedPath) {
          return null;
        }
        return library.importFromPath(pickedPath);
      },
      readBook: async (request) => library.readBook(request.bookId),
      deleteBook: async (request) => library.deleteBook(request.bookId),
      getAuthStorageStatus: async () => getAuthStorageStatus(),
      startOAuth: async () => ({
        status: "unconfigured",
        errorCode: "OAUTH_NOT_CONFIGURED",
      }),
      getSessionStatus: async () => ({ signedIn: false }),
      signOut: async () => ({ signedOut: true }),
    },
  });

  await createDesktopWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createDesktopWindow();
    }
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

void bootstrap();
