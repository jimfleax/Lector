import { useCallback, useEffect, useRef, useState } from "react";
import {
  readDriveOnboardingSkipped,
  writeDriveOnboardingSkipped,
} from "../drive/drive-access-hint.js";
import type { UseDriveState } from "../drive/useDrive.js";
import { navigateToRouteState } from "../router.js";

export interface UseDriveOAuthCallbackOptions {
  readonly accountId: string | null;
  readonly authReady: boolean;
  readonly drive: UseDriveState;
  readonly onClearTabOverride?: () => void;
}

export function hasDriveOAuthCallbackParams(search: string): boolean {
  const params = new URLSearchParams(search);
  return Boolean(params.get("drive_code") && params.get("drive_state"));
}

/**
 * Handles Google Drive OAuth callback query parameters (`?drive_code=`, `?drive_state=`,
 * `?drive_error=`) and persistent per-account onboarding skip state.
 */
export function useDriveOAuthCallback(options: UseDriveOAuthCallbackOptions) {
  const { accountId, authReady, drive, onClearTabOverride } = options;

  const [driveOnboardingSkipped, setDriveOnboardingSkipped] = useState(() =>
    readDriveOnboardingSkipped(accountId),
  );
  const [driveCallbackError, setDriveCallbackError] = useState<string | null>(null);
  const [driveConnecting, setDriveConnecting] = useState(() =>
    typeof window !== "undefined" ? hasDriveOAuthCallbackParams(window.location.search) : false,
  );

  useEffect(() => {
    setDriveOnboardingSkipped(readDriveOnboardingSkipped(accountId));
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
      setDriveConnecting(false);
      setDriveCallbackError(
        driveError === "access_denied"
          ? "Google Drive connection was cancelled. You can connect whenever you're ready."
          : "Couldn't finish connecting Google Drive. Please try again.",
      );
      return;
    }
    if (code && state) {
      setDriveCallbackError(null);
      setDriveConnecting(true);
      onClearTabOverride?.();
      navigateToRouteState({ kind: "app", tab: "home", bookId: null }, { replace: true });
      void (async () => {
        try {
          await drive.completeConnect({ code, state });
        } catch (err) {
          setDriveCallbackError(
            err instanceof Error
              ? err.message
              : "Couldn't finish connecting Google Drive. Please try again.",
          );
        } finally {
          setDriveConnecting(false);
        }
      })();
    }
  }, [authReady, drive, onClearTabOverride]);

  const continueWithoutDrive = useCallback(() => {
    setDriveCallbackError(null);
    setDriveOnboardingSkipped(true);
    writeDriveOnboardingSkipped(accountId, true);
  }, [accountId]);

  const resetOnSignOut = useCallback(() => {
    // Only reset in-memory React state; keep persisted localStorage opt-out so
    // users are not re-prompted after sign-out and re-sign-in.
    handledDriveCallbackRef.current = false;
    setDriveConnecting(false);
    setDriveOnboardingSkipped(false);
    setDriveCallbackError(null);
  }, []);

  return {
    driveOnboardingSkipped,
    driveConnecting,
    driveCallbackError,
    setDriveCallbackError,
    continueWithoutDrive,
    resetOnSignOut,
  };
}
