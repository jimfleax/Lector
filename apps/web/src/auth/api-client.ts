import {
  type AuthLogoutData,
  AuthLogoutEnvelopeSchema,
  AuthSessionEnvelopeSchema,
  type AuthSessionResponse,
  type AuthenticatedSessionData,
  AuthenticatedSessionEnvelopeSchema,
  ErrorEnvelopeSchema,
  type GoogleAuthRequest,
  GoogleAuthRequestSchema,
  type UpdateMeRequest,
  UpdateMeRequestSchema,
  type UserProfile,
  UserProfileEnvelopeSchema,
} from "@lector/contracts";

export const CSRF_COOKIE_SECURE = "__Host-lector_csrf";
export const CSRF_COOKIE_INSECURE = "lector_csrf";
export const CSRF_COOKIE_NAMES = [CSRF_COOKIE_SECURE, CSRF_COOKIE_INSECURE] as const;
export const CSRF_COOKIE_NAME = CSRF_COOKIE_INSECURE;
export const CSRF_HEADER_NAME = "X-CSRF-Token";
export const CSRF_PROTECTION_HEADER_NAME = "X-CSRF-Protection";

export class AuthApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "AuthApiError";
    this.status = status;
    this.code = code;
    if (requestId !== undefined) {
      this.requestId = requestId;
    }
  }
}

export interface AuthApiClient {
  getSession(): Promise<AuthSessionResponse>;
  signInWithGoogle(input: GoogleAuthRequest): Promise<AuthenticatedSessionData>;
  refreshSession(): Promise<AuthenticatedSessionData>;
  logout(): Promise<AuthLogoutData>;
  getMe(): Promise<UserProfile>;
  updateMe(input: UpdateMeRequest): Promise<UserProfile>;
}

export interface CreateAuthApiClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
}

export function readCookieValue(cookieHeader: string, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const rawKey = part.slice(0, eqIndex).trim();
    if (rawKey !== name) {
      continue;
    }
    const rawVal = part.slice(eqIndex + 1).trim();
    try {
      const decoded = decodeURIComponent(rawVal);
      return decoded === "" ? undefined : decoded;
    } catch {
      return rawVal === "" ? undefined : rawVal;
    }
  }
  return undefined;
}

export function resolveCsrfTokenFromCookies(
  readCookie: (name: string) => string | undefined,
  getFallback?: () => string | undefined,
): string | undefined {
  for (const name of CSRF_COOKIE_NAMES) {
    const cookieValue = readCookie(name);
    if (cookieValue !== undefined && cookieValue !== "") {
      // Handle callers passing either the raw value or a full cookie string.
      if (cookieValue.includes("=")) {
        const extracted = readCookieValue(cookieValue, name);
        if (extracted !== undefined) {
          return extracted;
        }
        continue;
      }
      return cookieValue;
    }
  }
  const fallback = getFallback?.();
  return fallback !== undefined && fallback !== "" ? fallback : undefined;
}

function defaultGetCookie(name: string): string | undefined {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return undefined;
  }
  return readCookieValue(document.cookie, name);
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.trim() === "") {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toSafeAuthApiError(status: number, body: unknown): AuthApiError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new AuthApiError(
      status,
      parsed.data.error.code,
      parsed.data.error.message,
      parsed.data.error.requestId,
    );
  }
  return new AuthApiError(status, "REQUEST_FAILED", `Request failed with status ${status}`);
}

export function createAuthApiClient(options: CreateAuthApiClientOptions): AuthApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;

  let cachedCsrfToken: string | undefined;

  function resolveCsrfToken(): string | undefined {
    return resolveCsrfTokenFromCookies(readCookie, () => cachedCsrfToken);
  }

  function updateCachedCsrfFromSession(session: AuthSessionResponse): void {
    if (session.authenticated) {
      cachedCsrfToken = session.csrfToken;
    } else {
      cachedCsrfToken = undefined;
    }
  }

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "POST" | "PATCH";
      body?: unknown;
      includeCsrfToken?: boolean;
      includePreAuthCsrf?: boolean;
    },
  ): Promise<unknown> {
    const headers = new Headers();
    headers.set("Accept", "application/json");

    if (init.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (init.includePreAuthCsrf) {
      headers.set(CSRF_PROTECTION_HEADER_NAME, "1");
    }
    if (init.includeCsrfToken) {
      const csrfToken = resolveCsrfToken();
      if (csrfToken !== undefined) {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }

    const requestInit: RequestInit = {
      method: init.method,
      credentials: "include",
      headers,
    };
    if (init.body !== undefined) {
      requestInit.body = JSON.stringify(init.body);
    }

    const response = await fetchImpl(`${baseUrl}${path}`, requestInit);
    const body = await parseJsonSafe(response);

    if (!response.ok) {
      throw toSafeAuthApiError(response.status, body);
    }
    return body;
  }

  return {
    async getSession(): Promise<AuthSessionResponse> {
      const raw = await requestJson("/auth/session", { method: "GET" });
      const parsed = AuthSessionEnvelopeSchema.parse(raw);
      updateCachedCsrfFromSession(parsed.data);
      return parsed.data;
    },

    async signInWithGoogle(input: GoogleAuthRequest): Promise<AuthenticatedSessionData> {
      const validated = GoogleAuthRequestSchema.parse(input);
      const raw = await requestJson("/auth/google", {
        method: "POST",
        body: validated,
        includePreAuthCsrf: true,
        includeCsrfToken: true,
      });
      const parsed = AuthenticatedSessionEnvelopeSchema.parse(raw);
      updateCachedCsrfFromSession(parsed.data);
      return parsed.data;
    },

    async refreshSession(): Promise<AuthenticatedSessionData> {
      const raw = await requestJson("/auth/session/refresh", {
        method: "POST",
        includeCsrfToken: true,
      });
      const parsed = AuthenticatedSessionEnvelopeSchema.parse(raw);
      updateCachedCsrfFromSession(parsed.data);
      return parsed.data;
    },

    async logout(): Promise<AuthLogoutData> {
      const raw = await requestJson("/auth/logout", {
        method: "POST",
        includeCsrfToken: true,
      });
      const parsed = AuthLogoutEnvelopeSchema.parse(raw);
      cachedCsrfToken = undefined;
      return parsed.data;
    },

    async getMe(): Promise<UserProfile> {
      const raw = await requestJson("/users/me", { method: "GET" });
      const parsed = UserProfileEnvelopeSchema.parse(raw);
      return parsed.data;
    },

    async updateMe(input: UpdateMeRequest): Promise<UserProfile> {
      const validated = UpdateMeRequestSchema.parse(input);
      const raw = await requestJson("/users/me", {
        method: "PATCH",
        body: validated,
        includeCsrfToken: true,
      });
      const parsed = UserProfileEnvelopeSchema.parse(raw);
      return parsed.data;
    },
  };
}
