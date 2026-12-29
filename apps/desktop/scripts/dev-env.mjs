import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Strictly allowlisted non-secret config keys forwarded into `dev:desktop`.
 * Server secrets (SESSION_SECRET, GOOGLE_CLIENT_SECRET, MONGODB_URI, AI keys, etc.)
 * are intentionally excluded so they are never baked or leaked into desktop builds.
 */
export const ALLOWED_DESKTOP_DEV_KEYS = Object.freeze([
  "LECTOR_WEB_ORIGIN",
  "LECTOR_API_ORIGIN",
  "GOOGLE_DESKTOP_CLIENT_ID",
  "VITE_API_BASE_URL",
  "VITE_GOOGLE_CLIENT_ID",
  "VITE_GOOGLE_PICKER_API_KEY",
]);

export function parseDotEnv(content) {
  const vars = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const stripped = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = stripped.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = stripped.slice(0, eqIndex).trim();
    if (!/^[A-Z0-9_]+$/.test(key)) {
      continue;
    }
    let value = stripped.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    vars[key] = value;
  }
  return vars;
}

function readEnvFiles(repoRoot) {
  const merged = {};
  for (const filename of [".env", ".env.local"]) {
    const fullPath = resolve(repoRoot, filename);
    if (!existsSync(fullPath)) {
      continue;
    }
    Object.assign(merged, parseDotEnv(readFileSync(fullPath, "utf8")));
  }
  return merged;
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function toPureOrigin(raw) {
  const trimmed = nonEmpty(raw);
  if (!trimmed) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === "https:";
    const isLoopbackHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]" ||
        parsed.hostname === "localhost");
    if (!isHttps && !isLoopbackHttp) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function buildDesktopDevEnv(repoRoot, baseEnv = process.env) {
  const fileVars = readEnvFiles(repoRoot);
  const pick = (key) => nonEmpty(baseEnv[key]) ?? nonEmpty(fileVars[key]);

  const resolved = {};
  const webOrigin = toPureOrigin(pick("LECTOR_WEB_ORIGIN") ?? pick("WEB_ORIGIN"));
  const apiOrigin = toPureOrigin(pick("LECTOR_API_ORIGIN") ?? pick("API_BASE_URL"));
  const googleDesktopClientId = pick("GOOGLE_DESKTOP_CLIENT_ID");
  const viteApiBaseUrl =
    pick("VITE_API_BASE_URL") ?? (apiOrigin ? `${apiOrigin}/api/v1` : undefined);
  const viteGoogleClientId = pick("VITE_GOOGLE_CLIENT_ID");
  const viteGooglePickerApiKey = pick("VITE_GOOGLE_PICKER_API_KEY");

  if (webOrigin) resolved.LECTOR_WEB_ORIGIN = webOrigin;
  if (apiOrigin) resolved.LECTOR_API_ORIGIN = apiOrigin;
  if (googleDesktopClientId) resolved.GOOGLE_DESKTOP_CLIENT_ID = googleDesktopClientId;
  if (viteApiBaseUrl) resolved.VITE_API_BASE_URL = viteApiBaseUrl;
  if (viteGoogleClientId) resolved.VITE_GOOGLE_CLIENT_ID = viteGoogleClientId;
  if (viteGooglePickerApiKey) resolved.VITE_GOOGLE_PICKER_API_KEY = viteGooglePickerApiKey;

  return resolved;
}
