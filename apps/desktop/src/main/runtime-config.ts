import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type DesktopRuntimeConfig, DesktopRuntimeConfigSchema } from "@lector/contracts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_RUNTIME_CONFIG_PATH = join(__dirname, "runtime-config.json");

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "localhost";
}

function normalizeCandidateOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return undefined;
  }
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp = parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) {
    return undefined;
  }
  return parsed.origin;
}

function readConfigFile(configPath: string): { webOrigin?: unknown; apiOrigin?: unknown } {
  if (!existsSync(configPath)) {
    return {};
  }
  try {
    const raw = readFileSync(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as { webOrigin?: unknown; apiOrigin?: unknown };
  } catch {
    return {};
  }
}

export function loadDesktopRuntimeConfig(
  configPath: string = DEFAULT_RUNTIME_CONFIG_PATH,
  env: NodeJS.ProcessEnv = process.env,
): DesktopRuntimeConfig {
  const fromFile = readConfigFile(configPath);
  const rawWebOrigin =
    env.LECTOR_WEB_ORIGIN !== undefined && env.LECTOR_WEB_ORIGIN.trim() !== ""
      ? env.LECTOR_WEB_ORIGIN
      : fromFile.webOrigin;
  const rawApiOrigin =
    env.LECTOR_API_ORIGIN !== undefined && env.LECTOR_API_ORIGIN.trim() !== ""
      ? env.LECTOR_API_ORIGIN
      : fromFile.apiOrigin;

  const candidate: Record<string, string> = {};
  const webOrigin = normalizeCandidateOrigin(rawWebOrigin);
  if (webOrigin) {
    candidate.webOrigin = webOrigin;
  }
  const apiOrigin = normalizeCandidateOrigin(rawApiOrigin);
  if (apiOrigin) {
    candidate.apiOrigin = apiOrigin;
  }

  const validated = DesktopRuntimeConfigSchema.safeParse(candidate);
  if (!validated.success) {
    return {};
  }
  return validated.data;
}
