import { join } from "node:path";
import type { DesktopAppInfo } from "@lector/contracts";
import { createDesktopCredentialStore, type SafeStorageAdapter } from "@lector/platform-desktop";
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import {
  createDesktopMainHandlers,
  CSRF_CREDENTIAL_KEY,
  exchangeDesktopHandoffWithApi,
  exchangeDesktopOAuthWithApi,
  registerDesktopIpcHandlers,
  SESSION_CREDENTIAL_KEY,
} from "./ipc-handlers.js";
import { loadDesktopRuntimeConfig } from "./runtime-config.js";
import { createDesktopTray } from "./tray.js";
import {
  clearAuthCookies,
  configureDesktopNetworkHandlers,
  createDesktopWindow,
  getRendererAllowedOrigin,
  hydrateAuthCookies,
  resolveDesktopIconPath,
} from "./window.js";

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

function resolveSigningStatus(
  env: NodeJS.ProcessEnv = process.env,
): DesktopAppInfo["signingStatus"] {
  const explicit = env.LECTOR_SIGNING_STATUS?.trim();
  if (explicit === "signed" || explicit === "self_signed" || explicit === "unsigned") {
    return explicit;
  }
  if (env.CSC_LINK?.trim() || env.WIN_CSC_LINK?.trim() || env.MAC_CSC_LINK?.trim()) {
    return "self_signed";
  }
  return "unsigned";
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

let mainWindow: BrowserWindow | null = null;
let trayRef: ReturnType<typeof createDesktopTray> = null;

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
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

  const runtimeConfig = loadDesktopRuntimeConfig();
  const apiOrigin = runtimeConfig.apiOrigin;
  const webOrigin = runtimeConfig.webOrigin;
  configureDesktopNetworkHandlers({
    apiOrigin,
    webOrigin,
    getMainWindowWebContentsId: () =>
      mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.id : null,
    getAuthTokens: () => ({
      sessionToken: credentialStore.getToken(SESSION_CREDENTIAL_KEY),
      csrfToken: credentialStore.getToken(CSRF_CREDENTIAL_KEY),
    }),
  });

  if (credentialStore.getStorageStatus().persistentAllowed) {
    const savedSession = credentialStore.getToken(SESSION_CREDENTIAL_KEY);
    if (savedSession) {
      await hydrateAuthCookies(apiOrigin, {
        sessionToken: savedSession,
        csrfToken: credentialStore.getToken(CSRF_CREDENTIAL_KEY),
      });
    }
  }

  const handlers = createDesktopMainHandlers({
    libraryDir,
    userDataDir,
    credentialStore,
    getAppInfo: () => ({
      appName: "Lector",
      version: app.getVersion(),
      platform: normalizePlatform(process.platform),
      arch: normalizeArch(process.arch),
      electronVersion: process.versions.electron,
      isPackaged: app.isPackaged,
      signingStatus: resolveSigningStatus(),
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
    openFolderPath: async (dirPath) => shell.openPath(dirPath),
    windowControls: {
      minimize: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.minimize();
        }
      },
      toggleMaximize: () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return false;
        }
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
        return mainWindow.isMaximized();
      },
      close: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.close();
        }
      },
      reload: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reloadIgnoringCache();
        }
      },
      isMaximized: () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return false;
        }
        return mainWindow.isMaximized();
      },
    },
    googleDesktopClientId: process.env.GOOGLE_DESKTOP_CLIENT_ID,
    webOrigin,
    apiOrigin,
    openExternalUrl: async (url) => {
      await shell.openExternal(url);
    },
    onHandoffCallback: async (params) => {
      const result = await exchangeDesktopHandoffWithApi({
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
      await hydrateAuthCookies(apiOrigin, {
        sessionToken: result.sessionToken,
        csrfToken: result.csrfToken,
      });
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
      const savedSession = credentialStore.getToken(SESSION_CREDENTIAL_KEY);
      if (savedSession) {
        await hydrateAuthCookies(apiOrigin, {
          sessionToken: savedSession,
          csrfToken: credentialStore.getToken(CSRF_CREDENTIAL_KEY),
        });
      }
    },
    onClearCookies: async () => {
      await clearAuthCookies(apiOrigin);
    },
    onSessionChanged: (status) => {
      if (status.signedIn) {
        focusMainWindow();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("auth:sessionChanged", {
          signedIn: Boolean(status.signedIn),
        });
      }
    },
  });

  registerDesktopIpcHandlers(ipcMain, {
    allowedOrigin,
    handlers,
  });

  mainWindow = await createDesktopWindow({ userDataDir });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  trayRef = createDesktopTray(
    {
      isWindowVisible: () =>
        Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
      showWindow: () => focusMainWindow(),
      hideWindow: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide();
        }
      },
      setAlwaysOnTop: (flag) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(flag);
        }
      },
      isAlwaysOnTop: () =>
        Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isAlwaysOnTop()),
      openBooksFolder: () => {
        void shell.openPath(libraryDir);
      },
      openAppDataFolder: () => {
        void shell.openPath(userDataDir);
      },
      quit: () => {
        app.quit();
      },
    },
    { iconPath: resolveDesktopIconPath() },
  );

  app.on("before-quit", () => {
    trayRef?.destroy();
    trayRef = null;
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createDesktopWindow({ userDataDir }).then((win) => {
        mainWindow = win;
        mainWindow.on("closed", () => {
          mainWindow = null;
        });
      });
    } else {
      focusMainWindow();
    }
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    focusMainWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  void bootstrap();
}
