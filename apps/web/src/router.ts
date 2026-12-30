/**
 * Zero-dependency History API router for Lector web and Electron `file://` renderer (`D-24`).
 *
 * - On `http:` / `https:` origins (web), uses real clean pathname URLs (`/`, `/library`,
 *   `/books/<encodedBookId>`, `/privacy`, `/terms`, ...) via the History API.
 * - On `file:` origins (Electron desktop shell), automatically falls back to hash URLs
 *   (`#/library`, `#/books/<encodedBookId>`, ...) so relative asset resolution and
 *   `loadFile` security guards remain intact.
 * - All navigation calls notify subscribed React listeners synchronously (since
 *   `history.pushState`/`replaceState` do not emit `popstate`), keeping URL and UI state
 *   strictly single-source-of-truth via `useSyncExternalStore`.
 * - All parsed inputs are validated strictly; unknown tabs, malformed encodings, empty IDs,
 *   control characters, and path-traversal segments fall back safely to `DEFAULT_TAB` in
 *   `parseRoute`, while `parseRouteState` resolves unknown/invalid paths to a safe `404`
 *   error route state (and recognizes explicit `/401`, `/403`, `/404`, `/500`, `/503`,
 *   `/offline`, and `/error/<code>` routes).
 */

export const APP_TABS = [
  "home",
  "library",
  "annotations",
  "vocabulary",
  "progress",
  "drive",
  "discover",
  "settings",
] as const;

export type AppTab = (typeof APP_TABS)[number];

/** Legacy tab path aliases redirected transparently to their canonical AppTab. */
export const LEGACY_TAB_REDIRECTS: Readonly<Record<string, AppTab>> = Object.freeze({
  activity: "progress",
});

export const LEGAL_ROUTES = ["privacy", "terms"] as const;

export type LegalRoute = (typeof LEGAL_ROUTES)[number];

export const ERROR_ROUTE_CODES = ["401", "403", "404", "500", "503", "offline"] as const;

export type ErrorRouteCode = (typeof ERROR_ROUTE_CODES)[number];

export type RouterMode = "history" | "hash";

/** Default landing tab when no route is present. */
export const DEFAULT_TAB: AppTab = "home";

const APP_TAB_SET: ReadonlySet<string> = new Set(APP_TABS);
const LEGAL_ROUTE_SET: ReadonlySet<string> = new Set(LEGAL_ROUTES);
const ERROR_ROUTE_SET: ReadonlySet<string> = new Set(ERROR_ROUTE_CODES);
const MAX_BOOK_ID_LENGTH = 200;
const MAX_DISPLAY_PATH_LENGTH = 120;
const HISTORY_DEPTH_KEY = "__lectorNavDepth";

export interface AppRoute {
  readonly tab: AppTab;
  readonly bookId: string | null;
}

export type RouteState =
  | { readonly kind: "legal"; readonly route: LegalRoute }
  | { readonly kind: "desktop-auth" }
  | { readonly kind: "app"; readonly tab: AppTab; readonly bookId: string | null }
  | {
      readonly kind: "error";
      readonly code: ErrorRouteCode;
      readonly requestedPath?: string;
    };

export const DEFAULT_ROUTE_STATE: RouteState = Object.freeze({
  kind: "app",
  tab: DEFAULT_TAB,
  bookId: null,
});

export interface RouterWindowLike {
  readonly location: {
    readonly protocol?: string;
    readonly hash?: string;
    readonly pathname?: string;
    readonly search?: string;
  };
  readonly history?: {
    readonly state?: unknown;
    readonly length?: number;
    pushState?: (data: unknown, unused: string, url?: string | URL | null) => void;
    replaceState?: (data: unknown, unused: string, url?: string | URL | null) => void;
    back?: () => void;
  };
  addEventListener: (type: "hashchange" | "popstate", listener: () => void) => void;
  removeEventListener: (type: "hashchange" | "popstate", listener: () => void) => void;
}

export interface NavigateOptions {
  readonly replace?: boolean;
  readonly preserveSearch?: boolean;
  readonly win?: RouterWindowLike | undefined;
}

interface WindowCacheEntry {
  snapshotKey: string;
  snapshotState: RouteState;
  listeners: Set<(route: RouteState) => void>;
}

