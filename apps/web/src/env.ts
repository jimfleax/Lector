export const DEFAULT_API_BASE_URL = "/api/v1";
export const DEFAULT_AUTO_LOAD_SESSION = true;

export interface WebEnv {
  readonly apiBaseUrl: string;
  readonly googleClientId?: string;
  readonly googlePickerApiKey?: string;
  readonly autoLoadSession: boolean;
}

const ALLOWED_VITE_PUBLIC_KEYS = new Set(["VITE_GOOGLE_PICKER_API_KEY"]);

const FORBIDDEN_VITE_KEY_PATTERNS: readonly RegExp[] = [
  /SECRET/i,
  /PRIVATE/i,
  /TOKEN_ENCRYPTION/i,
  /API_KEY/i,
  /MONGODB_/i,
  /PASSWORD/i,
  /ACCESS_KEY/i,
  /ENCRYPTION_KEY/i,
];

export const SERVER_SECRET_KEY_NAMES = [
  "API_NINJAS_API_KEY",
  "BACKUP_ENCRYPTION_KEY",
  "CLOUDFLARE_AI_API_TOKEN",
  "DRIVE_TOKEN_ENCRYPTION_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_CLIENT_SECRET",
  "MISTRAL_API_KEY",
  "MONGODB_URI",
  "OPENROUTER_API_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "SESSION_SECRET",
] as const;

function assertValidApiBaseUrl(rawValue: unknown): string {
  if (rawValue === undefined) {
    return DEFAULT_API_BASE_URL;
  }
  if (typeof rawValue !== "string") {
    throw new Error("Invalid web environment variable: VITE_API_BASE_URL must be a string");
  }
  const trimmed = rawValue.trim();
  if (trimmed === "") {
    return DEFAULT_API_BASE_URL;
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || /\s/.test(trimmed)) {
      throw new Error(
        "Invalid web environment variable: VITE_API_BASE_URL must be a relative path starting with / or an http(s) URL",
      );
    }
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "Invalid web environment variable: VITE_API_BASE_URL must be a relative path starting with / or an http(s) URL",
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      "Invalid web environment variable: VITE_API_BASE_URL must use http: or https: protocol",
    );
  }
  return trimmed;
}

function assertValidOptionalString(key: string, rawValue: unknown): string | undefined {
  if (rawValue === undefined) {
    return undefined;
  }
  if (typeof rawValue !== "string") {
    throw new Error(`Invalid web environment variable: ${key} must be a string`);
  }
  const trimmed = rawValue.trim();
  return trimmed === "" ? undefined : trimmed;
}

function assertValidOptionalBoolean(
  key: string,
  rawValue: unknown,
  defaultValue: boolean,
): boolean {
  if (rawValue === undefined) {
    return defaultValue;
  }
  if (typeof rawValue !== "string") {
    throw new Error(
      `Invalid web environment variable: ${key} must be "true", "false", "1", or "0"`,
    );
  }
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === "") {
    return defaultValue;
  }
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new Error(`Invalid web environment variable: ${key} must be "true", "false", "1", or "0"`);
}

export function parseWebEnv(raw: Record<string, unknown>): WebEnv {
  for (const [key, value] of Object.entries(raw)) {
    if (
      key.startsWith("VITE_") &&
      value !== undefined &&
      !ALLOWED_VITE_PUBLIC_KEYS.has(key) &&
      FORBIDDEN_VITE_KEY_PATTERNS.some((pattern) => pattern.test(key))
    ) {
      throw new Error(
        `Forbidden public environment variable: ${key} must never be prefixed with VITE_`,
      );
    }
  }

  const apiBaseUrl = assertValidApiBaseUrl(raw.VITE_API_BASE_URL);
  const googleClientId = assertValidOptionalString(
    "VITE_GOOGLE_CLIENT_ID",
    raw.VITE_GOOGLE_CLIENT_ID,
  );
  const googlePickerApiKey = assertValidOptionalString(
    "VITE_GOOGLE_PICKER_API_KEY",
    raw.VITE_GOOGLE_PICKER_API_KEY,
  );
  const autoLoadSession = assertValidOptionalBoolean(
    "VITE_AUTO_LOAD_SESSION",
    raw.VITE_AUTO_LOAD_SESSION,
    DEFAULT_AUTO_LOAD_SESSION,
  );

  return {
    apiBaseUrl,
    ...(googleClientId !== undefined ? { googleClientId } : {}),
    ...(googlePickerApiKey !== undefined ? { googlePickerApiKey } : {}),
    autoLoadSession,
  };
}

let cachedWebEnv: WebEnv | null = null;

export function getWebEnv(): WebEnv {
  if (cachedWebEnv === null) {
    const metaEnv = (import.meta as { env?: Record<string, unknown> }).env ?? {};
    cachedWebEnv = parseWebEnv(metaEnv);
  }
  return cachedWebEnv;
}

export function scanTextForSecretKeys(text: string): string[] {
  const found: string[] = [];
  for (const key of SERVER_SECRET_KEY_NAMES) {
    if (text.includes(key)) {
      found.push(key);
    }
  }
  return found.sort();
}
