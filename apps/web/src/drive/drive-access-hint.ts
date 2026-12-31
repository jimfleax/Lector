function driveAccessHintKey(accountId: string): string {
  return `lector:drive-access:${accountId}`;
}

function driveOnboardingSkippedKey(accountId: string): string {
  return `lector:drive-onboarding-skipped:${accountId}`;
}

function readAccountStorageValue(
  keyFn: (accountId: string) => string,
  accountId: string | null | undefined,
): string | null {
  if (!accountId || typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage.getItem(keyFn(accountId));
  } catch {
    return null;
  }
}

function writeAccountStorageValue(
  keyFn: (accountId: string) => string,
  accountId: string | null | undefined,
  value: string | null,
): void {
  if (!accountId || typeof window === "undefined") {
    return;
  }
  try {
    const key = keyFn(accountId);
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

/**
 * Reads the persisted per-account boolean indicating whether Google Drive access
 * was last known to be connected with the required scope.
 * Returns `null` when unknown or when `localStorage` is unavailable.
 */
export function readDriveAccessHint(accountId: string | null | undefined): boolean | null {
  const raw = readAccountStorageValue(driveAccessHintKey, accountId);
  if (raw === "1") return true;
  if (raw === "0") return false;
  return null;
}

/**
 * Persists whether the given account currently has Google Drive access.
 */
export function writeDriveAccessHint(
  accountId: string | null | undefined,
  hasAccess: boolean,
): void {
  writeAccountStorageValue(driveAccessHintKey, accountId, hasAccess ? "1" : "0");
}

/**
 * Clears the persisted Google Drive access hint for the given account.
 */
export function clearDriveAccessHint(accountId: string | null | undefined): void {
  writeAccountStorageValue(driveAccessHintKey, accountId, null);
}

/**
 * Reads the persisted per-account flag indicating whether the user chose
 * "Continue without Drive" during onboarding. Returns `false` when unset or
 * when `localStorage` is unavailable.
 */
export function readDriveOnboardingSkipped(accountId: string | null | undefined): boolean {
  return readAccountStorageValue(driveOnboardingSkippedKey, accountId) === "1";
}

/**
 * Persists whether the user skipped Google Drive onboarding so they are not
 * re-prompted across reloads, restarts, or subsequent sign-ins.
 */
export function writeDriveOnboardingSkipped(
  accountId: string | null | undefined,
  skipped: boolean,
): void {
  writeAccountStorageValue(driveOnboardingSkippedKey, accountId, skipped ? "1" : null);
}
