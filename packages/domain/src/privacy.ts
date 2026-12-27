/**
 * @lector/domain — Canonical privacy preferences and safe default resolution.
 *
 * RULE: Pure domain module — zero node, framework, database, or browser imports.
 */

export interface PrivacySettings {
  readonly personalizedHome: boolean;
  readonly includeAiHistoryInExport: boolean;
  readonly minimalDiagnosticsOnly: boolean;
  readonly shareAnonymousCrashReports: boolean;
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  personalizedHome: true,
  includeAiHistoryInExport: false,
  minimalDiagnosticsOnly: true,
  shareAnonymousCrashReports: false,
};

/**
 * Resolves raw `users.preferences.privacy` flags into canonical `PrivacySettings`.
 * Missing or non-boolean keys safely fall back to `DEFAULT_PRIVACY_SETTINGS`.
 */
export function resolvePrivacySettings(
  raw: Readonly<Record<string, boolean>> | undefined | null,
): PrivacySettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PRIVACY_SETTINGS };
  }
  return {
    personalizedHome:
      typeof raw.personalizedHome === "boolean"
        ? raw.personalizedHome
        : DEFAULT_PRIVACY_SETTINGS.personalizedHome,
    includeAiHistoryInExport:
      typeof raw.includeAiHistoryInExport === "boolean"
        ? raw.includeAiHistoryInExport
        : DEFAULT_PRIVACY_SETTINGS.includeAiHistoryInExport,
    minimalDiagnosticsOnly:
      typeof raw.minimalDiagnosticsOnly === "boolean"
        ? raw.minimalDiagnosticsOnly
        : DEFAULT_PRIVACY_SETTINGS.minimalDiagnosticsOnly,
    shareAnonymousCrashReports:
      typeof raw.shareAnonymousCrashReports === "boolean"
        ? raw.shareAnonymousCrashReports
        : DEFAULT_PRIVACY_SETTINGS.shareAnonymousCrashReports,
  };
}
