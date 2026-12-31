import { epubCapabilities } from "@lector/reader-epub";
import { createElement } from "react";
import { renderToStaticMarkup as rawRenderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../components/ui/tooltip.js";
const renderToStaticMarkup = (node: Parameters<typeof rawRenderToStaticMarkup>[0]) =>
  rawRenderToStaticMarkup(createElement(TooltipProvider, null, node));
import { describe, expect, it, vi } from "vitest";
import { ReaderBottomBar } from "./ReaderBottomBar.js";
import { ReaderDisplayPanelBody, type ReaderScreenAwakeControls } from "./ReaderDisplayPopover.js";
import { ScreenAwakePromptContent, ScreenAwakePromptDialog } from "./ScreenAwakePromptDialog.js";
import { DEFAULT_READER_PIN_PREFS } from "./useReaderPreferences.js";

function createScreenAwakeControls(
  overrides: Partial<ReaderScreenAwakeControls> = {},
): ReaderScreenAwakeControls {
  return {
    supported: true,
    enabled: false,
    status: "disabled",
    pauseReason: null,
    batteryLevel: null,
    autoReleaseOnIdle: true,
    idleTimeoutMinutes: 5,
    onChangeEnabled: vi.fn(),
    onChangeAutoReleaseOnIdle: vi.fn(),
    onChangeIdleTimeoutMinutes: vi.fn(),
    ...overrides,
  };
}

function renderDisplayPanel(screenAwake?: ReaderScreenAwakeControls): string {
  return renderToStaticMarkup(
    createElement(ReaderDisplayPanelBody, {
      capabilities: epubCapabilities,
      presentation: { fontSize: 18, layout: "paginated" },
      zoom: { mode: "fit-width" },
      theme: "warm-paper",
      pinPrefs: DEFAULT_READER_PIN_PREFS,
      screenAwake,
      defaultTab: "controls",
      onChangePresentation: vi.fn(),
      onChangeZoom: vi.fn(),
      onChangeTheme: vi.fn(),
      onChangePinPref: vi.fn(),
    }),
  );
}

describe("ScreenAwakePromptDialog", () => {
  it("renders friendly prompt copy and both response buttons without technical jargon", () => {
    const html = renderToStaticMarkup(
      createElement(ScreenAwakePromptContent, { onRespond: vi.fn() }),
    );

    expect(html).toContain("Keep screen on while reading?");
    expect(html).toContain(
      "Lector can stop your screen from dimming while you’re reading. You can change this anytime in display settings.",
    );
    expect(html).toContain("It pauses automatically if you step away or your battery runs low.");
    expect(html).toContain("Let screen sleep");
    expect(html).toContain("Keep screen on");

    expect(html).not.toMatch(/wakeLock|wake lock|NotAllowedError|sentinel|\bAPI\b/i);
  });

  it("renders ScreenAwakePromptDialog cleanly during SSR", () => {
    const html = renderToStaticMarkup(
      createElement(ScreenAwakePromptDialog, {
        open: true,
        onRespond: vi.fn(),
      }),
    );

    expect(html).toBeDefined();
  });
});

describe("ReaderDisplayPanelBody Screen controls", () => {
  it("omits the Screen section when screenAwake prop is undefined", () => {
    const html = renderDisplayPanel(undefined);

    expect(html).not.toContain('aria-label="Screen"');
    expect(html).not.toContain("Keep screen on");
  });

  it("shows an unsupported note and hides the toggle when not supported", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        supported: false,
        status: "unsupported",
      }),
    );

    expect(html).toContain('aria-label="Screen"');
    expect(html).toContain("Not available on this device or browser.");
    expect(html).not.toContain("Keep screen on");
  });

  it("shows only the master switch when supported and disabled", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        supported: true,
        enabled: false,
        status: "disabled",
      }),
    );

    expect(html).toContain("Keep screen on");
    expect(html).not.toContain("Pause when idle");
    expect(html).not.toContain('aria-label="Pause after"');
  });

  it("shows active status, idle toggle, and idle timeout selector when enabled", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "active",
        autoReleaseOnIdle: true,
        idleTimeoutMinutes: 5,
      }),
    );

    expect(html).toContain("Staying awake while you read");
    expect(html).toContain("Pause when idle");
    expect(html).toContain("Lets your screen sleep if you step away.");
    expect(html).toContain('aria-label="Pause after"');
    expect(html).toContain("5 min");
    expect(html).not.toContain('aria-label="Custom pause time in minutes"');
    expect(html).not.toMatch(/wakeLock|wake lock|NotAllowedError|sentinel|\bAPI\b/i);
  });

  it("shows the Pause after selector set to Indefinite when autoReleaseOnIdle is false", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "active",
        autoReleaseOnIdle: false,
        idleTimeoutMinutes: 5,
      }),
    );

    expect(html).toContain("Pause when idle");
    expect(html).toMatch(/aria-checked="false"[^>]*id="[^"]+"/);
    expect(html).toContain('aria-label="Pause after"');
    expect(html).toContain("Indefinite");
    expect(html).not.toContain('aria-label="Custom pause time in minutes"');
    expect(html).not.toMatch(/wakeLock|wake lock|NotAllowedError|sentinel|\bAPI\b/i);
  });

  it("hides the custom numeric input when autoReleaseOnIdle is false even with a non-preset timeout", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "active",
        autoReleaseOnIdle: false,
        idleTimeoutMinutes: 7,
      }),
    );

    expect(html).toContain('aria-label="Pause after"');
    expect(html).toContain("Indefinite");
    expect(html).not.toContain('aria-label="Custom pause time in minutes"');
  });

  it("shows the custom numeric input when idleTimeoutMinutes is not a preset", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "active",
        autoReleaseOnIdle: true,
        idleTimeoutMinutes: 7,
      }),
    );

    expect(html).toContain('aria-label="Custom pause time in minutes"');
    expect(html).toContain('value="7"');
    expect(html).toContain('min="1"');
    expect(html).toContain('max="60"');
  });

  it("shows the low-battery paused message with percentage when batteryLevel is known", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "paused",
        pauseReason: "low-battery",
        batteryLevel: 0.18,
      }),
    );

    expect(html).toContain("Paused to save battery (18%)");
    expect(html).not.toContain("Try again");
  });

  it("shows the low-battery paused message without percentage when batteryLevel is null", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "paused",
        pauseReason: "low-battery",
        batteryLevel: null,
      }),
    );

    expect(html).toContain("Paused to save battery");
    expect(html).not.toContain("Paused to save battery (");
  });

  it("shows idle, hidden, and acquiring status labels", () => {
    expect(
      renderDisplayPanel(
        createScreenAwakeControls({ enabled: true, status: "paused", pauseReason: "idle" }),
      ),
    ).toContain("Paused while idle");

    expect(
      renderDisplayPanel(
        createScreenAwakeControls({ enabled: true, status: "paused", pauseReason: "hidden" }),
      ),
    ).toContain("Paused in background");

    expect(
      renderDisplayPanel(
        createScreenAwakeControls({ enabled: true, status: "paused", pauseReason: null }),
      ),
    ).toContain("Turning on…");
  });

  it("shows system-override message and Try again button only when onRetry is provided", () => {
    const withRetry = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "paused",
        pauseReason: "system-override",
        onRetry: vi.fn(),
      }),
    );
    expect(withRetry).toContain("Paused by your device’s power settings");
    expect(withRetry).toContain("Try again");

    const withoutRetry = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "paused",
        pauseReason: "system-override",
      }),
    );
    expect(withoutRetry).toContain("Paused by your device’s power settings");
    expect(withoutRetry).not.toContain("Try again");
  });

  it("shows error message and Try again button when pauseReason is error and onRetry is provided", () => {
    const html = renderDisplayPanel(
      createScreenAwakeControls({
        enabled: true,
        status: "paused",
        pauseReason: "error",
        onRetry: vi.fn(),
      }),
    );

    expect(html).toContain("Couldn’t keep screen on right now");
    expect(html).toContain("Try again");
  });
});

