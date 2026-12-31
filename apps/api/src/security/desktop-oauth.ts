export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_EXCHANGE_TIMEOUT_MS = 10_000;

export type DesktopOAuthExchangeErrorCode =
  "INVALID_REDIRECT_URI" | "CODE_EXCHANGE_FAILED" | "MISSING_ID_TOKEN" | "UPSTREAM_UNAVAILABLE";

export class DesktopOAuthExchangeError extends Error {
  readonly code: DesktopOAuthExchangeErrorCode;

  constructor(code: DesktopOAuthExchangeErrorCode, message: string) {
    super(message);
    this.name = "DesktopOAuthExchangeError";
    this.code = code;
  }
}

export interface DesktopCodeExchangeInput {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly clientSecret?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface DesktopCodeExchangeResult {
  readonly idToken: string;
}

export type DesktopCodeExchanger = (
  input: DesktopCodeExchangeInput,
) => Promise<DesktopCodeExchangeResult>;

/**
 * Strictly validates that an OAuth redirect URI targets an explicit loopback port
 * on http://127.0.0.1:<port>/... or http://[::1]:<port>/... with no userinfo or hash.
 */
export function isStrictLoopbackRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== "http:") {
    return false;
  }

  if (url.hostname !== "127.0.0.1" && url.hostname !== "[::1]") {
    return false;
  }

  if (!url.port) {
    return false;
  }

  const portNum = Number(url.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return false;
  }

  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return false;
  }

  return true;
}

/**
 * Exchanges a Google OAuth desktop authorization code (PKCE) for an ID token.
 * Never logs or echoes auth codes, code_verifier, client_secret, access_token, or id_token.
 */
export async function exchangeGoogleDesktopAuthCode(
  input: DesktopCodeExchangeInput,
): Promise<DesktopCodeExchangeResult> {
  if (!isStrictLoopbackRedirectUri(input.redirectUri)) {
    throw new DesktopOAuthExchangeError(
      "INVALID_REDIRECT_URI",
      "Desktop OAuth redirectUri must be a strict loopback HTTP URI.",
    );
  }

  const clientId = input.clientId.trim();
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri,
    client_id: clientId,
  });

  const clientSecret = input.clientSecret?.trim();
  if (clientSecret && clientSecret.length > 0) {
    body.set("client_secret", clientSecret);
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
      redirect: "error",
      signal: AbortSignal.timeout(DEFAULT_EXCHANGE_TIMEOUT_MS),
    });
  } catch {
    throw new DesktopOAuthExchangeError(
      "UPSTREAM_UNAVAILABLE",
      "Google OAuth token exchange is unavailable.",
    );
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new DesktopOAuthExchangeError(
      "CODE_EXCHANGE_FAILED",
      "Google authorization code exchange failed.",
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DesktopOAuthExchangeError(
      "MISSING_ID_TOKEN",
      "Google token response was not valid JSON.",
    );
  }

  const idToken =
    typeof payload === "object" && payload !== null && "id_token" in payload
      ? (payload as { id_token?: unknown }).id_token
      : undefined;

  if (typeof idToken !== "string" || idToken.trim().length === 0) {
    throw new DesktopOAuthExchangeError(
      "MISSING_ID_TOKEN",
      "Google token response did not include an ID token.",
    );
  }

  return { idToken: idToken.trim() };
}
