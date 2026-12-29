function driveAccessHintKey(accountId: string): string {
  return `lector:drive-access:${accountId}`;
}

function driveOnboardingSkippedKey(accountId: string): string {
  return `lector:drive-onboarding-skipped:${accountId}`;
}

/**
 * Reads the persisted per-account boolean indicating whether Google Drive access
 * was last known to be connected with the required scope.
 * Returns `null` when unknown or when `localStorage` is unavailable.
 */
export function readDriveAccessHint(accountId: string | null | undefined): boolean | null {
  if (!accountId || typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(driveAccessHintKey(accountId));
    if (raw === "1") return true;
    if (raw === "0") return false;
    return null;
  } catch {
    return null;
  }
}

/**
 * Persists whether the given account currently has Google Drive access.
 */
export function writeDriveAccessHint(
  accountId: string | null | undefined,
  hasAccess: boolean,
): void {
  if (!accountId || typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(driveAccessHintKey(accountId), hasAccess ? "1" : "0");
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

/**
 * Clears the persisted Google Drive access hint for the given account.
 */
export function clearDriveAccessHint(accountId: string | null | undefined): void {
  if (!accountId || typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(driveAccessHintKey(accountId));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Reads the persisted per-account flag indicating whether the user chose
 * "Continue without Drive" during onboarding. Returns `false` when unset or
 * when `localStorage` is unavailable.
 */
export function readDriveOnboardingSkipped(accountId: string | null | undefined): boolean {
  if (!accountId || typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(driveOnboardingSkippedKey(accountId)) === "1";
  } catch {
    return false;
  }
}

/**
 * Persists whether the user skipped Google Drive onboarding so they are not
 * re-prompted across reloads, restarts, or subsequent sign-ins.
 */
export function writeDriveOnboardingSkipped(
  accountId: string | null | undefined,
  skipped: boolean,
): void {
  if (!accountId || typeof window === "undefined") {
    return;
  }
  try {
    if (skipped) {
      window.localStorage.setItem(driveOnboardingSkippedKey(accountId), "1");
    } else {
      window.localStorage.removeItem(driveOnboardingSkippedKey(accountId));
    }
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}
