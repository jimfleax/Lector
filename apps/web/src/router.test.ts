import { describe, expect, it, vi } from "vitest";
import {
  APP_TABS,
  DEFAULT_TAB,
  LEGAL_ROUTES,
  type RouterWindowLike,
  formatLegalRouteHash,
  formatRouteHash,
  navigateToRoute,
  parseLegalRoute,
  parseRoute,
  readCurrentRoute,
  subscribeRouteChange,
} from "./router.js";

function createMockWindow(
  initialHash = "",
  pathname = "/",
  search = "",
): {
  win: RouterWindowLike;
  setHash: (hash: string) => void;
  dispatch: (event: "hashchange" | "popstate") => void;
  pushState: ReturnType<typeof vi.fn>;
  replaceState: ReturnType<typeof vi.fn>;
  listenerCount: (event: "hashchange" | "popstate") => number;
} {
  let hash = initialHash;
  const listeners: Record<"hashchange" | "popstate", Set<() => void>> = {
    hashchange: new Set(),
    popstate: new Set(),
  };

  const pushState = vi.fn((_data: unknown, _unused: string, url?: string | URL | null) => {
    if (typeof url === "string") {
      const idx = url.indexOf("#");
      hash = idx >= 0 ? url.slice(idx) : "";
    }
  });
  const replaceState = vi.fn((_data: unknown, _unused: string, url?: string | URL | null) => {
    if (typeof url === "string") {
      const idx = url.indexOf("#");
      hash = idx >= 0 ? url.slice(idx) : "";
    }
  });

  const win: RouterWindowLike = {
    get location() {
      return { hash, pathname, search };
    },
    history: {
      pushState,
      replaceState,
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
    setHash(nextHash: string) {
      hash = nextHash;
    },
    dispatch(event) {
      for (const listener of listeners[event]) {
        listener();
      }
    },
    pushState,
    replaceState,
    listenerCount(event) {
      return listeners[event].size;
    },
  };
}

describe("router", () => {
  it("round-trips every valid AppTab through formatRouteHash and parseRoute", () => {
    for (const tab of APP_TABS) {
      const route = { tab, bookId: null };
      const hash = formatRouteHash(route);
      expect(hash).toBe(`#/${tab}`);
      expect(parseRoute(hash)).toEqual(route);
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
    }
  });

  it("accepts bare paths without leading # as well as trailing slashes", () => {
    expect(parseRoute("/settings")).toEqual({ tab: "settings", bookId: null });
    expect(parseRoute("discover/")).toEqual({ tab: "discover", bookId: null });
    expect(parseRoute("#/books/abc-123/")).toEqual({ tab: "library", bookId: "abc-123" });
  });

  it("falls back safely to default route for empty, unknown, malformed, and traversal inputs", () => {
    const fallback = { tab: DEFAULT_TAB, bookId: null };
    const invalidInputs = [
      "",
      " ",
      "#",
      "#/",
      null,
      undefined,
      "#/unknown",
      "#/books",
      "#/books/",
      "#/books/%E0%A4%A",
      "#/books/..",
      "#/books/%2e%2e",
      "#/books/foo%2Fbar",
      "#/books/foo%5Cbar",
      "#/books/foo/bar",
      "#/../../etc/passwd",
      "#/books/id\u0000bad",
      `#/books/${"a".repeat(201)}`,
    ];

    for (const input of invalidInputs) {
      expect(parseRoute(input)).toEqual(fallback);
    }
  });

  it("respects custom defaultTab fallback", () => {
    expect(parseRoute("#/nope", "home")).toEqual({ tab: "home", bookId: null });
  });

  it("reads and navigates routes safely with mock window and handles replace/no-op", () => {
    const mock = createMockWindow("#/settings", "/app", "?foo=bar");
    expect(readCurrentRoute(mock.win)).toEqual({ tab: "settings", bookId: null });

    // No-op when already at target hash
    expect(navigateToRoute({ tab: "settings", bookId: null }, { win: mock.win })).toBe(
      "#/settings",
    );
    expect(mock.pushState).not.toHaveBeenCalled();

    // pushState by default
    expect(navigateToRoute({ tab: "library", bookId: "book-1" }, { win: mock.win })).toBe(
      "#/books/book-1",
    );
    expect(mock.pushState).toHaveBeenCalledWith(null, "", "/app?foo=bar#/books/book-1");
    expect(readCurrentRoute(mock.win)).toEqual({ tab: "library", bookId: "book-1" });

    // replaceState when replace: true
    expect(
      navigateToRoute({ tab: "library", bookId: null }, { replace: true, win: mock.win }),
    ).toBe("#/library");
    expect(mock.replaceState).toHaveBeenCalledWith(null, "", "/app?foo=bar#/library");
  });

  it("handles missing window gracefully in Node/SSR", () => {
    expect(readCurrentRoute(undefined)).toEqual({ tab: DEFAULT_TAB, bookId: null });
    expect(navigateToRoute({ tab: "home", bookId: null }, { win: undefined })).toBe("#/home");
    const unsubscribe = subscribeRouteChange(() => {}, undefined);
    expect(() => unsubscribe()).not.toThrow();
  });

  it("subscribes to hashchange and popstate and unsubscribes cleanly", () => {
    const mock = createMockWindow("#/home");
    const seen: unknown[] = [];
    const unsubscribe = subscribeRouteChange((route) => {
      seen.push(route);
    }, mock.win);

    expect(mock.listenerCount("hashchange")).toBe(1);
    expect(mock.listenerCount("popstate")).toBe(1);

    mock.setHash("#/activity");
    mock.dispatch("hashchange");
    mock.setHash("#/books/b-99");
    mock.dispatch("popstate");

    expect(seen).toEqual([
      { tab: "activity", bookId: null },
      { tab: "library", bookId: "b-99" },
    ]);

    unsubscribe();
    expect(mock.listenerCount("hashchange")).toBe(0);
    expect(mock.listenerCount("popstate")).toBe(0);

    mock.setHash("#/settings");
    mock.dispatch("hashchange");
    expect(seen).toHaveLength(2);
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

  it("keeps parseRoute falling back cleanly on legal hashes", () => {
    expect(parseRoute("#/privacy")).toEqual({ tab: DEFAULT_TAB, bookId: null });
    expect(parseRoute("#/terms")).toEqual({ tab: DEFAULT_TAB, bookId: null });
  });
});
