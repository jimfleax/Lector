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
  configureDesktopNetworkHandlers({
    apiOrigin,
    getMainWindowWebContentsId: () => null,
  });
}

const SESSION_COOKIE_SECURE = "__Host-lector_session";
const SESSION_COOKIE_INSECURE = "lector_session";
const CSRF_COOKIE_SECURE = "__Host-lector_csrf";
const CSRF_COOKIE_INSECURE = "lector_csrf";
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface AuthTokenSnapshot {
  readonly sessionToken?: string | null | undefined;
  readonly csrfToken?: string | null | undefined;
}

function getHeaderKey(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(headers).find((k) => k.toLowerCase() === lower);
}

function mergeCookieHeader(
  existing: string | undefined,
  entries: ReadonlyArray<readonly [string, string]>,
): string {
  const map = new Map<string, string>();
  if (existing) {
    for (const part of existing.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key) map.set(key, val);
    }
  }
  for (const [key, val] of entries) {
    map.set(key, val);
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

export function buildApiRequestHeaders(options: {
  readonly headers: Record<string, string>;
  readonly method?: string | undefined;
  readonly apiOrigin: string;
  readonly webOrigin?: string | undefined;
  readonly tokens?: AuthTokenSnapshot | undefined;
}): Record<string, string> {
  const headers = { ...options.headers };
  const isSecure = new URL(options.apiOrigin).protocol === "https:";
  const sessionName = isSecure ? SESSION_COOKIE_SECURE : SESSION_COOKIE_INSECURE;
  const csrfName = isSecure ? CSRF_COOKIE_SECURE : CSRF_COOKIE_INSECURE;

  if (options.webOrigin) {
    const originKey = getHeaderKey(headers, "origin");
    const originVal = originKey ? headers[originKey] : undefined;
    if (!originVal || originVal === "null") {
      if (originKey && originKey !== "Origin") {
        delete headers[originKey];
      }
      headers.Origin = options.webOrigin;
    }
  }

  const cookieEntries: Array<readonly [string, string]> = [];
  if (options.tokens?.sessionToken) {
    cookieEntries.push([sessionName, options.tokens.sessionToken]);
  }
  if (options.tokens?.csrfToken) {
    cookieEntries.push([csrfName, options.tokens.csrfToken]);
  }
  if (cookieEntries.length > 0) {
    const cookieKey = getHeaderKey(headers, "cookie");
    const existingCookie = cookieKey ? headers[cookieKey] : undefined;
    if (cookieKey && cookieKey !== "Cookie") {
      delete headers[cookieKey];
    }
    headers.Cookie = mergeCookieHeader(existingCookie, cookieEntries);
  }

  const method = (options.method ?? "GET").toUpperCase();
  if (MUTATING_METHODS.has(method) && options.tokens?.csrfToken) {
    const csrfKey = getHeaderKey(headers, "x-csrf-token");
    if (!csrfKey || !headers[csrfKey]) {
      if (csrfKey && csrfKey !== "X-CSRF-Token") {
        delete headers[csrfKey];
      }
      headers["X-CSRF-Token"] = options.tokens.csrfToken;
    }
  }

  return headers;
}

export function rewriteApiResponseHeaders(
  responseHeaders: Record<string, string[]>,
  isPreflight = false,
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(responseHeaders)) {
    const lower = k.toLowerCase();
    if (
      lower === "access-control-allow-origin" ||
      lower === "access-control-allow-credentials" ||
      lower === "cross-origin-resource-policy" ||
      (isPreflight &&
        (lower === "access-control-allow-headers" || lower === "access-control-allow-methods"))
    ) {
      continue;
    }
    next[k] = v;
  }
  // Renderer runs from file:// whose real origin in Chromium is "null".
  next["Access-Control-Allow-Origin"] = ["null"];
  next["Access-Control-Allow-Credentials"] = ["true"];
  // Allow cover images and other API resources to load into the file:// renderer.
  next["Cross-Origin-Resource-Policy"] = ["cross-origin"];
  if (isPreflight) {
    next["Access-Control-Allow-Headers"] = [
      "Content-Type, X-CSRF-Token, X-Deletion-Resume-Token, If-None-Match",
    ];
    next["Access-Control-Allow-Methods"] = ["GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS"];
  }
  return next;
}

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
  getAuthTokens?: (() => AuthTokenSnapshot) | undefined;
}

export function configureDesktopNetworkHandlers(options: ApiOriginHeaderRewriteOptions): void {
  const cspHeader = buildDesktopCspHeader(options.apiOrigin);
  const validApiOrigin = validateDesktopApiOrigin(options.apiOrigin);
  const validWebOrigin = validateDesktopApiOrigin(options.webOrigin);

  const isAuthorizedApiRequest = (details: { url: string; webContentsId?: number }): boolean => {
    if (!validApiOrigin) {
      return false;
    }
    const mainWcId = options.getMainWindowWebContentsId();
    if (mainWcId === null || details.webContentsId !== mainWcId) {
      return false;
    }
    try {
      return new URL(details.url).origin === validApiOrigin;
    } catch {
      return false;
    }
  };

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = details.responseHeaders ?? {};
    if (isAuthorizedApiRequest(details)) {
      callback({
        responseHeaders: rewriteApiResponseHeaders(
          responseHeaders,
          details.method.toUpperCase() === "OPTIONS",
        ),
      });
      return;
    }
    callback({
      responseHeaders: {
        ...responseHeaders,
        "Content-Security-Policy": [cspHeader],
      },
    });
  });

  if (!validApiOrigin) {
    return;
  }

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: [`${validApiOrigin}/*`] },
    (details, callback) => {
      if (!isAuthorizedApiRequest(details)) {
        callback({ requestHeaders: details.requestHeaders });
        return;
      }
      callback({
        requestHeaders: buildApiRequestHeaders({
          headers: details.requestHeaders,
          method: details.method,
          apiOrigin: validApiOrigin,
          webOrigin: validWebOrigin ?? undefined,
          tokens: options.getAuthTokens?.(),
        }),
      });
    },
  );
}

export function configureApiOriginHeaderRewrite(options: ApiOriginHeaderRewriteOptions): void {
  configureDesktopNetworkHandlers(options);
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
