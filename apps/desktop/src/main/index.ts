import { join } from "node:path";
import type { DesktopAppInfo } from "@lector/contracts";
import { createDesktopCredentialStore, type SafeStorageAdapter } from "@lector/platform-desktop";
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import {
  createDesktopMainHandlers,
  exchangeDesktopOAuthWithApi,
  registerDesktopIpcHandlers,
} from "./ipc-handlers.js";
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

function createElectronSafeStorageAdapter(): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    getSelectedStorageBackend: () =>
      typeof safeStorage.getSelectedStorageBackend === "function"
        ? safeStorage.getSelectedStorageBackend()
        : "unknown",
    encryptString: (value: string) => safeStorage.encryptString(value),
    decryptString: (buf: Uint8Array) => safeStorage.decryptString(Buffer.from(buf)),
  };
}

async function bootstrap(): Promise<void> {
  await app.whenReady();

  const userDataDir = app.getPath("userData");
  const libraryDir = join(userDataDir, "library");
  const credentialsPath = join(userDataDir, "auth-credentials.bin");
  const credentialStore = createDesktopCredentialStore({
    adapter: createElectronSafeStorageAdapter(),
    filePath: credentialsPath,
    platform: process.platform,
  });
  const allowedOrigin = getRendererAllowedOrigin();

  const apiOrigin = process.env["LECTOR_API_ORIGIN"];
  configureDesktopCsp(apiOrigin);

  const handlers = createDesktopMainHandlers({
    libraryDir,
    credentialStore,
    getAppInfo: () => ({
      appName: "Lector",
      version: app.getVersion(),
      platform: normalizePlatform(process.platform),
      arch: normalizeArch(process.arch),
      electronVersion: process.versions.electron,
      isPackaged: app.isPackaged,
      signingStatus: "unsigned_alpha",
    }),
    pickBookPath: async () => {
      const selection = await dialog.showOpenDialog({
        title: "Import book",
        properties: ["openFile"],
        filters: [{ name: "Books", extensions: ["txt", "html", "epub", "pdf"] }],
      });
      if (selection.canceled) {
        return null;
      }
      return selection.filePaths[0] ?? null;
    },
    googleDesktopClientId: process.env["GOOGLE_DESKTOP_CLIENT_ID"],
    apiOrigin: apiOrigin ?? "",
    openExternalUrl: async (url) => {
      await shell.openExternal(url);
    },
    onOAuthCallback: async (params) => {
      const result = await exchangeDesktopOAuthWithApi({
        apiOrigin,
        code: params.code,
        codeVerifier: params.codeVerifier,
        redirectUri: params.redirectUri,
        state: params.state,
        credentialStore,
      });
      if (!result.ok) {
        throw new Error(result.errorCode);
      }
    },
  });

  registerDesktopIpcHandlers(ipcMain, {
    allowedOrigin,
    handlers,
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
