import type { OfflineRetentionDays, ThemePreference, UserProfile } from "@lector/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AuthApiClient } from "../auth/api-client.js";

export type UserPreferencesPatch = Partial<UserProfile["preferences"]>;

export interface UsePreferencesUpdaterOptions {
  readonly authApi: AuthApiClient;
  readonly authUser: UserProfile | null;
  readonly onUserUpdated: (user: UserProfile) => void;
}

export interface UsePreferencesUpdaterResult {
  readonly accountBusy: boolean;
  readonly offlineRetentionSaving: boolean;
  readonly offlineRetentionError: string | null;
  readonly driveAutoUploadSaving: boolean;
  readonly driveAutoUploadError: string | null;
  readonly themeError: string | null;
  readonly readingPrefsError: string | null;
  readonly setAccountBusy: (busy: boolean) => void;
  readonly updatePreferences: (
    patch: UserPreferencesPatch,
    fallbackErrorMessage: string,
  ) => Promise<UserProfile | null>;
  readonly saveOfflineRetentionDays: (days: OfflineRetentionDays) => void;
  readonly saveDriveAutoUpload: (enabled: boolean) => void;
  readonly changeTheme: (nextTheme: ThemePreference) => void;
  readonly syncReadingPreferences: (patch: {
    readonly progressMetric?: UserProfile["preferences"]["progressMetric"];
    readonly readingSpeedWpm?: number;
  }) => void;
}

/**
 * Ref-merged user preference updater preventing stale `authUser.preferences`
 * clobbering across rapid sequential updates and surfacing save errors cleanly.
 */
export function usePreferencesUpdater({
  authApi,
  authUser,
  onUserUpdated,
}: UsePreferencesUpdaterOptions): UsePreferencesUpdaterResult {
  const userRef = useRef<UserProfile | null>(authUser);
  const prefsRef = useRef<UserProfile["preferences"] | null>(authUser?.preferences ?? null);
  useEffect(() => {
    userRef.current = authUser;
    prefsRef.current = authUser?.preferences ?? null;
  }, [authUser]);

  const [accountBusy, setAccountBusy] = useState(false);
  const [offlineRetentionSaving, setOfflineRetentionSaving] = useState(false);
  const [offlineRetentionError, setOfflineRetentionError] = useState<string | null>(null);
  const [driveAutoUploadSaving, setDriveAutoUploadSaving] = useState(false);
  const [driveAutoUploadError, setDriveAutoUploadError] = useState<string | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);
  const [readingPrefsError, setReadingPrefsError] = useState<string | null>(null);

  const onUserUpdatedRef = useRef(onUserUpdated);
  useEffect(() => {
    onUserUpdatedRef.current = onUserUpdated;
  }, [onUserUpdated]);

  const updatePreferences = useCallback(
    async (
      patch: UserPreferencesPatch,
      _fallbackErrorMessage: string,
    ): Promise<UserProfile | null> => {
      const currentUser = userRef.current;
      const basePrefs = prefsRef.current ?? currentUser?.preferences;
      if (!currentUser || !basePrefs) {
        return null;
      }
      const merged: UserProfile["preferences"] = { ...basePrefs, ...patch };
      prefsRef.current = merged;
      const updated = await authApi.updateMe({ preferences: merged });
      userRef.current = updated;
      prefsRef.current = updated.preferences;
      onUserUpdatedRef.current(updated);
      return updated;
    },
    [authApi],
  );

  const saveOfflineRetentionDays = useCallback(
    (days: OfflineRetentionDays) => {
      if (!userRef.current || offlineRetentionSaving) {
        return;
      }
      setOfflineRetentionSaving(true);
      setOfflineRetentionError(null);
      void updatePreferences(
        { offlineRetentionDays: days },
        "Couldn't save how long offline books are kept. Please try again.",
      )
        .catch((err) => {
          setOfflineRetentionError(
            err instanceof Error
              ? err.message
              : "Couldn't save how long offline books are kept. Please try again.",
          );
        })
        .finally(() => {
          setOfflineRetentionSaving(false);
        });
    },
    [offlineRetentionSaving, updatePreferences],
  );

  const saveDriveAutoUpload = useCallback(
    (enabled: boolean) => {
      if (!userRef.current || driveAutoUploadSaving) {
        return;
      }
      setDriveAutoUploadSaving(true);
      setDriveAutoUploadError(null);
      void updatePreferences(
        { driveAutoUpload: enabled },
        "Couldn't save your Google Drive backup setting. Please try again.",
      )
        .catch((err) => {
          setDriveAutoUploadError(
            err instanceof Error
              ? err.message
              : "Couldn't save your Google Drive backup setting. Please try again.",
          );
        })
        .finally(() => {
          setDriveAutoUploadSaving(false);
        });
    },
    [driveAutoUploadSaving, updatePreferences],
  );

  const changeTheme = useCallback(
    (nextTheme: ThemePreference) => {
      if (!userRef.current || accountBusy) {
        return;
      }
      setAccountBusy(true);
      setThemeError(null);
      void updatePreferences({ theme: nextTheme }, "Couldn't save your theme preference.")
        .catch((err) => {
          const message =
            err instanceof Error ? err.message : "Couldn't save your theme preference.";
          setThemeError(message);
          console.warn("[preferences] Failed to update theme:", err);
        })
        .finally(() => {
          setAccountBusy(false);
        });
    },
    [accountBusy, updatePreferences],
  );

  const syncReadingPreferences = useCallback(
    (patch: {
      readonly progressMetric?: UserProfile["preferences"]["progressMetric"];
      readonly readingSpeedWpm?: number;
    }) => {
      if (!userRef.current) {
        return;
      }
      setReadingPrefsError(null);
      void updatePreferences(
        {
          ...(patch.progressMetric !== undefined ? { progressMetric: patch.progressMetric } : {}),
          ...(patch.readingSpeedWpm !== undefined
            ? { readingSpeedWpm: patch.readingSpeedWpm }
            : {}),
        },
        "Couldn't save your reading preferences.",
      ).catch((err) => {
        const message =
          err instanceof Error ? err.message : "Couldn't save your reading preferences.";
        setReadingPrefsError(message);
        console.warn("[preferences] Failed to sync reading preferences:", err);
      });
    },
    [updatePreferences],
  );

  return useMemo(
    () => ({
      accountBusy,
      offlineRetentionSaving,
      offlineRetentionError,
      driveAutoUploadSaving,
      driveAutoUploadError,
      themeError,
      readingPrefsError,
      setAccountBusy,
      updatePreferences,
      saveOfflineRetentionDays,
      saveDriveAutoUpload,
      changeTheme,
      syncReadingPreferences,
    }),
    [
      accountBusy,
      changeTheme,
      driveAutoUploadError,
      driveAutoUploadSaving,
      offlineRetentionError,
      offlineRetentionSaving,
      readingPrefsError,
      saveDriveAutoUpload,
      saveOfflineRetentionDays,
      syncReadingPreferences,
      themeError,
      updatePreferences,
    ],
  );
}
