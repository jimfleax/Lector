import { epubCapabilities } from "@lector/reader-epub";
import { pdfCapabilities } from "@lector/reader-pdf";
import { createElement } from "react";
import { renderToStaticMarkup as rawRenderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../components/ui/tooltip.js";
const renderToStaticMarkup = (node: Parameters<typeof rawRenderToStaticMarkup>[0]) =>
  rawRenderToStaticMarkup(createElement(TooltipProvider, null, node));
import { describe, expect, it, vi } from "vitest";
import { PortalContainerProvider, usePortalContainer } from "../components/ui/portal-container.js";
import { ReaderBottomBar } from "./ReaderBottomBar.js";
import { ReaderDisplayPanelBody, ReaderDisplayPopover } from "./ReaderDisplayPopover.js";
import { ReaderShortcutsDialog, ReaderShortcutsList } from "./ReaderShortcutsDialog.js";
import { ReaderTopBar } from "./ReaderTopBar.js";
import { resolveFullscreenPortalContainer } from "./useFullscreen.js";
import {
  READER_THEMES,
  READER_THEME_IDS,
  getReaderThemeCssVars,
  resolveReaderTheme,
} from "./reader-themes.js";
import {
  DEFAULT_EDGE_TAP_THRESHOLD,
  DEFAULT_PROGRESS_DISPLAY_METRIC,
  DEFAULT_READER_COLUMN_COUNT,
  DEFAULT_READER_PIN_PREFS,
  PROGRESS_METRIC_STORAGE_KEY,
  READER_COLUMN_COUNT_STORAGE_KEY,
  READER_EDGE_TAP_THRESHOLD_STORAGE_KEY,
  READER_MODE_PREFS_STORAGE_KEY,
  READER_THEME_STORAGE_KEY,
  readStoredColumnCount,
  readStoredEdgeTapThreshold,
  readStoredPinPrefs,
  readStoredProgressMetric,
  readStoredTheme,
  writeStoredColumnCount,
  writeStoredEdgeTapThreshold,
  writeStoredPinPrefs,
  writeStoredProgressMetric,
  writeStoredTheme,
} from "./useReaderPreferences.js";
import { READER_SHORTCUT_SPECS, classifyReaderKeyEvent } from "./useReaderShortcuts.js";

describe("reader-themes", () => {
  it("exposes all 6 canonical themes and maps CSS variables cleanly", () => {
    expect(READER_THEME_IDS).toEqual([
      "warm-paper",
      "crisp-daylight",
      "sepia-paper",
      "soft-sage",
      "matte-charcoal",
      "night-amber",
    ]);

    for (const id of READER_THEME_IDS) {
      const palette = READER_THEMES[id];
      const vars = getReaderThemeCssVars(id);
      expect(vars["--reader-canvas"]).toBe(palette.canvas);
      expect(vars["--reader-ink"]).toBe(palette.ink);
      expect(vars["--reader-surface"]).toBe(palette.surface);
      expect(vars["--reader-muted"]).toBe(palette.muted);
      expect(vars["--reader-accent"]).toBe(palette.accent);
      expect(vars["--reader-accent-soft"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.(14|2)\)$/);
      expect(vars["--reader-accent-ring"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.(3|42)\)$/);
      expect(vars["--reader-border"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.1[26]\)$/);
    }
  });

  it("resolves system theme according to prefersDark", () => {
    expect(resolveReaderTheme("system", false).id).toBe("warm-paper");
    expect(resolveReaderTheme("system", true).id).toBe("matte-charcoal");
    expect(getReaderThemeCssVars("system", true)["--reader-canvas"]).toBe(
      READER_THEMES["matte-charcoal"].canvas,
    );
  });
});

describe("useReaderPreferences storage helpers", () => {
  it("persists and recovers pin prefs and theme safely", () => {
    const map = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (key) => map.get(key) ?? null,
      key: (index) => Array.from(map.keys())[index] ?? null,
      removeItem: (key) => {
        map.delete(key);
      },
      setItem: (key, value) => {
        map.set(key, value);
      },
    };

    expect(readStoredPinPrefs(storage)).toEqual(DEFAULT_READER_PIN_PREFS);
    expect(readStoredTheme(false, storage)).toBe("warm-paper");
    expect(readStoredTheme(true, storage)).toBe("matte-charcoal");

    writeStoredPinPrefs({ pinTopBar: true, pinBottomBar: false, pinQuickActions: true }, storage);
    expect(map.get(READER_MODE_PREFS_STORAGE_KEY)).toBe(
      JSON.stringify({ pinTopBar: true, pinBottomBar: false, pinQuickActions: true }),
    );
    expect(readStoredPinPrefs(storage)).toEqual({
      pinTopBar: true,
      pinBottomBar: false,
      pinQuickActions: true,
    });

    writeStoredTheme("night-amber", storage);
    expect(map.get(READER_THEME_STORAGE_KEY)).toBe("night-amber");
    expect(readStoredTheme(false, storage)).toBe("night-amber");

    expect(readStoredColumnCount(storage)).toBe(DEFAULT_READER_COLUMN_COUNT);
    writeStoredColumnCount(1, storage);
    expect(map.get(READER_COLUMN_COUNT_STORAGE_KEY)).toBe("1");
    expect(readStoredColumnCount(storage)).toBe(1);
    map.set(READER_COLUMN_COUNT_STORAGE_KEY, "invalid");
    expect(readStoredColumnCount(storage)).toBe(DEFAULT_READER_COLUMN_COUNT);

    expect(readStoredProgressMetric(storage)).toBe(DEFAULT_PROGRESS_DISPLAY_METRIC);
    writeStoredProgressMetric("location", storage);
    expect(map.get(PROGRESS_METRIC_STORAGE_KEY)).toBe("location");
    expect(readStoredProgressMetric(storage)).toBe("location");
    writeStoredProgressMetric("time-left-in-chapter", storage);
    expect(readStoredProgressMetric(storage)).toBe("time-left-in-chapter");
    map.set(PROGRESS_METRIC_STORAGE_KEY, "unknown-metric");
    expect(readStoredProgressMetric(storage)).toBe(DEFAULT_PROGRESS_DISPLAY_METRIC);

    expect(readStoredEdgeTapThreshold(storage)).toBe(DEFAULT_EDGE_TAP_THRESHOLD);
    writeStoredEdgeTapThreshold("wide", storage);
    expect(map.get(READER_EDGE_TAP_THRESHOLD_STORAGE_KEY)).toBe("wide");
    expect(readStoredEdgeTapThreshold(storage)).toBe("wide");
    writeStoredEdgeTapThreshold("narrow", storage);
    expect(readStoredEdgeTapThreshold(storage)).toBe("narrow");
    map.set(READER_EDGE_TAP_THRESHOLD_STORAGE_KEY, "invalid-threshold");
    expect(readStoredEdgeTapThreshold(storage)).toBe(DEFAULT_EDGE_TAP_THRESHOLD);
  });

  it("falls back cleanly when storage throws", () => {
    const brokenStorage: Storage = {
      length: 0,
      clear: () => {
        throw new Error("denied");
      },
      getItem: () => {
        throw new Error("denied");
      },
      key: () => null,
      removeItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };

    expect(readStoredPinPrefs(brokenStorage)).toEqual(DEFAULT_READER_PIN_PREFS);
    expect(readStoredTheme(true, brokenStorage)).toBe("matte-charcoal");
    expect(readStoredColumnCount(brokenStorage)).toBe(DEFAULT_READER_COLUMN_COUNT);
    expect(readStoredEdgeTapThreshold(brokenStorage)).toBe(DEFAULT_EDGE_TAP_THRESHOLD);
    expect(() => writeStoredPinPrefs(DEFAULT_READER_PIN_PREFS, brokenStorage)).not.toThrow();
    expect(() => writeStoredTheme("soft-sage", brokenStorage)).not.toThrow();
    expect(() => writeStoredColumnCount(1, brokenStorage)).not.toThrow();
    expect(() => writeStoredEdgeTapThreshold("wide", brokenStorage)).not.toThrow();
  });
});

