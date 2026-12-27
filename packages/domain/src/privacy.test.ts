import { describe, expect, it } from "vitest";
import { DEFAULT_PRIVACY_SETTINGS, resolvePrivacySettings } from "./privacy.js";

describe("privacy domain", () => {
  it("exposes safe canonical defaults", () => {
    expect(DEFAULT_PRIVACY_SETTINGS).toEqual({
      personalizedHome: true,
      includeAiHistoryInExport: false,
      minimalDiagnosticsOnly: true,
      shareAnonymousCrashReports: false,
    });
  });

  it("safely defaults missing keys and preserves explicit boolean overrides", () => {
    expect(resolvePrivacySettings(undefined)).toEqual(DEFAULT_PRIVACY_SETTINGS);
    expect(
      resolvePrivacySettings({
        personalizedHome: false,
        shareAnonymousCrashReports: true,
        legacyFlag: true,
      }),
    ).toEqual({
      personalizedHome: false,
      includeAiHistoryInExport: false,
      minimalDiagnosticsOnly: true,
      shareAnonymousCrashReports: true,
    });
  });
});