const windowCache = new WeakMap<object, WindowCacheEntry>();

function getWindowCache(target: RouterWindowLike): WindowCacheEntry {
  let entry = windowCache.get(target);
  if (!entry) {
    entry = {
      snapshotKey: "",
      snapshotState: DEFAULT_ROUTE_STATE,
      listeners: new Set(),
    };
    windowCache.set(target, entry);
  }
  return entry;
}

function getBrowserWindow(win?: RouterWindowLike | undefined): RouterWindowLike | undefined {
  if (win !== undefined) {
    return win;
  }
  return typeof window !== "undefined" ? (window as unknown as RouterWindowLike) : undefined;
}

function readLocationParts(target: RouterWindowLike): {
  protocol: string;
  pathname: string;
  search: string;
  hash: string;
} {
  return {
    protocol: typeof target.location.protocol === "string" ? target.location.protocol : "",
    pathname: typeof target.location.pathname === "string" ? target.location.pathname : "/",
    search: typeof target.location.search === "string" ? target.location.search : "",
    hash: typeof target.location.hash === "string" ? target.location.hash : "",
  };
}

function readHistoryDepth(target: RouterWindowLike): number {
  const rawState = target.history?.state;
  if (rawState !== null && typeof rawState === "object" && HISTORY_DEPTH_KEY in rawState) {
    const value = (rawState as Record<string, unknown>)[HISTORY_DEPTH_KEY];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
      return value;
    }
  }
  return 0;
}

