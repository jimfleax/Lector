import {
  type AuthLogoutData,
  AuthLogoutEnvelopeSchema,
  AuthSessionEnvelopeSchema,
  type AuthSessionResponse,
  type AuthenticatedSessionData,
  AuthenticatedSessionEnvelopeSchema,
  type GoogleAuthRequest,
  GoogleAuthRequestSchema,
  type UpdateMeRequest,
  UpdateMeRequestSchema,
  type UserProfile,
  UserProfileEnvelopeSchema,
} from "@lector/contracts";
import {
  ApiError,
  CSRF_COOKIE_INSECURE,
  CSRF_COOKIE_NAME,
  CSRF_COOKIE_NAMES,
  CSRF_COOKIE_SECURE,
  CSRF_HEADER_NAME,
  CSRF_PROTECTION_HEADER_NAME,
  createHttpTransport,
  extractErrorEnvelope,
  readCookieValue,
  resolveCsrfTokenFromCookies,
} from "../lib/http.js";

export {
  CSRF_COOKIE_INSECURE,
  CSRF_COOKIE_NAME,
  CSRF_COOKIE_NAMES,
  CSRF_COOKIE_SECURE,
  CSRF_HEADER_NAME,
  CSRF_PROTECTION_HEADER_NAME,
  readCookieValue,
  resolveCsrfTokenFromCookies,
};

export class AuthApiError extends ApiError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(status, code, message, requestId !== undefined ? { requestId } : undefined);
    this.name = "AuthApiError";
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

export function createAuthApiClient(options: CreateAuthApiClientOptions): AuthApiClient {
  let cachedCsrfToken: string | undefined;

  const transport = createHttpTransport({
    baseUrl: options.baseUrl,
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    ...(options.getCookie !== undefined ? { getCookie: options.getCookie } : {}),
    getCsrfToken: () => cachedCsrfToken,
    toError(response, body) {
      const info = extractErrorEnvelope(response.status, body);
      return new AuthApiError(info.status, info.code, info.message, info.requestId);
    },
  });

  function updateCachedCsrfFromSession(session: AuthSessionResponse): void {
    cachedCsrfToken = session.authenticated ? session.csrfToken : undefined;
  }

  return {
    async getSession(): Promise<AuthSessionResponse> {
      const raw = await transport.requestJson("/auth/session", { method: "GET" });
      const parsed = AuthSessionEnvelopeSchema.parse(raw);
      updateCachedCsrfFromSession(parsed.data);
      return parsed.data;
    },

    async signInWithGoogle(input: GoogleAuthRequest): Promise<AuthenticatedSessionData> {
      const validated = GoogleAuthRequestSchema.parse(input);
      const raw = await transport.requestJson("/auth/google", {
        method: "POST",
        body: validated,
        headers: { [CSRF_PROTECTION_HEADER_NAME]: "1" },
      });
      const parsed = AuthenticatedSessionEnvelopeSchema.parse(raw);
      updateCachedCsrfFromSession(parsed.data);
      return parsed.data;
    },

    async refreshSession(): Promise<AuthenticatedSessionData> {
      const raw = await transport.requestJson("/auth/session/refresh", { method: "POST" });
      const parsed = AuthenticatedSessionEnvelopeSchema.parse(raw);
      updateCachedCsrfFromSession(parsed.data);
      return parsed.data;
    },

    async logout(): Promise<AuthLogoutData> {
      const raw = await transport.requestJson("/auth/logout", { method: "POST" });
      const parsed = AuthLogoutEnvelopeSchema.parse(raw);
      cachedCsrfToken = undefined;
      return parsed.data;
    },

    async getMe(): Promise<UserProfile> {
      const raw = await transport.requestJson("/users/me", { method: "GET" });
      return UserProfileEnvelopeSchema.parse(raw).data;
    },

    async updateMe(input: UpdateMeRequest): Promise<UserProfile> {
      const validated = UpdateMeRequestSchema.parse(input);
      const raw = await transport.requestJson("/users/me", {
        method: "PATCH",
        body: validated,
      });
      return UserProfileEnvelopeSchema.parse(raw).data;
    },
  };
}
