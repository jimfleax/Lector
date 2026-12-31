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

  const privacyPatch: Record<string, boolean> = {};
  for (const key of PRIVACY_SETTING_KEYS) {
    const value = patch[key];
    if (value !== undefined) {
      if (typeof value !== "boolean") {
        throw new ValidationError("Please turn this privacy setting on or off.");
      }
      privacyPatch[key] = value;
    }
  }

  if (Object.keys(privacyPatch).length === 0) {
    return resolvePrivacySettings(user.preferences.privacy);
  }

  const updated = await deps.users.update(ownerId, {
    preferences: {
      privacy: privacyPatch,
    },
    updatedAt: deps.clock.now(),
  });
  if (updated === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  return resolvePrivacySettings(updated.preferences.privacy);
}
