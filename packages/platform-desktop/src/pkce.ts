import { createHash, randomBytes } from "node:crypto";

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  method: "S256";
}

export interface BuildGoogleDesktopAuthUrlOptions {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scope?: string;
}

const GOOGLE_OAUTH_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_GOOGLE_SCOPE = "openid email profile";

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

export function generatePkcePair(): PkcePair {
  // 48 random bytes base64url-encodes to exactly 64 characters (RFC 7636: 43..128).
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    method: "S256",
  };
}

export function generateOAuthState(): string {
  return randomBytes(32).toString("base64url");
}

export function buildGoogleDesktopAuthUrl(options: BuildGoogleDesktopAuthUrlOptions): string {
  const { clientId, redirectUri, codeChallenge, state, scope = DEFAULT_GOOGLE_SCOPE } = options;

  if (typeof clientId !== "string" || clientId.trim().length === 0) {
    throw new Error("clientId must be a non-empty string");
  }
  if (!isStrictLoopbackRedirectUri(redirectUri)) {
    throw new Error(
      "redirectUri must be a strict loopback http://127.0.0.1:<port>/... or http://[::1]:<port>/... URI",
    );
  }
  if (typeof codeChallenge !== "string" || codeChallenge.trim().length === 0) {
    throw new Error("codeChallenge must be a non-empty string");
  }
  if (typeof state !== "string" || state.trim().length === 0) {
    throw new Error("state must be a non-empty string");
  }

  const url = new URL(GOOGLE_OAUTH_AUTH_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scope);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  return url.toString();
}
