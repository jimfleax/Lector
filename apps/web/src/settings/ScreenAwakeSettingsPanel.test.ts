import type { PrivacySettings } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "@/components/ui/context-menu.js";
import { ScreenAwakeSettingsPanel } from "./ScreenAwakeSettingsPanel.js";
import { SettingsView } from "./SettingsView.js";
import { createSettingsApiClient } from "./settings-api.js";

const REQ_ID = "00000000-0000-4000-8000-000000000009";
const PRIVACY: PrivacySettings = {
  personalizedHome: true,
  includeAiHistoryInExport: false,
  minimalDiagnosticsOnly: true,
  shareAnonymousCrashReports: false,
};

function getSwitchChecked(html: string, id: string): string | null {
  const match = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
  if (!match) {
    return null;
  }
  const checkedMatch = match[0].match(/aria-checked="(true|false)"/);
  return checkedMatch?.[1] ?? null;
}

describe("ScreenAwakeSettingsPanel", () => {
  it("renders loading toggle checked and reading toggle unchecked by default without jargon", () => {
    const html = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        batteryLevel: 0.75,
        batteryCharging: false,
      }),
    );

    expect(html).toContain('id="screen-awake-settings-heading"');
    expect(html).toContain("Screen awake");
    expect(html).toContain("Keep screen on while loading");
    expect(html).toContain("Keep screen on while reading");
    expect(html).toContain('name="keepAwakeWhileLoading"');
    expect(html).toContain('name="keepAwakeWhileReading"');
    expect(getSwitchChecked(html, "settings-keep-awake-loading")).toBe("true");
    expect(getSwitchChecked(html, "settings-keep-awake-reading")).toBe("false");
    expect(html).not.toContain('role="status"');

    // No technical jargon in user-facing copy.
    expect(html).not.toMatch(/wakeLock/i);
    expect(html).not.toMatch(/NotAllowedError/i);
    expect(html).not.toMatch(/sentinel/i);
    expect(html).not.toMatch(/\bAPI\b/);
  });

  it("reflects controlled toggle values", () => {
    const html = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        keepAwakeWhileLoading: false,
        keepAwakeWhileReading: true,
      }),
    );

    expect(getSwitchChecked(html, "settings-keep-awake-loading")).toBe("false");
    expect(getSwitchChecked(html, "settings-keep-awake-reading")).toBe("true");
  });

  it("shows quiet unsupported status message when wake lock is unavailable", () => {
    const html = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: false,
      }),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Not available on this device or browser.");
  });

  it("shows paused battery message strictly when unplugged and below 20%", () => {
    const lowHtml = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        batteryLevel: 0.19,
        batteryCharging: false,
      }),
    );
    expect(lowHtml).toContain('role="status"');
    expect(lowHtml).toContain('aria-live="polite"');
    expect(lowHtml).toContain("Paused to save battery (19%).");

    const roundedHtml = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        batteryLevel: 0.124,
        batteryCharging: false,
      }),
    );
    expect(roundedHtml).toContain("Paused to save battery (12%).");
  });

  it("does not show paused message at exactly 20%, when charging, or when battery is unknown", () => {
    const exactTwenty = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        batteryLevel: 0.2,
        batteryCharging: false,
      }),
    );
    expect(exactTwenty).not.toContain('role="status"');
    expect(exactTwenty).not.toContain("Paused to save battery");

    const chargingLow = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        batteryLevel: 0.1,
        batteryCharging: true,
      }),
    );
    expect(chargingLow).not.toContain('role="status"');
    expect(chargingLow).not.toContain("Paused to save battery");

    const unknownBattery = renderToStaticMarkup(
      createElement(ScreenAwakeSettingsPanel, {
        supported: true,
        batteryLevel: null,
        batteryCharging: null,
      }),
    );
    expect(unknownBattery).not.toContain('role="status"');
  });

  it("is wired into SettingsView after Google Drive sync and before Separator", () => {
    const api = createSettingsApiClient({
      fetchFn: vi.fn(
        async () =>
          new Response(JSON.stringify({ data: PRIVACY, meta: { requestId: REQ_ID } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    });

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(SettingsView, {
          api,
          initialPrivacy: PRIVACY,
          driveConnected: true,
          onDriveAutoUploadChange: () => undefined,
        }),
      ),
    );

    const driveIndex = html.indexOf('id="drive-sync-settings-heading"');
    const screenAwakeIndex = html.indexOf('id="screen-awake-settings-heading"');
    const separatorIndex = html.indexOf('data-slot="separator"');

    expect(driveIndex).toBeGreaterThan(-1);
    expect(screenAwakeIndex).toBeGreaterThan(driveIndex);
    expect(separatorIndex).toBeGreaterThan(screenAwakeIndex);
  });
});
