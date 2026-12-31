import { describe, expect, it, vi } from "vitest";
import {
  APP_TABS,
  DEFAULT_ROUTE_STATE,
  DEFAULT_TAB,
  ERROR_ROUTE_CODES,
  LEGAL_ROUTES,
  type RouterWindowLike,
  detectRouterMode,
  formatErrorRouteHash,
  formatErrorRoutePath,
  formatLegalRouteHash,
  formatRouteHash,
  formatRouteHref,
  formatRoutePath,
  getRouteSnapshot,
  getServerRouteSnapshot,
  migrateLegacyHashIfNeeded,
  navigateBack,
  navigateToRoute,
  navigateToRouteState,
  parseErrorRoute,
  parseLegalRoute,
  parseRoute,
  parseRouteState,
  readCurrentRoute,
  sanitizeRequestedPath,
  subscribeRouteChange,
} from "./router.js";

function createMockWindow(
  options: {
    protocol?: string;
    pathname?: string;
    search?: string;
    hash?: string;
    state?: unknown;
    length?: number;
  } = {},
) {
  let protocol = options.protocol ?? "http:";
  let pathname = options.pathname ?? "/";
  let search = options.search ?? "";
  let hash = options.hash ?? "";
  let state: unknown = options.state ?? null;
  let length = options.length ?? 1;

  const listeners: Record<"hashchange" | "popstate", Set<() => void>> = {
    hashchange: new Set(),
    popstate: new Set(),
  };

  const applyUrl = (url?: string | URL | null) => {
    if (typeof url !== "string") {
      return;
    }
    const parsed = new URL(url, `${protocol}//localhost`);
    pathname = parsed.pathname;
    search = parsed.search;
    hash = parsed.hash;
  };

  const pushState = vi.fn((data: unknown, _unused: string, url?: string | URL | null) => {
    state = data;
    length += 1;
    applyUrl(url);
  });

  const replaceState = vi.fn((data: unknown, _unused: string, url?: string | URL | null) => {
    state = data;
    applyUrl(url);
  });

  const back = vi.fn(() => {
    length = Math.max(1, length - 1);
  });

  const win: RouterWindowLike = {
    get location() {
      return { protocol, hash, pathname, search };
    },
    history: {
      get state() {
        return state;
      },
      get length() {
        return length;
      },
      pushState,
      replaceState,
      back,
    },
    addEventListener(type, listener) {
      listeners[type].add(listener);
    },
    removeEventListener(type, listener) {
      listeners[type].delete(listener);
    },
  };

  return {
    win,
    setUrl(next: { protocol?: string; pathname?: string; search?: string; hash?: string }) {
      if (next.protocol !== undefined) protocol = next.protocol;
      if (next.pathname !== undefined) pathname = next.pathname;
      if (next.search !== undefined) search = next.search;
      if (next.hash !== undefined) hash = next.hash;
    },
    setState(next: unknown) {
      state = next;
    },
    dispatch(event: "hashchange" | "popstate") {
      for (const listener of listeners[event]) {
        listener();
      }
    },
    pushState,
    replaceState,
    back,
    listenerCount(event: "hashchange" | "popstate") {
      return listeners[event].size;
    },
  };
}