function buildNextHistoryState(target: RouterWindowLike, depth: number): Record<string, unknown> {
  const rawState = target.history?.state;
  const base =
    rawState !== null && typeof rawState === "object" && !Array.isArray(rawState)
      ? { ...(rawState as Record<string, unknown>) }
      : {};
  base[HISTORY_DEPTH_KEY] = Math.max(0, depth);
  return base;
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

function isErrorRouteCode(value: string): value is ErrorRouteCode {
  return ERROR_ROUTE_SET.has(value);
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Produce a safe, bounded pathname string for display on the 404 screen, or `undefined`
 * when the input is empty, contains control characters, or resembles a path traversal attempt.
 */
export function sanitizeRequestedPath(hashOrPath: string | null | undefined): string | undefined {
  if (typeof hashOrPath !== "string") {
    return undefined;
  }
  const trimmed = hashOrPath.trim();
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (withoutHash.length === 0 || hasControlChars(withoutHash)) {
    return undefined;
  }
  const lower = withoutHash.toLowerCase();
  if (
    lower.includes("..") ||
    lower.includes("%2e%2e") ||
    lower.includes("\\") ||
    lower.includes("%5c")
  ) {
    return undefined;
  }
  const collapsed = `/${withoutHash.replace(/^\/+/, "").replace(/\/{2,}/g, "/")}`;
  if (collapsed === "/") {
    return undefined;
  }
  return collapsed.length > MAX_DISPLAY_PATH_LENGTH
    ? `${collapsed.slice(0, MAX_DISPLAY_PATH_LENGTH - 1)}…`
    : collapsed;
}

/** Detect whether the runtime should use History API pathnames or hash fallback (`file:`). */
export function detectRouterMode(win?: RouterWindowLike | undefined): RouterMode {
  const target = getBrowserWindow(win);
  if (!target) {
    return "history";
  }
  return readLocationParts(target).protocol === "file:" ? "hash" : "history";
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
 * Parse a hash (`#/404`, `#/error/500`, `#/offline`) or path (`/403`, `/error/503`)
 * into an `ErrorRouteCode`. Returns `null` for non-error, empty, or malformed inputs.
 */
export function parseErrorRoute(hashOrPath: string | null | undefined): ErrorRouteCode | null {
  if (typeof hashOrPath !== "string") {
    return null;
  }
  const trimmed = hashOrPath.trim();
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const normalized = withoutHash.replace(/^\/+/, "").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return null;
  }
  if (isErrorRouteCode(normalized)) {
    return normalized;
  }
  const segments = normalized.split("/");
  if (segments.length === 2 && segments[0] === "error" && segments[1] !== undefined) {
    if (isErrorRouteCode(segments[1])) {
      return segments[1];
    }
  }
  return null;
}

/** Format an `ErrorRouteCode` into its canonical path (`/404`, `/500`, `/offline`). */
export function formatErrorRoutePath(code: ErrorRouteCode): string {
  return `/${code}`;
}

/** Format an `ErrorRouteCode` into its canonical hash string (`#/404`, `#/500`, `#/offline`). */
export function formatErrorRouteHash(code: ErrorRouteCode): string {
  return `#/${code}`;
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
    if (tab !== undefined) {
      if (isAppTab(tab)) {
        return { tab, bookId: null };
      }
      const redirected = LEGACY_TAB_REDIRECTS[tab];
      if (redirected !== undefined) {
        return { tab: redirected, bookId: null };
      }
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

/**
 * Parse a pathname or legacy hash string into a unified `RouteState` covering legal, app,
 * and error routes.
 * - Empty inputs (`/`, `#`, `#/`, `""`, `null`, `undefined`) resolve to `DEFAULT_ROUTE_STATE`.
 * - Explicit error routes (`/401`, `/403`, `/404`, `/500`, `/503`, `/offline`, `/error/<code>`)
 *   resolve to `{ kind: "error", code }`.
 * - Unknown, malformed, or traversal-like paths resolve safely to `{ kind: "error", code: "404" }`
 *   with an optional sanitized `requestedPath`.
 */
export function parseRouteState(
  hashOrPath: string | null | undefined,
  mode: RouterMode = "history",
): RouteState {
  if (typeof hashOrPath !== "string") {
    return DEFAULT_ROUTE_STATE;
  }
  const trimmed = hashOrPath.trim();
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const normalized = withoutHash.replace(/^\/+/, "").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return DEFAULT_ROUTE_STATE;
  }

  if (mode === "history") {
    const pathnameOnly = (normalized.split("?")[0] ?? "").replace(/\/+$/, "");
    if (pathnameOnly === "desktop-auth") {
      return { kind: "desktop-auth" };
    }
  }

  const legal = parseLegalRoute(normalized);
  if (legal !== null) {
    return { kind: "legal", route: legal };
  }

  const errorCode = parseErrorRoute(normalized);
  if (errorCode !== null) {
    return { kind: "error", code: errorCode };
  }

  const segments = normalized.split("/");
  if (segments.length === 1) {
    const tab = segments[0];
    if (tab !== undefined) {
      if (isAppTab(tab)) {
        return { kind: "app", tab, bookId: null };
      }
      const redirected = LEGACY_TAB_REDIRECTS[tab];
      if (redirected !== undefined) {
        return { kind: "app", tab: redirected, bookId: null };
      }
    }
  } else if (segments.length === 2 && segments[0] === "books" && segments[1] !== undefined) {
    let decoded: string | null = null;
    try {
      decoded = decodeURIComponent(segments[1]);
    } catch {
      decoded = null;
    }
    if (decoded !== null && isValidBookId(decoded)) {
      return { kind: "app", tab: "library", bookId: decoded };
    }
  }

  const requestedPath = sanitizeRequestedPath(hashOrPath);
  return requestedPath !== undefined
    ? { kind: "error", code: "404", requestedPath }
    : { kind: "error", code: "404" };
}

/** Format an `AppRoute` into its canonical hash string (`#/books/<id>` or `#/<tab>`). */
export function formatRouteHash(route: AppRoute): string {
  if (route.bookId !== null && isValidBookId(route.bookId)) {
    return `#/books/${encodeURIComponent(route.bookId)}`;
  }
  return `#/${route.tab}`;
}

/** Format a `RouteState` into its canonical pathname (`/` for home, `/library`, `/books/<id>`, `/privacy`, `/404`). */
export function formatRoutePath(state: RouteState): string {
  if (state.kind === "legal") {
    return `/${state.route}`;
  }
  if (state.kind === "desktop-auth") {
    return "/desktop-auth";
  }
  if (state.kind === "error") {
    return formatErrorRoutePath(state.code);
  }
  if (state.bookId !== null && isValidBookId(state.bookId)) {
    return `/books/${encodeURIComponent(state.bookId)}`;
  }
  if (state.tab === DEFAULT_TAB) {
    return "/";
  }
  return `/${state.tab}`;
}

/** Format a `RouteState` into an `href` valid for the current runtime mode (`history` vs `hash`). */
export function formatRouteHref(state: RouteState, win?: RouterWindowLike | undefined): string {
  const path = formatRoutePath(state);
  return detectRouterMode(win) === "hash" ? `#${path}` : path;
}

function getRawRouteInput(target: RouterWindowLike): string {
  const parts = readLocationParts(target);
  if (detectRouterMode(target) === "hash") {
    return parts.hash;
  }
  // If a legacy `#/...` hash sits on `/` before migration runs, honor it seamlessly.
  if ((parts.pathname === "/" || parts.pathname === "") && parts.hash.startsWith("#/")) {
    return parts.hash;
  }
  return parts.pathname;
}

function getSnapshotKey(target: RouterWindowLike): string {
  const mode = detectRouterMode(target);
  const raw = getRawRouteInput(target);
  return `${mode}:${raw}`;
}

function notifyListeners(target: RouterWindowLike): void {
  const entry = getWindowCache(target);
  if (entry.listeners.size === 0) {
    return;
  }
  const next = getRouteSnapshot(target);
  for (const listener of entry.listeners) {
    listener(next);
  }
}

/**
 * Upgrade legacy `#/...` bookmarks on `/` to clean pathname URLs and normalize
 * renamed tab routes (e.g. `/activity` → `/progress`) using `replaceState`.
 * Leaves normal fragment anchors (such as `#lector-book-content`) and canonical
 * `file:` hash routes untouched.
 */
export function migrateLegacyHashIfNeeded(win?: RouterWindowLike | undefined): boolean {
  const target = getBrowserWindow(win);
  if (!target) {
    return false;
  }
  const parts = readLocationParts(target);
  const mode = detectRouterMode(target);

  if (mode === "hash") {
    const normalizedHash = parts.hash.replace(/^#\/+/, "").replace(/\/+$/, "");
    const redirectedTab = LEGACY_TAB_REDIRECTS[normalizedHash];
    if (redirectedTab === undefined || typeof target.history?.replaceState !== "function") {
      return false;
    }
    const nextUrl = `${parts.pathname}${parts.search}#/${redirectedTab}`;
    const historyState = buildNextHistoryState(target, readHistoryDepth(target));
    target.history.replaceState(historyState, "", nextUrl);
    notifyListeners(target);
    return true;
  }

  const normalizedPathname = parts.pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  const redirectedPathnameTab = LEGACY_TAB_REDIRECTS[normalizedPathname];
  if (redirectedPathnameTab !== undefined && typeof target.history?.replaceState === "function") {
    const nextUrl = `/${redirectedPathnameTab}${parts.search}${parts.hash}`;
    const historyState = buildNextHistoryState(target, readHistoryDepth(target));
    target.history.replaceState(historyState, "", nextUrl);
    notifyListeners(target);
    return true;
  }

  if ((parts.pathname !== "/" && parts.pathname !== "") || !parts.hash.startsWith("#/")) {
    return false;
  }
  const state = parseRouteState(parts.hash);
  const nextPath =
    state.kind === "error" && state.code === "404" && state.requestedPath !== undefined
      ? state.requestedPath
      : formatRoutePath(state);
  const nextUrl = `${nextPath}${parts.search}`;
  const historyState = buildNextHistoryState(target, readHistoryDepth(target));
  if (typeof target.history?.replaceState === "function") {
    target.history.replaceState(historyState, "", nextUrl);
    notifyListeners(target);
    return true;
  }
  return false;
}

/**
 * Read a referentially stable `RouteState` snapshot suitable for React 19 `useSyncExternalStore`.
 */
export function getRouteSnapshot(win?: RouterWindowLike | undefined): RouteState {
  const target = getBrowserWindow(win);
  if (!target) {
    return DEFAULT_ROUTE_STATE;
  }
  const key = getSnapshotKey(target);
  const entry = getWindowCache(target);
  if (entry.snapshotKey === key) {
    return entry.snapshotState;
  }
  const parsed = parseRouteState(getRawRouteInput(target), detectRouterMode(target));
  entry.snapshotKey = key;
  entry.snapshotState = parsed;
  return parsed;
}

/** Constant SSR snapshot for React 19 `useSyncExternalStore`. */
export function getServerRouteSnapshot(): RouteState {
  return DEFAULT_ROUTE_STATE;
}

/** Read the current `AppRoute` from the active location, safely falling back when `window` is absent. */
export function readCurrentRoute(win?: RouterWindowLike | undefined): AppRoute {
  const state = getRouteSnapshot(win);
  if (state.kind !== "app") {
    return { tab: DEFAULT_TAB, bookId: null };
  }
  return { tab: state.tab, bookId: state.bookId };
}

/**
 * Navigate to a unified `RouteState` via History API (or hash on `file:`),
 * updating in-app history depth and synchronously notifying subscribers.
 */
export function navigateToRouteState(state: RouteState, options: NavigateOptions = {}): string {
  const target = getBrowserWindow(options.win);
  const mode = detectRouterMode(target);
  const path = formatRoutePath(state);
  const targetHref = mode === "hash" ? `#${path}` : path;

  if (!target) {
    return targetHref;
  }

  const parts = readLocationParts(target);
  const search = options.preserveSearch ? parts.search : "";

  if (mode === "hash") {
    const nextUrl = `${parts.pathname}${search}${targetHref}`;
    if (parts.hash === targetHref && (!options.preserveSearch || parts.search === search)) {
      return targetHref;
    }
    const currentDepth = readHistoryDepth(target);
    const nextDepth = options.replace ? currentDepth : currentDepth + 1;
    const historyState = buildNextHistoryState(target, nextDepth);
    if (options.replace && typeof target.history?.replaceState === "function") {
      target.history.replaceState(historyState, "", nextUrl);
    } else if (typeof target.history?.pushState === "function") {
      target.history.pushState(historyState, "", nextUrl);
    } else {
      (target.location as { hash: string }).hash = targetHref;
    }
    notifyListeners(target);
    return targetHref;
  }

  const nextUrl = `${path}${search}`;
  const currentUrl = `${parts.pathname}${parts.search}${parts.hash}`;
  if (currentUrl === nextUrl) {
    return targetHref;
  }

  const currentDepth = readHistoryDepth(target);
  const nextDepth = options.replace ? currentDepth : currentDepth + 1;
  const historyState = buildNextHistoryState(target, nextDepth);

  if (options.replace && typeof target.history?.replaceState === "function") {
    target.history.replaceState(historyState, "", nextUrl);
  } else if (typeof target.history?.pushState === "function") {
    target.history.pushState(historyState, "", nextUrl);
  }
  notifyListeners(target);
  return targetHref;
}

/** Navigate to an `AppRoute`, returning the target URL path (or hash on `file:`). */
export function navigateToRoute(route: AppRoute, options: NavigateOptions = {}): string {
  return navigateToRouteState({ kind: "app", tab: route.tab, bookId: route.bookId }, options);
}

/**
 * Go back within the app if an in-app history entry exists; otherwise replace to `fallback`.
 * Avoids kicking users off-site when `window.history.length > 1` comes from an external referrer.
 */
export function navigateBack(fallback: RouteState, options: NavigateOptions = {}): void {
  const target = getBrowserWindow(options.win);
  if (!target) {
    return;
  }
  if (readHistoryDepth(target) > 0 && typeof target.history?.back === "function") {
    target.history.back();
    return;
  }
  navigateToRouteState(fallback, { ...options, replace: true });
}

/** Subscribe to route changes (internal push/replace + `popstate` + `hashchange`). */
export function subscribeRouteChange(
  listener: (route: RouteState) => void,
  win?: RouterWindowLike | undefined,
): () => void {
  const target = getBrowserWindow(win);
  if (!target) {
    return () => {};
  }
  const entry = getWindowCache(target);
  entry.listeners.add(listener);

  const handleBrowserEvent = () => {
    listener(getRouteSnapshot(target));
  };
  target.addEventListener("hashchange", handleBrowserEvent);
  target.addEventListener("popstate", handleBrowserEvent);

  return () => {
    entry.listeners.delete(listener);
    target.removeEventListener("hashchange", handleBrowserEvent);
    target.removeEventListener("popstate", handleBrowserEvent);
  };
}
