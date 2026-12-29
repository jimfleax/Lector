export interface HardenedWebPreferences {
  readonly contextIsolation: true;
  readonly sandbox: true;
  readonly nodeIntegration: false;
  readonly nodeIntegrationInWorker: false;
  readonly nodeIntegrationInSubFrames: false;
  readonly webSecurity: true;
  readonly allowRunningInsecureContent: false;
  readonly experimentalFeatures: false;
  readonly preload: string;
}

export function buildHardenedWebPreferences(preloadPath: string): HardenedWebPreferences {
  return {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    preload: preloadPath,
  };
}

export function buildDesktopCspHeader(apiOrigin?: string): string {
  const connectSources = ["'self'", "https://api.fontsource.org", "https://cdn.jsdelivr.net"];
  const imgSources = ["'self'", "data:", "blob:", "https:"];
  if (apiOrigin) {
    let parsed: URL;
    try {
      parsed = new URL(apiOrigin);
    } catch {
      throw new Error("Invalid apiOrigin for CSP header");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Unsupported apiOrigin protocol for CSP header");
    }
    connectSources.push(parsed.origin);
    if (parsed.protocol === "http:") {
      imgSources.push(parsed.origin);
    }
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    `img-src ${imgSources.join(" ")}`,
    "media-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
    "frame-src 'self' data: blob:",
    `connect-src ${connectSources.join(" ")}`,
  ].join("; ");
}

export function isAllowedNavigationUrl(targetUrl: string, allowedOrigin: string): boolean {
  let target: URL;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }

  if (allowedOrigin === "file://") {
    if (target.protocol !== "file:") {
      return false;
    }
    const normalizedPath = decodeURIComponent(target.pathname);
    return (
      !normalizedPath.includes("..") &&
      (normalizedPath.includes("/dist/renderer/") || normalizedPath.endsWith("/dist/renderer"))
    );
  }

  if (allowedOrigin.startsWith("file://")) {
    let allowed: URL;
    try {
      allowed = new URL(allowedOrigin);
    } catch {
      return false;
    }
    if (target.protocol !== "file:") {
      return false;
    }
    const targetPath = decodeURIComponent(target.pathname);
    const allowedPath = decodeURIComponent(allowed.pathname);
    return !targetPath.includes("..") && targetPath.startsWith(allowedPath);
  }

  let allowed: URL;
  try {
    allowed = new URL(allowedOrigin);
  } catch {
    return false;
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return false;
  }

  return target.origin === allowed.origin;
}

export interface WindowGuardTarget {
  webContents: {
    on: (
      event: "will-navigate",
      listener: (event: { preventDefault: () => void }, url: string) => void,
    ) => void;
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: "deny" }) => void;
  };
}

export interface WindowSecurityGuardOptions {
  allowedOrigin: string;
  onExternalUrl?: (url: string) => void;
}

export function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  return parsed.protocol === "https:";
}

export function attachWindowSecurityGuards(
  win: WindowGuardTarget,
  options: WindowSecurityGuardOptions,
): void {
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigationUrl(url, options.allowedOrigin)) {
      event.preventDefault();
    }
  });

  win.webContents.setWindowOpenHandler((details) => {
    if (options.onExternalUrl && isSafeExternalHttpsUrl(details.url)) {
      options.onExternalUrl(details.url);
    }
    return { action: "deny" };
  });
}
