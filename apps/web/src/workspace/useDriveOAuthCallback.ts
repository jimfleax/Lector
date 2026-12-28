import { useCallback, useEffect, useRef, useState } from "react";
import type { UseDriveState } from "../drive/useDrive.js";
import { navigateToRouteState } from "../router.js";

function driveSkipKey(accountId: string): string {
  return `lector:drive-onboarding-skipped:${accountId}`;
}

export interface UseDriveOAuthCallbackOptions {
  readonly accountId: string | null;
  readonly authReady: boolean;
  readonly drive: UseDriveState;
  readonly onClearTabOverride?: () => void;
}

/**
 * Handles Google Drive OAuth callback query parameters (`?drive_code=`, `?drive_state=`,
 * `?drive_error=`) and per-session onboarding skip state.
 */
export function useDriveOAuthCallback(options: UseDriveOAuthCallbackOptions) {
  const { accountId, authReady, drive, onClearTabOverride } = options;

  const [driveOnboardingSkipped, setDriveOnboardingSkipped] = useState(false);
  const [driveCallbackError, setDriveCallbackError] = useState<string | null>(null);

  useEffect(() => {
    if (!accountId || typeof window === "undefined") {
      setDriveOnboardingSkipped(false);
      return;
    }
    try {
      setDriveOnboardingSkipped(window.sessionStorage.getItem(driveSkipKey(accountId)) === "1");
    } catch {
      setDriveOnboardingSkipped(false);
    }
  }, [accountId]);

  const handledDriveCallbackRef = useRef(false);
  useEffect(() => {
    if (!authReady || handledDriveCallbackRef.current || typeof window === "undefined") {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const driveError = params.get("drive_error");
    const code = params.get("drive_code");
    const state = params.get("drive_state");
    if (!driveError && (!code || !state)) {
      return;
    }
    handledDriveCallbackRef.current = true;
    params.delete("drive_error");
    params.delete("drive_code");
    params.delete("drive_state");
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", nextUrl);

    if (driveError) {
      setDriveCallbackError(
        driveError === "access_denied"
          ? "Google Drive access was cancelled. Connect whenever you are ready."
          : "Google Drive connection could not be completed. Please try again.",
      );
      return;
    }
    if (code && state) {
      setDriveCallbackError(null);
      onClearTabOverride?.();
      navigateToRouteState({ kind: "app", tab: "drive", bookId: null }, { replace: true });
      void drive.completeConnect({ code, state });
    }
  }, [authReady, drive, onClearTabOverride]);

  const continueWithoutDrive = useCallback(() => {
    setDriveCallbackError(null);
    setDriveOnboardingSkipped(true);
    if (accountId && typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(driveSkipKey(accountId), "1");
      } catch {
        // Ignore storage errors (private mode / quota).
      }
    }
  }, [accountId]);

  const resetOnSignOut = useCallback(() => {
    if (accountId && typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(driveSkipKey(accountId));
      } catch {
        // Ignore storage errors.
      }
    }
    setDriveOnboardingSkipped(false);
    setDriveCallbackError(null);
  }, [accountId]);

  return {
    driveOnboardingSkipped,
    driveCallbackError,
    setDriveCallbackError,
    continueWithoutDrive,
    resetOnSignOut,
  };
}
