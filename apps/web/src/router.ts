/**
 * Zero-dependency hash router for Lector web and future Electron `file://` renderer (`D-24`).
 *
 * Hash URLs (`#/library`, `#/books/<encodedBookId>`, `#/settings`, ...) work identically on:
 * - Vite dev server and static production hosts without rewrite rules
 * - Playwright E2E runs
 * - Electron `file://` windows where History API pathname rewrites break relative asset resolution
 *
 * All parsed inputs are validated strictly; unknown tabs, malformed encodings, empty IDs,
 * control characters, and path-traversal segments fall back safely to `DEFAULT_TAB`.
 */

export const APP_TABS = [
  "home",
  "library",
  "annotations",
  "vocabulary",
  "activity",
  "drive",
  "discover",
  "settings",
] as const;

export type AppTab = (typeof APP_TABS)[number];

export const LEGAL_ROUTES = ["privacy", "terms"] as const;

export type LegalRoute = (typeof LEGAL_ROUTES)[number];

/**
 * Default landing tab when no hash (or an invalid hash) is present.
 */
export const DEFAULT_TAB: AppTab = "home";

const APP_TAB_SET: ReadonlySet<string> = new Set(APP_TABS);
const LEGAL_ROUTE_SET: ReadonlySet<string> = new Set(LEGAL_ROUTES);
const MAX_BOOK_ID_LENGTH = 200;

export interface AppRoute {
  readonly tab: AppTab;
  readonly bookId: string | null;
}

export interface RouterWindowLike {
  readonly location: {
    readonly hash: string;
    readonly pathname: string;
    readonly search: string;
  };
  readonly history?: {
    pushState?: (data: unknown, unused: string, url?: string | URL | null) => void;
    replaceState?: (data: unknown, unused: string, url?: string | URL | null) => void;
  };
  addEventListener: (type: "hashchange" | "popstate", listener: () => void) => void;
  removeEventListener: (type: "hashchange" | "popstate", listener: () => void) => void;
}

export interface NavigateOptions {
  readonly replace?: boolean;
  readonly win?: RouterWindowLike | undefined;
}

function getBrowserWindow(win?: RouterWindowLike | undefined): RouterWindowLike | undefined {
  if (win !== undefined) {
    return win;
  }
  return typeof window !== "undefined" ? (window as unknown as RouterWindowLike) : undefined;
}

function isValidBookId(value: string): boolean {
  if (value.length === 0 || value.length > MAX_BOOK_ID_LENGTH) {
    return false;
  }
  if (value === "." || value === ".." || value.includes("/") || value.includes("\\")) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  return true;
}

function isAppTab(value: string): value is AppTab {
  return APP_TAB_SET.has(value);
}

function isLegalRoute(value: string): value is LegalRoute {
  return LEGAL_ROUTE_SET.has(value);
}

/**
 * Parse a hash (`#/privacy`, `#/terms`) or bare path (`/privacy`, `terms/`) into a `LegalRoute`.
 * Never throws; returns `null` for non-legal, empty, or malformed inputs.
 */
export function parseLegalRoute(hashOrPath: string | null | undefined): LegalRoute | null {
  if (typeof hashOrPath !== "string") {
    return null;
  }
  const trimmed = hashOrPath.trim();
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const normalized = withoutHash.replace(/^\/+/, "").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return null;
  }
  if (isLegalRoute(normalized)) {
    return normalized;
  }
  return null;
}

/** Format a `LegalRoute` into its canonical hash string (`#/privacy` or `#/terms`). */
export function formatLegalRouteHash(route: LegalRoute): string {
  return `#/${route}`;
}

/**
 * Parse a hash (`#/books/<id>`, `#/settings`) or path (`/settings`) into a safe `AppRoute`.
 * Never throws; invalid or traversal-like inputs fall back to `{ tab: defaultTab, bookId: null }`.
 */
export function parseRoute(
  hashOrPath: string | null | undefined,
  defaultTab: AppTab = DEFAULT_TAB,
): AppRoute {
  const fallback: AppRoute = { tab: defaultTab, bookId: null };
  if (typeof hashOrPath !== "string") {
    return fallback;
  }
  const trimmed = hashOrPath.trim();
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const normalized = withoutHash.replace(/^\/+/, "").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return fallback;
  }

  const segments = normalized.split("/");
  if (segments.length === 1) {
    const tab = segments[0];
    if (tab !== undefined && isAppTab(tab)) {
      return { tab, bookId: null };
    }
    return fallback;
  }

  if (segments.length === 2 && segments[0] === "books" && segments[1] !== undefined) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segments[1]);
    } catch {
      return fallback;
    }
    if (!isValidBookId(decoded)) {
      return fallback;
    }
    return { tab: "library", bookId: decoded };
  }

  return fallback;
}

/** Format an `AppRoute` into its canonical hash string (`#/books/<id>` or `#/<tab>`). */
export function formatRouteHash(route: AppRoute): string {
  if (route.bookId !== null && isValidBookId(route.bookId)) {
    return `#/books/${encodeURIComponent(route.bookId)}`;
  }
  return `#/${route.tab}`;
}

/** Read the current route from `win.location.hash`, safely falling back when `window` is absent. */
export function readCurrentRoute(win?: RouterWindowLike | undefined): AppRoute {
  const target = getBrowserWindow(win);
  if (!target) {
    return { tab: DEFAULT_TAB, bookId: null };
  }
  return parseRoute(target.location.hash, DEFAULT_TAB);
}

/** Navigate to `route` via History API (falling back to `location.hash`), returning the target hash. */
export function navigateToRoute(route: AppRoute, options: NavigateOptions = {}): string {
  const nextHash = formatRouteHash(route);
  const target = getBrowserWindow(options.win);
  if (!target) {
    return nextHash;
  }
  if (target.location.hash === nextHash) {
    return nextHash;
  }
  const nextUrl = `${target.location.pathname}${target.location.search}${nextHash}`;
  if (options.replace && typeof target.history?.replaceState === "function") {
    target.history.replaceState(null, "", nextUrl);
  } else if (typeof target.history?.pushState === "function") {
    target.history.pushState(null, "", nextUrl);
  } else {
    (target.location as { hash: string }).hash = nextHash;
  }
  return nextHash;
}

/** Subscribe to browser `hashchange` and `popstate` events; returns an unsubscribe function. */
export function subscribeRouteChange(
  listener: (route: AppRoute) => void,
  win?: RouterWindowLike | undefined,
): () => void {
  const target = getBrowserWindow(win);
  if (!target) {
    return () => {};
  }
  const handleChange = () => {
    listener(readCurrentRoute(target));
  };
  target.addEventListener("hashchange", handleChange);
  target.addEventListener("popstate", handleChange);
  return () => {
    target.removeEventListener("hashchange", handleChange);
    target.removeEventListener("popstate", handleChange);
  };
}
