/**
 * Small browser navigation and object URL lifecycle wrappers.
 */

export function reloadPage(): void {
  if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
    window.location.reload();
  }
}

export function redirectToUrl(url: string): void {
  if (typeof window !== "undefined" && typeof window.location?.assign === "function") {
    window.location.assign(url);
  }
}

/**
 * Schedules `URL.revokeObjectURL(url)` after `delayMs` so downloads triggered via
 * `<a download>` finish reading the blob before revocation.
 * Returns a cleanup callback that cancels the scheduled revocation.
 */
export function deferredRevokeObjectUrl(url: string, delayMs = 1000): () => void {
  if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
    return () => {};
  }
  const timer = globalThis.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revocation failures on already-released URLs.
    }
  }, delayMs);
  return () => {
    globalThis.clearTimeout(timer);
  };
}
