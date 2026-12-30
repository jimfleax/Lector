import { type ReactElement, type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

let capturedOverlayOnClick: (() => void) | undefined;
let capturedPopoverProps: Record<string, unknown> | undefined;

vi.mock("@radix-ui/react-dialog", () => ({
  Root: ({ open, children }: { open?: boolean; children: ReactNode }) =>
    createElement(
      "div",
      { "data-mock-dialog": "root", "data-state": open ? "open" : "closed" },
      children,
    ),
  Trigger: ({
    children,
    asChild: _asChild,
    ...rest
  }: { children: ReactNode; asChild?: boolean } & Record<string, unknown>) =>
    createElement("span", { "data-mock-dialog": "trigger", ...rest }, children),
  Portal: ({ children }: { children: ReactNode }) =>
    createElement("div", { "data-mock-dialog": "portal" }, children),
  Overlay: ({
    onClick,
    ...rest
  }: {
    onClick?: () => void;
  } & Record<string, unknown>) => {
    capturedOverlayOnClick = onClick;
    return createElement("div", { "data-mock-dialog": "overlay", ...rest });
  },
  Content: ({ children, ...rest }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("div", { "data-mock-dialog": "content", ...rest }, children),
  Title: ({ children, ...rest }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("h2", { "data-mock-dialog": "title", ...rest }, children),
}));

vi.mock("@/components/ui/popover.js", () => ({
  Popover: ({ open, children }: { open?: boolean; children: ReactNode }) =>
    createElement(
      "div",
      { "data-mock-popover": "root", "data-state": open ? "open" : "closed" },
      children,
    ),
  PopoverTrigger: ({ children }: { children: ReactElement }) =>
    createElement("span", { "data-mock-popover": "trigger" }, children),
  PopoverContent: ({
    children,
    align,
    sideOffset,
    ...rest
  }: { children: ReactNode; align?: string; sideOffset?: number } & Record<string, unknown>) => {
    capturedPopoverProps = { align, sideOffset, ...rest };
    return createElement("div", { "data-mock-popover": "content", ...rest }, children);
  },
}));

import {
  MOBILE_READER_SHEET_MEDIA_QUERY,
  RESPONSIVE_READER_SHEET_CONTENT_CLASS,
  ResponsiveReaderPopover,
  isMobileReaderViewport,
} from "./ResponsiveReaderPopover.js";

describe("ResponsiveReaderPopover viewport detection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    capturedOverlayOnClick = undefined;
    capturedPopoverProps = undefined;
  });

  it("uses the 767px max-width media query", () => {
    expect(MOBILE_READER_SHEET_MEDIA_QUERY).toBe("(max-width: 767px)");
  });

  it("is SSR-safe and returns false when window or matchMedia is absent", () => {
    vi.stubGlobal("window", undefined);
    expect(isMobileReaderViewport()).toBe(false);

    vi.stubGlobal("window", {});
    expect(isMobileReaderViewport()).toBe(false);
  });

  it("reads matchMedia matches accurately for mobile and desktop viewports", () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query === MOBILE_READER_SHEET_MEDIA_QUERY,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal("window", { matchMedia });
    expect(isMobileReaderViewport()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith("(max-width: 767px)");

    matchMedia.mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    expect(isMobileReaderViewport()).toBe(false);
  });
});

describe("ResponsiveReaderPopover rendering", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    capturedOverlayOnClick = undefined;
    capturedPopoverProps = undefined;
  });

  it("renders bottom sheet with full width, 60dvh max height, bottom-0, drag pill, and scrollable body on mobile", () => {
    vi.stubGlobal("window", {
      matchMedia: vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    const onOpenChange = vi.fn();
    const html = renderToStaticMarkup(
      createElement(
        ResponsiveReaderPopover,
        {
          title: "Display settings",
          open: true,
          onOpenChange,
          dataReaderTheme: "warm-paper",
          trigger: createElement("button", { type: "button" }, "Aa"),
        },
        createElement("div", null, "Sheet body content"),
      ),
    );

    expect(html).toContain('data-slot="reader-bottom-sheet-overlay"');
    expect(html).toContain('data-slot="reader-bottom-sheet-content"');
    expect(html).toContain('data-slot="reader-bottom-sheet-body"');
    expect(html).toContain('data-reader-theme="warm-paper"');
    expect(html).toContain('aria-label="Display settings"');
    expect(html).toContain("Sheet body content");
    expect(html).toContain("inset-x-0");
    expect(html).toContain("bottom-0");
    expect(html).toContain("w-full");
    expect(html).toContain("h-auto");
    expect(html).toContain("max-h-[60dvh]");
    expect(html).toContain("rounded-t-2xl");
    expect(html).toContain("overflow-y-auto");
    expect(html).toContain("slide-in-from-bottom");
    expect(html).toContain("slide-out-to-bottom");
    expect(RESPONSIVE_READER_SHEET_CONTENT_CLASS).toContain("max-h-[60dvh]");
    // Tapping outside (backdrop overlay) immediately calls onOpenChange(false)
    expect(capturedOverlayOnClick).toBeDefined();
    capturedOverlayOnClick?.();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders a visible sheet title when showTitle is true", () => {
    const html = renderToStaticMarkup(
      createElement(
        ResponsiveReaderPopover,
        {
          title: "Reader fonts",
          showTitle: true,
          mode: "sheet",
          open: true,
          trigger: createElement("button", { type: "button" }, "Font"),
        },
        createElement("div", null, "Font list"),
      ),
    );

    expect(html).toContain("Reader fonts");
    expect(html).not.toContain('class="sr-only">Reader fonts');
    expect(html).toContain('data-slot="reader-bottom-sheet-content"');
  });

  it("falls back to floating desktop popover when viewport is >= 768px", () => {
    vi.stubGlobal("window", {
      matchMedia: vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    const html = renderToStaticMarkup(
      createElement(
        ResponsiveReaderPopover,
        {
          title: "Display settings",
          open: true,
          align: "end",
          sideOffset: 10,
          dataReaderTheme: "matte-charcoal",
          trigger: createElement("button", { type: "button" }, "Aa"),
        },
        createElement("div", null, "Popover body content"),
      ),
    );

    expect(html).toContain('data-mock-popover="content"');
    expect(html).not.toContain('data-slot="reader-bottom-sheet-content"');
    expect(html).toContain("Popover body content");
    expect(capturedPopoverProps?.align).toBe("end");
    expect(capturedPopoverProps?.sideOffset).toBe(10);
    expect(capturedPopoverProps?.["data-reader-theme"]).toBe("matte-charcoal");
  });
});
