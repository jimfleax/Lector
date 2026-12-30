/**
 * Outbound URL safety validation helpers.
 */

export interface SafeHttpsUrlOptions {
  /** Permit `http://` only for loopback hosts (`localhost`, `127.0.0.1`, `[::1]`). */
  readonly allowLocalhost?: boolean;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isSafeHttpsUrl(url: unknown, options?: SafeHttpsUrlOptions): url is string {
  if (typeof url !== "string" || url.trim() === "") {
    return false;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") {
      return true;
    }
    if (
      options?.allowLocalhost &&
      parsed.protocol === "http:" &&
      LOOPBACK_HOSTS.has(parsed.hostname)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