describe("classifyReaderKeyEvent", () => {
  it("maps navigation and reader action keys", () => {
    expect(classifyReaderKeyEvent({ key: "ArrowRight" })).toBe("next-page");
    expect(classifyReaderKeyEvent({ key: "PageDown" })).toBe("next-page");
    expect(classifyReaderKeyEvent({ key: " " })).toBe("next-page");
    expect(classifyReaderKeyEvent({ key: "ArrowLeft" })).toBe("prev-page");
    expect(classifyReaderKeyEvent({ key: "PageUp" })).toBe("prev-page");
    expect(classifyReaderKeyEvent({ key: " ", shiftKey: true })).toBe("prev-page");
    expect(classifyReaderKeyEvent({ key: "Home" })).toBe("go-start");
    expect(classifyReaderKeyEvent({ key: "End" })).toBe("go-end");
    expect(classifyReaderKeyEvent({ key: "r" })).toBe("toggle-reader-mode");
    expect(classifyReaderKeyEvent({ key: "R" })).toBe("toggle-reader-mode");
    expect(classifyReaderKeyEvent({ key: "f" })).toBe("toggle-fullscreen");
    expect(classifyReaderKeyEvent({ key: "F" })).toBe("toggle-fullscreen");
    expect(classifyReaderKeyEvent({ key: "t" })).toBe("toggle-toc");
    expect(classifyReaderKeyEvent({ key: "a" })).toBe("toggle-annotations");
    expect(classifyReaderKeyEvent({ key: "l" })).toBe("toggle-read-aloud");
    expect(classifyReaderKeyEvent({ key: "L" })).toBe("toggle-read-aloud");
    expect(classifyReaderKeyEvent({ key: "b" })).toBe("bookmark");
    expect(classifyReaderKeyEvent({ key: "[" })).toBe("decrease-font-size");
    expect(classifyReaderKeyEvent({ key: "]" })).toBe("increase-font-size");
    expect(classifyReaderKeyEvent({ key: "?" })).toBe("toggle-shortcuts");
    expect(classifyReaderKeyEvent({ key: "Escape" })).toBe("escape");
  });

  it("ignores editable elements and modifier combos", () => {
    expect(classifyReaderKeyEvent({ key: "ArrowRight", target: { tagName: "INPUT" } })).toBeNull();
    expect(classifyReaderKeyEvent({ key: " ", target: { tagName: "TEXTAREA" } })).toBeNull();
    expect(classifyReaderKeyEvent({ key: "r", target: { tagName: "SELECT" } })).toBeNull();
    expect(
      classifyReaderKeyEvent({
        key: "t",
        target: {
          tagName: "DIV",
          getAttribute: (name) => (name === "contenteditable" ? "true" : null),
        },
      }),
    ).toBeNull();
    expect(classifyReaderKeyEvent({ key: "ArrowRight", ctrlKey: true })).toBeNull();
    expect(classifyReaderKeyEvent({ key: "f", metaKey: true })).toBeNull();
    expect(classifyReaderKeyEvent({ key: "b", altKey: true })).toBeNull();
    expect(classifyReaderKeyEvent({ key: " ", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(classifyReaderKeyEvent({ key: "ArrowRight", defaultPrevented: true })).toBeNull();
    expect(classifyReaderKeyEvent({ key: "ArrowRight", isComposing: true })).toBeNull();
  });
});

describe("reader chrome SSR rendering", () => {
  it("renders ReaderTopBar with title, slots, and fullscreen gating", () => {
    const htmlSupported = renderToStaticMarkup(
      createElement(ReaderTopBar, {
        title: "The Discovery of India",
        onBack: vi.fn(),
        showToc: true,
        tocOpen: false,
        onToggleToc: vi.fn(),
        displayPopover: createElement("button", { type: "button" }, "Aa"),
        fontPopover: createElement("button", { type: "button" }, "Font"),
        annotationsOpen: true,
        onToggleAnnotations: vi.fn(),
        ttsActive: true,
        onToggleReadAloud: vi.fn(),
        bookmarked: true,
        onBookmark: vi.fn(),
        readerMode: true,
        onToggleReaderMode: vi.fn(),
        isFullscreen: false,
        fullscreenSupported: true,
        onToggleFullscreen: vi.fn(),
        moreMenu: createElement("button", { type: "button" }, "More"),
      }),
    );

    expect(htmlSupported).toContain("Back to library");
    expect(htmlSupported).toContain("The Discovery of India");
    expect(htmlSupported).toContain("font-display");
    expect(htmlSupported).toContain('aria-label="Table of contents"');
    expect(htmlSupported).toContain('aria-label="Annotations"');
    expect(htmlSupported).toContain('aria-label="Read aloud"');
    expect(htmlSupported).toContain('aria-label="Bookmark"');
    expect(htmlSupported).toContain('aria-label="Reader Mode"');
    expect(htmlSupported).toContain('aria-pressed="true"');
    expect(htmlSupported).toContain('aria-label="Fullscreen"');
    expect(htmlSupported).toContain("Font");
    expect(htmlSupported).toContain("More");

    const htmlUnsupported = renderToStaticMarkup(
      createElement(ReaderTopBar, {
        title: "Untitled",
        onBack: vi.fn(),
        fullscreenSupported: false,
        onToggleFullscreen: vi.fn(),
      }),
    );
    expect(htmlUnsupported).not.toContain('aria-label="Fullscreen"');
  });

  it("renders ReaderTopBar compactMode with back, TOC, personalization, and exit button only", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderTopBar, {
        title: "The Discovery of India",
        onBack: vi.fn(),
        showToc: true,
        tocOpen: false,
        onToggleToc: vi.fn(),
        displayPopover: createElement("button", { type: "button" }, "Aa"),
        fontPopover: createElement("button", { type: "button" }, "Font"),
        onToggleLookup: vi.fn(),
        onToggleAnnotations: vi.fn(),
        onToggleReadAloud: vi.fn(),
        onBookmark: vi.fn(),
        readerMode: true,
        compactMode: true,
        onExitReaderMode: vi.fn(),
        fullscreenSupported: true,
        onToggleFullscreen: vi.fn(),
        moreMenu: createElement("button", { type: "button" }, "More"),
      }),
    );

    expect(html).toContain('data-compact="true"');
    expect(html).toContain('aria-label="Back to library"');
    expect(html).toContain('aria-label="Table of contents"');
    expect(html).toContain("Aa");
    expect(html).toContain("Font");
    expect(html).toContain('aria-label="Exit Reader Mode"');
    expect(html).not.toContain('aria-label="Lookup"');
    expect(html).not.toContain('aria-label="Annotations"');
    expect(html).not.toContain('aria-label="Read aloud"');
    expect(html).not.toContain('aria-label="Bookmark"');
    expect(html).not.toContain('aria-label="Fullscreen"');
    expect(html).not.toContain("More");
  });

  it("renders ReaderBottomBar Exit Reader Mode button and icon-only screen awake indicator", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.5,
        screenAwakeNotice: "low-battery",
        onOpenScreenSettings: vi.fn(),
        onExitReaderMode: vi.fn(),
      }),
    );

    expect(html).toContain('aria-label="Exit Reader Mode"');
    expect(html).toContain('data-slot="reader-screen-awake-indicator"');
    expect(html).not.toContain(">Battery saver<");
    expect(html).toContain("Battery saver:");
  });

  it("renders ReaderBottomBar with pagination, live percentage, and shortcuts button", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.426,
        chapterLabel: "Chapter IV — The Quest",
        showPagination: true,
        onPrevPage: vi.fn(),
        onNextPage: vi.fn(),
        onSeekProgress: vi.fn(),
        onOpenShortcuts: vi.fn(),
      }),
    );

    expect(html).toContain('aria-label="Previous"');
    expect(html).toContain('aria-label="Next"');
    expect(html).toContain("Chapter IV — The Quest");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("tabular-nums");
    expect(html).toContain("43%");
    expect(html).toContain('aria-label="Keyboard shortcuts"');
    expect(html).toContain('data-slot="slider"');
    expect(html).toContain('role="slider"');
    expect(html).not.toContain('type="range"');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.426,
      }),
    );
    expect(readOnlyHtml).toContain('data-slot="progress"');
    expect(readOnlyHtml).toContain('role="progressbar"');
    expect(readOnlyHtml).toContain('aria-valuenow="43"');
  });

  it("renders ReaderBottomBar interactive metric cycling button with custom displayLabel", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.426,
        displayLabel: "Loc 1,240 of 3,420",
        displayTitle: "Click to switch progress metric",
        onCycleMetric: vi.fn(),
      }),
    );

    expect(html).toContain("<button");
    expect(html).toContain("Loc 1,240 of 3,420");
    expect(html).toContain('aria-label="Switch progress display"');
    expect(html).toContain('aria-live="polite"');
  });

  it("renders a subtle Paused indicator in ReaderBottomBar when reading timer auto-pauses for idle", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.426,
        pausedForIdle: true,
      }),
    );

    expect(html).toContain("Paused");
    expect(html).toContain('data-slot="reader-idle-indicator"');
  });

  it("renders Progress display selector and reading speed reset control in ReaderDisplayPanelBody", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: { fontSize: 18, layout: "paginated" },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        defaultTab: "controls",
        progressMetric: "time-left-in-chapter",
        availableProgressMetrics: [
          "percentage",
          "location",
          "time-left-in-chapter",
          "time-left-in-book",
        ],
        onChangeProgressMetric: vi.fn(),
        readingSpeed: {
          effectiveWpm: 264,
          status: "calibrated",
          sampleCount: 8,
          hasGlobalBaseline: true,
        },
        onResetReadingSpeed: vi.fn(),
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );

    expect(html).toContain("Progress display");
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).toContain("Percentage");
    expect(html).toContain("Location");
    expect(html).toContain("Chapter time");
    expect(html).toContain("Book time");
    expect(html).toContain("264 WPM");
    expect(html).toContain("Calibrated");
    expect(html).toContain("Reset speed");
  });

  it("renders Touch edge zones control only when paginated and callback is provided", () => {
    const paginatedHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: { fontSize: 18, layout: "paginated" },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        defaultTab: "controls",
        edgeTapThreshold: "wide",
        onChangeEdgeTapThreshold: vi.fn(),
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(paginatedHtml).toContain("Touch edge zones");
    expect(paginatedHtml).toContain('data-slot="edge-tap-illustration"');
    expect(paginatedHtml).toContain("26% left · 48% center · 26% right");

    const scrollHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: { fontSize: 18, layout: "scroll" },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        defaultTab: "controls",
        edgeTapThreshold: "wide",
        onChangeEdgeTapThreshold: vi.fn(),
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(scrollHtml).not.toContain("Touch edge zones");
  });

  it("renders ReaderDisplayPopover trigger and capability-gated ReaderDisplayPanelBody", () => {
    const triggerHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPopover, {
        capabilities: epubCapabilities,
        presentation: { fontSize: 18, lineHeight: 1.6, margins: 24, layout: "paginated" },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(triggerHtml).toContain('aria-label="Display settings"');
    expect(triggerHtml).toContain("Aa");

    const epubBodyHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: {
          fontSize: 18,
          lineHeight: 1.5,
          margins: 24,
          measureCh: 56,
          layout: "paginated",
          columnCount: 2,
        },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    const epubTextHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: {
          fontSize: 18,
          lineHeight: 1.5,
          margins: 24,
          measureCh: 56,
          layout: "paginated",
          columnCount: 2,
        },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        defaultTab: "text",
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    const epubControlsHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: {
          fontSize: 18,
          lineHeight: 1.5,
          margins: 24,
          measureCh: 56,
          layout: "paginated",
          columnCount: 2,
        },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        defaultTab: "controls",
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(epubBodyHtml).toContain('data-slot="tabs"');
    expect(epubBodyHtml).toContain('data-slot="tabs-list"');
    expect(epubBodyHtml).toContain('data-slot="tabs-trigger"');
    expect(epubBodyHtml).toContain('data-reader-theme="warm-paper"');
    expect(epubBodyHtml).toContain("--reader-surface:");
    expect(epubBodyHtml).toContain("--reader-accent-soft:");
    expect(epubBodyHtml).toContain("--reader-canvas:");
    expect(epubBodyHtml).toContain('role="tablist"');
    expect(epubBodyHtml).toContain('aria-label="Display setting sections"');
    expect(epubBodyHtml).toContain("data-[state=active]:bg-[var(--reader-accent-soft)]");
    expect(epubBodyHtml).toContain("data-[state=active]:text-[var(--reader-accent)]");
    expect(epubBodyHtml).toContain(">Theme<");
    expect(epubBodyHtml).toContain(">Text<");
    expect(epubBodyHtml).toContain(">Controls<");
    expect(epubBodyHtml).toContain("Margins, line width, and spacing adapt to two-column view.");

    const epubOneColHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: {
          fontSize: 18,
          lineHeight: 1.6,
          margins: 48,
          measureCh: 70,
          layout: "paginated",
          columnCount: 1,
        },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        defaultTab: "text",
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(epubOneColHtml).toContain('aria-valuemax="96"');
    expect(epubOneColHtml).toContain('aria-valuemax="90"');
    expect(epubTextHtml).toContain('aria-valuemax="48"');
    expect(epubTextHtml).toContain('aria-valuemax="72"');
    for (const id of READER_THEME_IDS) {
      expect(epubBodyHtml).toContain(READER_THEMES[id].label);
      expect(epubBodyHtml).toContain(READER_THEMES[id].contrast);
    }
    expect(epubTextHtml).toContain("Font size");
    expect(epubTextHtml).toContain("Line height");
    expect(epubTextHtml).toContain("Margins");
    expect(epubTextHtml).toContain("Line width");
    expect(epubTextHtml).toContain("Letter spacing");
    expect(epubTextHtml).toContain("Text align");
    expect(epubBodyHtml).toContain("Paginated");
    expect(epubBodyHtml).toContain("Scroll");
    expect(epubBodyHtml).toContain("Columns");
    expect(epubBodyHtml).toContain('aria-label="One column"');
    expect(epubBodyHtml).toContain('aria-label="Two columns"');
    expect(epubBodyHtml).toContain("bg-[var(--reader-accent-soft)]");
    expect(epubBodyHtml).toContain("bg-[var(--reader-surface)]/70");
    expect(epubBodyHtml).not.toContain("ring-[var(--reader-accent-ring)]");
    expect(epubBodyHtml).not.toContain("border-[var(--reader-accent)]");
    expect(epubBodyHtml).not.toContain('aria-label="Zoom"');
    expect(epubControlsHtml).toContain("Pin top bar");
    expect(epubControlsHtml).toContain("Pin bottom bar");
    expect(epubControlsHtml).toContain("Pin quick actions");

    const epubScrollHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: epubCapabilities,
        presentation: { fontSize: 18, lineHeight: 1.6, margins: 24, layout: "scroll" },
        zoom: { mode: "fit-width" },
        theme: "warm-paper",
        pinPrefs: DEFAULT_READER_PIN_PREFS,
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(epubScrollHtml).not.toContain('aria-label="One column"');

    const pdfBodyHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: pdfCapabilities,
        presentation: {},
        zoom: { mode: "custom", scale: 1.25 },
        theme: "matte-charcoal",
        pinPrefs: { pinTopBar: true, pinBottomBar: false, pinQuickActions: false },
        defaultTab: "controls",
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(pdfBodyHtml).toContain(">Theme<");
    expect(pdfBodyHtml).not.toContain(">Text<");
    expect(pdfBodyHtml).toContain(">Controls<");
    expect(pdfBodyHtml).not.toContain("Font size");
    expect(pdfBodyHtml).not.toContain('aria-label="One column"');
    expect(pdfBodyHtml).toContain("Pin top bar");

    const pdfThemeHtml = renderToStaticMarkup(
      createElement(ReaderDisplayPanelBody, {
        capabilities: pdfCapabilities,
        presentation: {},
        zoom: { mode: "custom", scale: 1.25 },
        theme: "matte-charcoal",
        pinPrefs: { pinTopBar: true, pinBottomBar: false, pinQuickActions: false },
        defaultTab: "theme",
        onChangePresentation: vi.fn(),
        onChangeZoom: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangePinPref: vi.fn(),
      }),
    );
    expect(pdfThemeHtml).toContain('aria-label="Zoom"');
    expect(pdfThemeHtml).toContain("125%");
  });

  it("renders ReaderShortcutsDialog and ReaderShortcutsList with <kbd> badges", () => {
    const dialogHtml = renderToStaticMarkup(
      createElement(ReaderShortcutsDialog, { open: true, onOpenChange: vi.fn() }),
    );
    expect(dialogHtml).toBeDefined();

    const listHtml = renderToStaticMarkup(createElement(ReaderShortcutsList));
    expect(listHtml).toContain("<kbd");
    for (const spec of READER_SHORTCUT_SPECS) {
      expect(listHtml).toContain(spec.label);
    }
  });
});

