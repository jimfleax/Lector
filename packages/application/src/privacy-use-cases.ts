import { type PrivacySettings, type PublicId, resolvePrivacySettings } from "@lector/domain";
import { NotFoundError, ValidationError } from "./errors.js";
import type { Clock, UserRepository } from "./ports.js";

export interface GetPrivacySettingsDeps {
  readonly users: UserRepository;
}

export interface UpdatePrivacySettingsDeps extends GetPrivacySettingsDeps {
  readonly clock: Clock;
}

const PRIVACY_SETTING_KEYS: readonly (keyof PrivacySettings)[] = [
  "personalizedHome",
  "includeAiHistoryInExport",
  "minimalDiagnosticsOnly",
  "shareAnonymousCrashReports",
];

export async function getPrivacySettings(
  deps: GetPrivacySettingsDeps,
  ownerId: PublicId,
): Promise<PrivacySettings> {
  const user = await deps.users.findByPublicId(ownerId);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }
  return resolvePrivacySettings(user.preferences.privacy);
}

export async function updatePrivacySettings(
  deps: UpdatePrivacySettingsDeps,
  ownerId: PublicId,
  patch: Partial<PrivacySettings>,
): Promise<PrivacySettings> {
  const user = await deps.users.findByPublicId(ownerId);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  for (const key of PRIVACY_SETTING_KEYS) {
    const value = patch[key];
    if (value !== undefined && typeof value !== "boolean") {
      throw new ValidationError("Please turn this privacy setting on or off.");
    }
  }

  const current = resolvePrivacySettings(user.preferences.privacy);
  const next: PrivacySettings = {
    personalizedHome: patch.personalizedHome ?? current.personalizedHome,
    includeAiHistoryInExport: patch.includeAiHistoryInExport ?? current.includeAiHistoryInExport,
    minimalDiagnosticsOnly: patch.minimalDiagnosticsOnly ?? current.minimalDiagnosticsOnly,
    shareAnonymousCrashReports:
      patch.shareAnonymousCrashReports ?? current.shareAnonymousCrashReports,
  };

  const privacyRecord: Readonly<Record<string, boolean>> = {
    ...(user.preferences.privacy ?? {}),
    ...next,
  };

  const updated = await deps.users.update(ownerId, {
    preferences: {
      ...user.preferences,
      privacy: privacyRecord,
    },
    updatedAt: deps.clock.now(),
  });
  if (updated === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  return resolvePrivacySettings(updated.preferences.privacy);
}
