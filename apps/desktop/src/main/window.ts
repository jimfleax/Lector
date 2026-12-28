import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BrowserWindow, session, shell } from "electron";
import {
  attachWindowSecurityGuards,
  buildDesktopCspHeader,
  buildHardenedWebPreferences,
} from "./security.js";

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

export async function createDesktopWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1080,
    height: 760,
    title: "Lector",
    webPreferences: buildHardenedWebPreferences(getPreloadPath()),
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