function PortalContainerProbe({
  onObserved,
}: {
  readonly onObserved: (container: HTMLElement | undefined) => void;
}) {
  onObserved(usePortalContainer());
  return null;
}

describe("fullscreen portal container", () => {
  it("resolves the fullscreen element only when it contains the reader target and is not documentElement", () => {
    const docElement = {} as unknown as HTMLElement;
    const readerRoot = {
      contains: (node: unknown) => node === readerRoot,
    } as unknown as HTMLElement;
    const ancestor = {
      contains: (node: unknown) => node === readerRoot || node === ancestor,
    } as unknown as HTMLElement;
    const unrelated = {
      contains: () => false,
    } as unknown as HTMLElement;

    expect(resolveFullscreenPortalContainer(null, readerRoot, docElement)).toBeUndefined();
    expect(resolveFullscreenPortalContainer(readerRoot, null, docElement)).toBeUndefined();
    expect(resolveFullscreenPortalContainer(docElement, readerRoot, docElement)).toBeUndefined();
    expect(resolveFullscreenPortalContainer(unrelated, readerRoot, docElement)).toBeUndefined();
    expect(resolveFullscreenPortalContainer(readerRoot, readerRoot, docElement)).toBe(readerRoot);
    expect(resolveFullscreenPortalContainer(ancestor, readerRoot, docElement)).toBe(ancestor);
  });

  it("provides portal container override via PortalContainerProvider and defaults to undefined", () => {
    const observed: Array<HTMLElement | undefined> = [];
    const onObserved = (container: HTMLElement | undefined) => {
      observed.push(container);
    };

    renderToStaticMarkup(createElement(PortalContainerProbe, { onObserved }));
    const fakeContainer = { tagName: "SECTION" } as unknown as HTMLElement;
    renderToStaticMarkup(
      createElement(
        PortalContainerProvider,
        { container: fakeContainer },
        createElement(PortalContainerProbe, { onObserved }),
      ),
    );

    expect(observed).toEqual([undefined, fakeContainer]);
  });
});
