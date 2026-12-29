import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BrowserWindow, screen, session, shell } from "electron";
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