describe("router", () => {
  it("detects history mode for http/https and hash mode for file://", () => {
    expect(detectRouterMode(createMockWindow({ protocol: "http:" }).win)).toBe("history");
    expect(detectRouterMode(createMockWindow({ protocol: "https:" }).win)).toBe("history");
    expect(detectRouterMode(createMockWindow({ protocol: "file:" }).win)).toBe("hash");
    expect(detectRouterMode(undefined)).toBe("history");
  });

  it("round-trips every valid AppTab through formatRoutePath, formatRouteHash, and parseRoute", () => {
    for (const tab of APP_TABS) {
      const route = { tab, bookId: null };
      const hash = formatRouteHash(route);
      expect(hash).toBe(`#/${tab}`);
      expect(parseRoute(hash)).toEqual(route);

      const path = formatRoutePath({ kind: "app", ...route });
      expect(path).toBe(tab === "home" ? "/" : `/${tab}`);
      expect(parseRouteState(path)).toEqual({ kind: "app", ...route });
    }
  });

  it("round-trips bookId routes including URL-encoded characters", () => {
    const ids = [
      "44444444-4444-4444-8444-444444444444",
      "book with spaces",
      "book:special+chars?x=1",
    ];
    for (const bookId of ids) {
      const hash = formatRouteHash({ tab: "library", bookId });
      expect(hash).toBe(`#/books/${encodeURIComponent(bookId)}`);
      expect(parseRoute(hash)).toEqual({ tab: "library", bookId });

      const path = formatRoutePath({ kind: "app", tab: "library", bookId });
      expect(path).toBe(`/books/${encodeURIComponent(bookId)}`);
      expect(parseRouteState(path)).toEqual({ kind: "app", tab: "library", bookId });
    }
  });

  it("accepts bare paths without leading # as well as trailing slashes", () => {
    expect(parseRoute("/settings")).toEqual({ tab: "settings", bookId: null });
    expect(parseRoute("discover/")).toEqual({ tab: "discover", bookId: null });
    expect(parseRoute("#/books/abc-123/")).toEqual({ tab: "library", bookId: "abc-123" });
  });

  it("falls back safely in parseRoute and resolves empty vs unknown/traversal paths in parseRouteState", () => {
    const fallback = { tab: DEFAULT_TAB, bookId: null };
    const emptyInputs = ["", " ", "#", "#/", "/", null, undefined];

    for (const input of emptyInputs) {
      expect(parseRoute(input)).toEqual(fallback);
      expect(parseRouteState(input)).toEqual(DEFAULT_ROUTE_STATE);
    }

    const unknownInputs: Array<{ input: string; expectedPath: string }> = [
      { input: "#/unknown", expectedPath: "/unknown" },
      { input: "/unknown", expectedPath: "/unknown" },
      { input: "#/books", expectedPath: "/books" },
      { input: "#/books/", expectedPath: "/books/" },
      { input: "#/books/%E0%A4%A", expectedPath: "/books/%E0%A4%A" },
      { input: "#/books/foo%2Fbar", expectedPath: "/books/foo%2Fbar" },
      { input: "#/books/foo/bar", expectedPath: "/books/foo/bar" },
      { input: "/error/999", expectedPath: "/error/999" },
    ];

    for (const { input, expectedPath } of unknownInputs) {
      expect(parseRoute(input)).toEqual(fallback);
      expect(parseRouteState(input)).toEqual({
        kind: "error",
        code: "404",
        requestedPath: expectedPath,
      });
    }

    // Traversal, backslashes, and control characters must never be echoed in requestedPath.
    const unsafeInputs = [
      "#/books/..",
      "#/books/%2e%2e",
      "#/books/foo%5Cbar",
      "#/../../etc/passwd",
      "#/books/id\u0000bad",
    ];

    for (const input of unsafeInputs) {
      expect(parseRoute(input)).toEqual(fallback);
      expect(parseRouteState(input)).toEqual({ kind: "error", code: "404" });
    }

    const overlong = `#/books/${"a".repeat(201)}`;
    expect(parseRoute(overlong)).toEqual(fallback);
    const overlongState = parseRouteState(overlong);
    expect(overlongState.kind).toBe("error");
    if (overlongState.kind === "error") {
      expect(overlongState.code).toBe("404");
      expect(overlongState.requestedPath?.length).toBeLessThanOrEqual(120);
      expect(overlongState.requestedPath?.endsWith("…")).toBe(true);
    }
  });

  it("round-trips error routes, /error/<code> aliases, and sanitizes requested paths", () => {
    expect(ERROR_ROUTE_CODES).toEqual(["401", "403", "404", "500", "503", "offline"]);

    for (const code of ERROR_ROUTE_CODES) {
      expect(formatErrorRoutePath(code)).toBe(`/${code}`);
      expect(formatErrorRouteHash(code)).toBe(`#/${code}`);
      expect(parseErrorRoute(`/${code}`)).toBe(code);
      expect(parseErrorRoute(`#/${code}/`)).toBe(code);
      expect(parseErrorRoute(`/error/${code}`)).toBe(code);
      expect(parseErrorRoute(`#/error/${code}/`)).toBe(code);
      expect(parseRouteState(`/${code}`)).toEqual({ kind: "error", code });
      expect(parseRouteState(`/error/${code}`)).toEqual({ kind: "error", code });
      expect(formatRoutePath({ kind: "error", code })).toBe(`/${code}`);
    }

    expect(parseErrorRoute("")).toBeNull();
    expect(parseErrorRoute("/home")).toBeNull();
    expect(parseErrorRoute("/error/418")).toBeNull();
    expect(parseErrorRoute("/error/404/extra")).toBeNull();
    expect(sanitizeRequestedPath("///foo//bar")).toBe("/foo/bar");
    expect(sanitizeRequestedPath("/../secret")).toBeUndefined();
    expect(sanitizeRequestedPath("/bad\npath")).toBeUndefined();
    expect(sanitizeRequestedPath("   ")).toBeUndefined();
  });

  it("formats hrefs according to runtime mode (pathname on http, hash on file://)", () => {
    const webWin = createMockWindow({ protocol: "https:" }).win;
    const electronWin = createMockWindow({ protocol: "file:" }).win;

    expect(formatRouteHref({ kind: "legal", route: "privacy" }, webWin)).toBe("/privacy");
    expect(formatRouteHref({ kind: "legal", route: "privacy" }, electronWin)).toBe("#/privacy");
    expect(formatRouteHref({ kind: "error", code: "404" }, webWin)).toBe("/404");
    expect(formatRouteHref({ kind: "error", code: "404" }, electronWin)).toBe("#/404");
    expect(formatRouteHref({ kind: "error", code: "offline" }, webWin)).toBe("/offline");
    expect(formatRouteHref({ kind: "app", tab: "home", bookId: null }, webWin)).toBe("/");
    expect(formatRouteHref({ kind: "app", tab: "home", bookId: null }, electronWin)).toBe("#/");
    expect(formatRouteHref({ kind: "app", tab: "library", bookId: "b-1" }, webWin)).toBe(
      "/books/b-1",
    );
    expect(formatRouteHref({ kind: "app", tab: "library", bookId: "b-1" }, electronWin)).toBe(
      "#/books/b-1",
    );
  });

  it("navigates with real pathnames in history mode, skips no-ops, and notifies subscribers synchronously", () => {
    const mock = createMockWindow({ protocol: "http:", pathname: "/settings" });
    const seen: unknown[] = [];
    const unsubscribe = subscribeRouteChange((route) => seen.push(route), mock.win);

    expect(readCurrentRoute(mock.win)).toEqual({ tab: "settings", bookId: null });

    // No-op when already at target pathname
    expect(navigateToRoute({ tab: "settings", bookId: null }, { win: mock.win })).toBe("/settings");
    expect(mock.pushState).not.toHaveBeenCalled();

    // pushState updates pathname + depth and notifies listener immediately
    expect(navigateToRoute({ tab: "library", bookId: "book-1" }, { win: mock.win })).toBe(
      "/books/book-1",
    );
    expect(mock.pushState).toHaveBeenCalledWith({ __lectorNavDepth: 1 }, "", "/books/book-1");
    expect(readCurrentRoute(mock.win)).toEqual({ tab: "library", bookId: "book-1" });
    expect(seen).toEqual([{ kind: "app", tab: "library", bookId: "book-1" }]);

    // replaceState keeps depth unchanged and notifies listener
    expect(
      navigateToRoute({ tab: "library", bookId: null }, { replace: true, win: mock.win }),
    ).toBe("/library");
    expect(mock.replaceState).toHaveBeenCalledWith({ __lectorNavDepth: 1 }, "", "/library");
    expect(seen).toEqual([
      { kind: "app", tab: "library", bookId: "book-1" },
      { kind: "app", tab: "library", bookId: null },
    ]);

    // Canonical home uses "/"
    expect(navigateToRoute({ tab: "home", bookId: null }, { win: mock.win })).toBe("/");
    expect(mock.pushState).toHaveBeenLastCalledWith({ __lectorNavDepth: 2 }, "", "/");

    unsubscribe();
  });

  it("uses hash mode automatically on file:// origins without altering pathname", () => {
    const mock = createMockWindow({
      protocol: "file:",
      pathname: "/app/dist/renderer/index.html",
      hash: "#/settings",
    });

    expect(readCurrentRoute(mock.win)).toEqual({ tab: "settings", bookId: null });
    expect(navigateToRoute({ tab: "library", bookId: "book-1" }, { win: mock.win })).toBe(
      "#/books/book-1",
    );
    expect(mock.pushState).toHaveBeenCalledWith(
      { __lectorNavDepth: 1 },
      "",
      "/app/dist/renderer/index.html#/books/book-1",
    );
    expect(mock.win.location.pathname).toBe("/app/dist/renderer/index.html");
    expect(readCurrentRoute(mock.win)).toEqual({ tab: "library", bookId: "book-1" });
  });

  it("returns referentially stable snapshots for useSyncExternalStore", () => {
    const mock = createMockWindow({ protocol: "http:", pathname: "/library" });
    const first = getRouteSnapshot(mock.win);
    const second = getRouteSnapshot(mock.win);
    expect(first).toBe(second);

    navigateToRouteState({ kind: "legal", route: "privacy" }, { win: mock.win });
    const third = getRouteSnapshot(mock.win);
    expect(third).not.toBe(first);
    expect(third).toEqual({ kind: "legal", route: "privacy" });
    expect(getRouteSnapshot(mock.win)).toBe(third);
    expect(getServerRouteSnapshot()).toBe(DEFAULT_ROUTE_STATE);
  });

  it("migrates legacy #/... hashes on / to clean pathnames while preserving search params and anchors", () => {
    const legacy = createMockWindow({
      protocol: "http:",
      pathname: "/",
      search: "?drive_code=abc&drive_state=xyz",
      hash: "#/drive",
    });
    expect(migrateLegacyHashIfNeeded(legacy.win)).toBe(true);
    expect(legacy.replaceState).toHaveBeenCalledWith(
      { __lectorNavDepth: 0 },
      "",
      "/drive?drive_code=abc&drive_state=xyz",
    );
    expect(legacy.win.location.pathname).toBe("/drive");
    expect(legacy.win.location.hash).toBe("");

    // Legacy unknown hash preserves requested pathname so the 404 screen reflects it.
    const unknown = createMockWindow({
      protocol: "http:",
      pathname: "/",
      hash: "#/missing-shelf",
    });
    expect(migrateLegacyHashIfNeeded(unknown.win)).toBe(true);
    expect(unknown.replaceState).toHaveBeenCalledWith(
      { __lectorNavDepth: 0 },
      "",
      "/missing-shelf",
    );

    // Explicit legacy error alias normalizes to canonical /500.
    const errorAlias = createMockWindow({
      protocol: "http:",
      pathname: "/",
      hash: "#/error/500",
    });
    expect(migrateLegacyHashIfNeeded(errorAlias.win)).toBe(true);
    expect(errorAlias.replaceState).toHaveBeenCalledWith({ __lectorNavDepth: 0 }, "", "/500");

    // Normal in-page fragment anchor must be untouched
    const anchor = createMockWindow({
      protocol: "http:",
      pathname: "/",
      hash: "#lector-book-content",
    });
    expect(migrateLegacyHashIfNeeded(anchor.win)).toBe(false);
    expect(anchor.replaceState).not.toHaveBeenCalled();

    // Electron file:// must never migrate away from hash mode
    const electron = createMockWindow({
      protocol: "file:",
      pathname: "/app/dist/renderer/index.html",
      hash: "#/library",
    });
    expect(migrateLegacyHashIfNeeded(electron.win)).toBe(false);
    expect(electron.replaceState).not.toHaveBeenCalled();
  });

  it("uses history.back() only when in-app depth > 0 and falls back with replaceState otherwise", () => {
    const direct = createMockWindow({ protocol: "http:", pathname: "/privacy", length: 5 });
    navigateBack({ kind: "app", tab: "home", bookId: null }, { win: direct.win });
    expect(direct.back).not.toHaveBeenCalled();
    expect(direct.replaceState).toHaveBeenCalledWith({ __lectorNavDepth: 0 }, "", "/");

    const inApp = createMockWindow({ protocol: "http:", pathname: "/" });
    navigateToRouteState({ kind: "legal", route: "privacy" }, { win: inApp.win });
    navigateBack({ kind: "app", tab: "home", bookId: null }, { win: inApp.win });
    expect(inApp.back).toHaveBeenCalledTimes(1);
  });

  it("handles missing or partial window gracefully in Node/SSR", () => {
    expect(readCurrentRoute(undefined)).toEqual({ tab: DEFAULT_TAB, bookId: null });
    expect(navigateToRoute({ tab: "home", bookId: null }, { win: undefined })).toBe("/");
    const unsubscribe = subscribeRouteChange(() => {}, undefined);
    expect(() => unsubscribe()).not.toThrow();

    const partialWin: RouterWindowLike = {
      location: { hash: "#/privacy" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    expect(getRouteSnapshot(partialWin)).toEqual({ kind: "legal", route: "privacy" });
  });

  it("subscribes to hashchange and popstate and unsubscribes cleanly", () => {
    const mock = createMockWindow({ protocol: "http:", pathname: "/" });
    const seen: unknown[] = [];
    const unsubscribe = subscribeRouteChange((route) => {
      seen.push(route);
    }, mock.win);

    expect(mock.listenerCount("hashchange")).toBe(1);
    expect(mock.listenerCount("popstate")).toBe(1);

    mock.setUrl({ pathname: "/activity" });
    mock.dispatch("popstate");
    mock.setUrl({ pathname: "/books/b-99" });
    mock.dispatch("popstate");

    expect(seen).toEqual([
      { kind: "app", tab: "progress", bookId: null },
      { kind: "app", tab: "library", bookId: "b-99" },
    ]);

    unsubscribe();
    expect(mock.listenerCount("hashchange")).toBe(0);
    expect(mock.listenerCount("popstate")).toBe(0);

    mock.setUrl({ pathname: "/settings" });
    mock.dispatch("popstate");
    expect(seen).toHaveLength(2);
  });

  it("redirects legacy /activity pathname and #/activity hash to /progress", () => {
    const web = createMockWindow({
      protocol: "https:",
      pathname: "/activity",
      search: "?from=old",
    });
    expect(migrateLegacyHashIfNeeded(web.win)).toBe(true);
    expect(web.win.location.pathname).toBe("/progress");
    expect(web.win.location.search).toBe("?from=old");

    const electron = createMockWindow({
      protocol: "file:",
      pathname: "/index.html",
      hash: "#/activity",
    });
    expect(migrateLegacyHashIfNeeded(electron.win)).toBe(true);
    expect(electron.win.location.hash).toBe("#/progress");
  });

  it("round-trips legal routes through formatLegalRouteHash and parseLegalRoute", () => {
    expect(LEGAL_ROUTES).toEqual(["privacy", "terms"]);
    for (const legalRoute of LEGAL_ROUTES) {
      const hash = formatLegalRouteHash(legalRoute);
      expect(hash).toBe(`#/${legalRoute}`);
      expect(parseLegalRoute(hash)).toBe(legalRoute);
      expect(parseLegalRoute(`/${legalRoute}`)).toBe(legalRoute);
      expect(parseLegalRoute(`${legalRoute}/`)).toBe(legalRoute);
    }
  });

  it("returns null from parseLegalRoute for non-legal, empty, or malformed inputs", () => {
    const invalidInputs = [
      "",
      " ",
      "#",
      "#/",
      null,
      undefined,
      "#/home",
      "#/library",
      "#/privacy/extra",
      "#/terms?foo=bar",
      "#/unknown",
      "#/../../etc/passwd",
    ];
    for (const input of invalidInputs) {
      expect(parseLegalRoute(input)).toBeNull();
    }
  });

  it("keeps parseRoute falling back cleanly on legal paths and parses them in parseRouteState", () => {
    expect(parseRoute("/privacy")).toEqual({ tab: DEFAULT_TAB, bookId: null });
    expect(parseRoute("/terms")).toEqual({ tab: DEFAULT_TAB, bookId: null });
    expect(parseRouteState("/privacy")).toEqual({ kind: "legal", route: "privacy" });
    expect(parseRouteState("/terms")).toEqual({ kind: "legal", route: "terms" });
    expect(parseRouteState("/library?foo=bar")).toEqual({
      kind: "app",
      tab: "library",
      bookId: null,
    });
    expect(parseRouteState("/terms?foo=bar")).toEqual({ kind: "legal", route: "terms" });
  });

  it("parses /desktop-auth in history mode, preserves query params in URL, and rejects it in hash mode", () => {
    const query =
      "?redirect_uri=http%3A%2F%2F127.0.0.1%3A4321%2Fcallback&state=abcdefghijklmnop&code_challenge=" +
      "a".repeat(43) +
      "&code_challenge_method=S256";
    const webWin = createMockWindow({
      protocol: "https:",
      pathname: "/desktop-auth",
      search: query,
    });
    expect(getRouteSnapshot(webWin.win)).toEqual({ kind: "desktop-auth" });
    expect(webWin.win.location.search).toBe(query);
    expect(formatRoutePath({ kind: "desktop-auth" })).toBe("/desktop-auth");
    expect(parseRouteState("/desktop-auth")).toEqual({ kind: "desktop-auth" });
    expect(parseRouteState(`/desktop-auth${query}`)).toEqual({ kind: "desktop-auth" });

    // Trailing slash in history mode
    expect(parseRouteState("/desktop-auth/")).toEqual({ kind: "desktop-auth" });

    // Hash mode (Electron file://) must NOT treat #/desktop-auth as desktop-auth handoff route
    const electronWin = createMockWindow({
      protocol: "file:",
      pathname: "/app/dist/renderer/index.html",
      hash: "#/desktop-auth",
    });
    expect(getRouteSnapshot(electronWin.win)).toEqual({
      kind: "error",
      code: "404",
      requestedPath: "/desktop-auth",
    });
  });

  it("parses and formats /signin in both history and hash modes", () => {
    expect(parseRouteState("/signin")).toEqual({ kind: "signin" });
    expect(parseRouteState("/signin/")).toEqual({ kind: "signin" });
    expect(parseRouteState("#/signin", "hash")).toEqual({ kind: "signin" });
    expect(formatRoutePath({ kind: "signin" })).toBe("/signin");

    const webWin = createMockWindow({ protocol: "https:", pathname: "/signin" });
    expect(getRouteSnapshot(webWin.win)).toEqual({ kind: "signin" });
    expect(formatRouteHref({ kind: "signin" }, webWin.win)).toBe("/signin");

    const hashWin = createMockWindow({
      protocol: "file:",
      pathname: "/app/dist/renderer/index.html",
      hash: "#/signin",
    });
    expect(getRouteSnapshot(hashWin.win)).toEqual({ kind: "signin" });
    expect(formatRouteHref({ kind: "signin" }, hashWin.win)).toBe("#/signin");
  });
});
