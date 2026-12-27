export const DEFAULT_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const SESSION_COOKIE_SECURE = "__Host-lector_session";
export const SESSION_COOKIE_INSECURE = "lector_session";
export const CSRF_COOKIE_SECURE = "__Host-lector_csrf";
export const CSRF_COOKIE_INSECURE = "lector_csrf";

const EPOCH_EXPIRES = "Thu, 01 Jan 1970 00:00:00 GMT";
const FORBIDDEN_COOKIE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface CookieOptions {
  readonly isSecure: boolean;
  readonly maxAgeSeconds?: number;
}

export function getSessionCookieName(isSecure: boolean): string {
  return isSecure ? SESSION_COOKIE_SECURE : SESSION_COOKIE_INSECURE;
}

export function getCsrfCookieName(isSecure: boolean): string {
  return isSecure ? CSRF_COOKIE_SECURE : CSRF_COOKIE_INSECURE;
}

function serializeCookie(
  name: string,
  value: string,
  options: {
    readonly isSecure: boolean;
    readonly httpOnly: boolean;
    readonly maxAgeSeconds: number;
    readonly expires?: string;
  },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ];

  if (options.expires !== undefined) {
    parts.push(`Expires=${options.expires}`);
  }
  if (options.httpOnly) {
    parts.push("HttpOnly");
  }
  if (options.isSecure) {
    parts.push("Secure");
  }

  // Intentionally omit Domain attribute so cookies remain host-only.
  return parts.join("; ");
}

export function buildSessionCookie(token: string, options: CookieOptions): string {
  return serializeCookie(getSessionCookieName(options.isSecure), token, {
    isSecure: options.isSecure,
    httpOnly: true,
    maxAgeSeconds: options.maxAgeSeconds ?? DEFAULT_SESSION_MAX_AGE_SECONDS,
  });
}

export function buildCsrfCookie(token: string, options: CookieOptions): string {
  return serializeCookie(getCsrfCookieName(options.isSecure), token, {
    isSecure: options.isSecure,
    httpOnly: false,
    maxAgeSeconds: options.maxAgeSeconds ?? DEFAULT_SESSION_MAX_AGE_SECONDS,
  });
}

export function buildClearSessionCookie(isSecure: boolean): string {
  return serializeCookie(getSessionCookieName(isSecure), "", {
    isSecure,
    httpOnly: true,
    maxAgeSeconds: 0,
    expires: EPOCH_EXPIRES,
  });
}

export function buildClearCsrfCookie(isSecure: boolean): string {
  return serializeCookie(getCsrfCookieName(isSecure), "", {
    isSecure,
    httpOnly: false,
    maxAgeSeconds: 0,
    expires: EPOCH_EXPIRES,
  });
}

export function parseCookies(cookieHeader: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }

  for (const pair of cookieHeader.split(";")) {
    const trimmed = pair.trim();
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const rawName = trimmed.slice(0, eqIndex).trim();
    if (rawName.length === 0 || FORBIDDEN_COOKIE_KEYS.has(rawName)) {
      continue;
    }

    const rawValue = trimmed.slice(eqIndex + 1).trim();
    try {
      result[rawName] = decodeURIComponent(rawValue);
    } catch {
      result[rawName] = rawValue;
    }
  }

  return result;
}