describe("ReaderBottomBar screen-awake indicator", () => {
  it("omits the indicator when screenAwakeNotice is null or undefined", () => {
    expect(renderToStaticMarkup(createElement(ReaderBottomBar, { progress: 0.4 }))).not.toContain(
      "reader-screen-awake-indicator",
    );

    expect(
      renderToStaticMarkup(
        createElement(ReaderBottomBar, { progress: 0.4, screenAwakeNotice: null }),
      ),
    ).not.toContain("reader-screen-awake-indicator");
  });

  it("renders a Battery saver indicator for low-battery notice", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.4,
        screenAwakeNotice: "low-battery",
      }),
    );

    expect(html).toContain('data-slot="reader-screen-awake-indicator"');
    expect(html).toContain("Battery saver");
  });

  it("renders Sleep allowed as a static span without onOpenScreenSettings", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.4,
        screenAwakeNotice: "system-override",
      }),
    );

    expect(html).toContain('data-slot="reader-screen-awake-indicator"');
    expect(html).toContain("Sleep allowed");
    expect(html).not.toContain("<button");
  });

  it("renders Sleep allowed as a clickable button when onOpenScreenSettings is provided", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.4,
        screenAwakeNotice: "system-override",
        onOpenScreenSettings: vi.fn(),
      }),
    );

    expect(html).toContain("<button");
    expect(html).toContain('data-slot="reader-screen-awake-indicator"');
    expect(html).toContain("Sleep allowed");
  });
});
