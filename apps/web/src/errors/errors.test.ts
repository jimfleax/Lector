import { type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../components/ErrorBoundary.js";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { ERROR_ROUTE_CODES } from "../router.js";
import {
  BookNotFoundView,
  ErrorPageView,
  ForbiddenPage,
  NotFoundPage,
  OfflinePage,
  ServerErrorPage,
  ServiceUnavailablePage,
  UnauthorizedPage,
  errorRouteFromStatus,
} from "./index.js";

const FORBIDDEN_LABELS = [/\balpha\b/i, /\bnon-commercial\b/i, /\bindia-only\b/i, /\b18\+/i];

function renderWithContext(element: ReactNode): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, element));
}

describe("error pages", () => {
  it("maps HTTP statuses to Lector error route codes", () => {
    expect(errorRouteFromStatus(401)).toBe("401");
    expect(errorRouteFromStatus(403)).toBe("403");
    expect(errorRouteFromStatus(404)).toBe("404");
    expect(errorRouteFromStatus(500)).toBe("500");
    expect(errorRouteFromStatus(502)).toBe("503");
    expect(errorRouteFromStatus(503)).toBe("503");
    expect(errorRouteFromStatus(504)).toBe("503");
    expect(errorRouteFromStatus(520)).toBe("500");
  });

  it("renders every ErrorRouteCode via ErrorPageView with Neo-Swiss tokens and zero forbidden copy", () => {
    for (const code of ERROR_ROUTE_CODES) {
      const html = renderWithContext(createElement(ErrorPageView, { code }));
      expect(html).toContain("Lector");
      expect(html).toContain("font-display");
      expect(html).toContain("tabular-nums");
      expect(html).toContain('data-slot="reveal"');
      expect(html).toContain('data-slot="separator"');
      expect(html).toContain('href="/privacy"');
      expect(html).toContain('href="/terms"');
      expect(html).not.toContain("<img");
      expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);

      for (const pattern of FORBIDDEN_LABELS) {
        expect(html).not.toMatch(pattern);
      }
    }
  });

  it("renders contextual recovery links on NotFoundPage and escapes requestedPath safely", () => {
    const signedOutHtml = renderWithContext(
      createElement(NotFoundPage, {
        isAuthenticated: false,
        requestedPath: "/<script>alert(1)</script>",
      }),
    );
    expect(signedOutHtml).toContain("This page isn’t on the shelf");
    expect(signedOutHtml).toContain("Sign in");
    expect(signedOutHtml).toContain("Privacy Policy");
    expect(signedOutHtml).toContain("Terms of Service");
    expect(signedOutHtml).not.toContain("<script>");
    expect(signedOutHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");

    const signedInHtml = renderWithContext(
      createElement(NotFoundPage, {
        isAuthenticated: true,
        requestedPath: "/missing-page",
      }),
    );
    expect(signedInHtml).toContain("Library");
    expect(signedInHtml).toContain("Discover");
    expect(signedInHtml).toContain("Settings");
    expect(signedInHtml).toContain("/missing-page");
  });

  it("renders specialized error views with appropriate roles and recovery actions", () => {
    const err401 = renderWithContext(createElement(UnauthorizedPage));
    expect(err401).toContain('role="alert"');
    expect(err401).toContain("Your reading session ended");
    expect(err401).toContain("Sign in");

    const err403 = renderWithContext(
      createElement(ForbiddenPage, { isAuthenticated: true, onSignOut: vi.fn() }),
    );
    expect(err403).toContain('role="alert"');
    expect(err403).toContain("This shelf is closed");
    expect(err403).toContain("Sign out");

    const err500 = renderWithContext(createElement(ServerErrorPage));
    expect(err500).toContain('role="alert"');
    expect(err500).toContain("Something went awry");
    expect(err500).toContain("Try again");

    const err503 = renderWithContext(
      createElement(ServiceUnavailablePage, { isAuthenticated: true }),
    );
    expect(err503).toContain('role="alert"');
    expect(err503).toContain("Taking a brief pause");
    expect(err503).toContain("Open library");

    const offline = renderWithContext(createElement(OfflinePage, { isAuthenticated: true }));
    expect(offline).toContain('role="status"');
    expect(offline).toContain("You appear to be offline");
    expect(offline).toContain("Check connection");
    expect(offline).toContain("Open library");
  });

  it("renders embedded BookNotFoundView cleanly inside workspace", () => {
    const html = renderWithContext(
      createElement(BookNotFoundView, {
        bookId: "missing-book-123",
        onBackToLibrary: vi.fn(),
        onDiscover: vi.fn(),
        onGoHome: vi.fn(),
      }),
    );
    expect(html).toContain("Book not found");
    expect(html).toContain("missing-book-123");
    expect(html).toContain("Back to library");
    expect(html).toContain("Discover books");
    expect(html).toContain("bg-[var(--surface-soft)]");
    expect(html).not.toContain("min-h-svh");
  });

  it("renders ErrorBoundary fallback using ErrorPageLayout in embedded and standalone modes", () => {
    const embedded = new ErrorBoundary({
      children: null,
      variant: "embedded",
      onGoHome: vi.fn(),
    });
    embedded.state = { hasError: true };
    const embeddedHtml = renderWithContext(embedded.render());
    expect(embeddedHtml).toContain('role="alert"');
    expect(embeddedHtml).not.toContain("500");
    expect(embeddedHtml).toContain("Something went awry");
    expect(embeddedHtml).toContain("Try again");
    expect(embeddedHtml).toContain("Go home");
    expect(embeddedHtml).not.toContain("min-h-svh");

    const standalone = new ErrorBoundary({
      children: null,
      variant: "standalone",
      title: "Lector hit an unexpected error",
      onGoHome: vi.fn(),
    });
    standalone.state = { hasError: true };
    const standaloneHtml = renderWithContext(standalone.render());
    expect(standaloneHtml).toContain("min-h-[var(--app-viewport-h,100dvh)]");
    expect(standaloneHtml).toContain("Lector hit an unexpected error");
    expect(standaloneHtml).toContain("Lector");
  });
});
