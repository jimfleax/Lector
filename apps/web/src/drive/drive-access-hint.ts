function driveAccessHintKey(accountId: string): string {
  return `lector:drive-access:${accountId}`;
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
