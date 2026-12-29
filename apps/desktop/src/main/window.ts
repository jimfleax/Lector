import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BrowserWindow, screen, session, shell } from "electron";
import { validateDesktopApiOrigin } from "./ipc-handlers.js";
import {
  attachWindowSecurityGuards,
  buildDesktopCspHeader,
  buildHardenedWebPreferences,
} from "./security.js";
import {
  attachWindowStatePersistence,
  DEFAULT_WINDOW_MIN_HEIGHT,
  DEFAULT_WINDOW_MIN_WIDTH,
  loadWindowState,
} from "./window-state.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export function getRendererIndexPath(): string {
  return join(__dirname, "../renderer/index.html");
}

export function getRendererAllowedOrigin(): string {
  const rendererDir = join(__dirname, "../renderer");
  return pathToFileURL(rendererDir).toString();
}

export function getPreloadPath(): string {
  return join(__dirname, "../preload/index.cjs");
}

export function resolveDesktopIconPath(): string | null {
  const candidates = [
    join(__dirname, "../../../../apps/web/public/icons/android-chrome-512x512.png"),
    join(__dirname, "../../../../assets/brand/source/lector-master-1024.png"),
    join(__dirname, "../renderer/icons/android-chrome-512x512.png"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function configureDesktopCsp(apiOrigin?: string): void {
  const cspHeader = buildDesktopCspHeader(apiOrigin);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [cspHeader],
      },
    });
  });
}

const SESSION_COOKIE_SECURE = "__Host-lector_session";
const SESSION_COOKIE_INSECURE = "lector_session";
const CSRF_COOKIE_SECURE = "__Host-lector_csrf";
const CSRF_COOKIE_INSECURE = "lector_csrf";

export async function hydrateAuthCookies(
  apiOrigin: string | undefined,
  tokens: { sessionToken: string; csrfToken?: string | null | undefined },
): Promise<void> {
  const validApiOrigin = validateDesktopApiOrigin(apiOrigin);
  if (!validApiOrigin) {
    return;
  }
  const parsed = new URL(validApiOrigin);
  const isSecure = parsed.protocol === "https:";
  const sessionName = isSecure ? SESSION_COOKIE_SECURE : SESSION_COOKIE_INSECURE;
  const csrfName = isSecure ? CSRF_COOKIE_SECURE : CSRF_COOKIE_INSECURE;

  await session.defaultSession.cookies.set({
    url: validApiOrigin,
    name: sessionName,
    value: tokens.sessionToken,
    path: "/",
    httpOnly: true,
    secure: isSecure,
    sameSite: "lax",
  });

  if (tokens.csrfToken) {
    await session.defaultSession.cookies.set({
      url: validApiOrigin,
      name: csrfName,
      value: tokens.csrfToken,
      path: "/",
      httpOnly: false,
      secure: isSecure,
      sameSite: "lax",
    });
  }
}

export async function clearAuthCookies(apiOrigin: string | undefined): Promise<void> {
  const validApiOrigin = validateDesktopApiOrigin(apiOrigin);
  if (!validApiOrigin) {
    return;
  }
  const names = [
    SESSION_COOKIE_SECURE,
    SESSION_COOKIE_INSECURE,
    CSRF_COOKIE_SECURE,
    CSRF_COOKIE_INSECURE,
  ];
  await Promise.all(
    names.map((name) => session.defaultSession.cookies.remove(validApiOrigin, name)),
  );
}

export interface ApiOriginHeaderRewriteOptions {
  apiOrigin?: string | undefined;
  webOrigin?: string | undefined;
  getMainWindowWebContentsId: () => number | null;
}

export function configureApiOriginHeaderRewrite(options: ApiOriginHeaderRewriteOptions): void {
  const validApiOrigin = validateDesktopApiOrigin(options.apiOrigin);
  const validWebOrigin = validateDesktopApiOrigin(options.webOrigin);
  if (!validApiOrigin || !validWebOrigin) {
    return;
  }

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: [`${validApiOrigin}/*`] },
    (details, callback) => {
      const mainWcId = options.getMainWindowWebContentsId();
      if (mainWcId === null || details.webContentsId !== mainWcId) {
        callback({ requestHeaders: details.requestHeaders });
        return;
      }

      let targetOrigin: string;
      try {
        targetOrigin = new URL(details.url).origin;
      } catch {
        callback({ requestHeaders: details.requestHeaders });
        return;
      }
      if (targetOrigin !== validApiOrigin) {
        callback({ requestHeaders: details.requestHeaders });
        return;
      }

      const headers = { ...details.requestHeaders };
      const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === "origin");
      const existingVal = existingKey ? headers[existingKey] : undefined;
      if (!existingVal || existingVal === "null") {
        if (existingKey && existingKey !== "Origin") {
          delete headers[existingKey];
        }
        headers.Origin = validWebOrigin;
      }
      callback({ requestHeaders: headers });
    },
  );
}

export interface CreateDesktopWindowOptions {
  userDataDir?: string | undefined;
}

export async function createDesktopWindow(
  options: CreateDesktopWindowOptions = {},
): Promise<BrowserWindow> {
  const displays = screen.getAllDisplays();
  const state = options.userDataDir ? loadWindowState(options.userDataDir, displays) : null;
  const iconPath = resolveDesktopIconPath();

  const win = new BrowserWindow({
    width: state?.width ?? 1080,
    height: state?.height ?? 760,
    ...(state?.x !== undefined && state?.y !== undefined ? { x: state.x, y: state.y } : {}),
    minWidth: DEFAULT_WINDOW_MIN_WIDTH,
    minHeight: DEFAULT_WINDOW_MIN_HEIGHT,
    frame: false,
    titleBarStyle: "hidden",
    show: false,
    backgroundColor: "#ffffff",
    title: "Lector",
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: buildHardenedWebPreferences(getPreloadPath()),
  });

  if (options.userDataDir) {
    attachWindowStatePersistence(
      {
        on: (event, listener) => {
          win.on(event as "resize", listener);
        },
        getBounds: () => win.getBounds(),
        getNormalBounds: () => win.getNormalBounds(),
        isMaximized: () => win.isMaximized(),
        isDestroyed: () => win.isDestroyed(),
      },
      options.userDataDir,
    );
  }

  const sendMaximizedChanged = () => {
    if (!win.isDestroyed()) {
      win.webContents.send("window:maximizedChanged", win.isMaximized());
    }
  };
  win.on("maximize", sendMaximizedChanged);
  win.on("unmaximize", sendMaximizedChanged);

  win.once("ready-to-show", () => {
    if (state?.isMaximized) {
      win.maximize();
    }
    win.show();
  });

  attachWindowSecurityGuards(win, {
    allowedOrigin: getRendererAllowedOrigin(),
    onExternalUrl: (url) => {
      void shell.openExternal(url);
    },
  });

  await win.loadFile(getRendererIndexPath());
  return win;
}
