import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageFlipOverlay } from "./PageFlipOverlay.js";
import {
  resolveEffectivePageTurnMode,
  resolvePageFlipColumns,
  shouldSkipBoundaryFlip,
} from "./usePageFlipTransition.js";

describe("resolveEffectivePageTurnMode", () => {
  it("returns preferred mode when paginated and reduced motion is off", () => {
    expect(
      resolveEffectivePageTurnMode({
        preferred: "flip",
        layout: "paginated",
        showPagination: true,
        reducedMotion: false,
      }),
    ).toBe("flip");

    expect(
      resolveEffectivePageTurnMode({
        preferred: "slide",
        layout: "paginated",
        showPagination: true,
        reducedMotion: false,
      }),
    ).toBe("slide");

    expect(
      resolveEffectivePageTurnMode({
        preferred: "off",
        layout: undefined,
        showPagination: true,
        reducedMotion: false,
      }),
    ).toBe("off");
  });

  it("forces off for reduced motion, scroll layout, or non-paginated formats", () => {
    expect(
      resolveEffectivePageTurnMode({
        preferred: "flip",
        layout: "paginated",
        showPagination: true,
        reducedMotion: true,
      }),
    ).toBe("off");

    expect(
      resolveEffectivePageTurnMode({
        preferred: "slide",
        layout: "scroll",
        showPagination: true,
        reducedMotion: false,
      }),
    ).toBe("off");

    expect(
      resolveEffectivePageTurnMode({
        preferred: "flip",
        layout: "paginated",
        showPagination: false,
        reducedMotion: false,
      }),
    ).toBe("off");
  });
});

describe("resolvePageFlipColumns", () => {
  it("returns 2 only for wide landscape spreads configured with 2 columns", () => {
    expect(resolvePageFlipColumns(2, 1100, 720)).toBe(2);
    expect(resolvePageFlipColumns(1, 1100, 720)).toBe(1);
    expect(resolvePageFlipColumns(2, 640, 500)).toBe(1);
    expect(resolvePageFlipColumns(2, 768, 1024)).toBe(1);
    expect(resolvePageFlipColumns(2, 0, 0)).toBe(1);
  });
});

describe("shouldSkipBoundaryFlip", () => {
  it("skips phantom flips at start and end boundaries only", () => {
    expect(shouldSkipBoundaryFlip(0, -1)).toBe(true);
    expect(shouldSkipBoundaryFlip(0.0001, -1)).toBe(true);
    expect(shouldSkipBoundaryFlip(0, 1)).toBe(false);
    expect(shouldSkipBoundaryFlip(0.5, -1)).toBe(false);
    expect(shouldSkipBoundaryFlip(0.5, 1)).toBe(false);
    expect(shouldSkipBoundaryFlip(1, 1)).toBe(true);
    expect(shouldSkipBoundaryFlip(0.9999, 1)).toBe(true);
    expect(shouldSkipBoundaryFlip(1, -1)).toBe(false);
    expect(shouldSkipBoundaryFlip(Number.NaN, 1)).toBe(false);
  });
});

describe("PageFlipOverlay SSR rendering", () => {
  it("renders nothing when idle", () => {
    const html = renderToStaticMarkup(
      createElement(PageFlipOverlay, { flipState: null, columns: 2 }),
    );
    expect(html).toBe("");
  });

  it("renders a non-interactive 2-column spine leaf overlay for next/prev flips", () => {
    const nextHtml = renderToStaticMarkup(
      createElement(PageFlipOverlay, {
        flipState: { id: 1, direction: "next" },
        columns: 2,
        isDark: false,
      }),
    );
    expect(nextHtml).toContain('aria-hidden="true"');
    expect(nextHtml).toContain("pointer-events-none");
    expect(nextHtml).toContain('data-direction="next"');
    expect(nextHtml).toContain('data-columns="2"');
    expect(nextHtml).toContain('data-dark="false"');
    expect(nextHtml).toContain("lector-flip-spine");
    expect(nextHtml).toContain("lector-flip-leaf-next-2col");

    const prevHtml = renderToStaticMarkup(
      createElement(PageFlipOverlay, {
        flipState: { id: 2, direction: "prev" },
        columns: 2,
        isDark: true,
      }),
    );
    expect(prevHtml).toContain('data-direction="prev"');
    expect(prevHtml).toContain('data-dark="true"');
    expect(prevHtml).toContain("lector-flip-leaf-prev-2col");
  });

  it("omits the center spine in 1-column mode", () => {
    const html = renderToStaticMarkup(
      createElement(PageFlipOverlay, {
        flipState: { id: 3, direction: "next" },
        columns: 1,
        isDark: false,
      }),
    );
    expect(html).not.toContain("lector-flip-spine");
    expect(html).toContain("lector-flip-leaf-next-1col");
  });
});
