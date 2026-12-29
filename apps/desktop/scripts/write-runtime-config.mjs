import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const defaultOutPath = resolve(__dirname, "../dist/main/runtime-config.json");
const outPath = process.argv[2] ? resolve(process.argv[2]) : defaultOutPath;

function isLoopbackHostname(hostname) {
  return hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "localhost";
}

function normalizeOrigin(raw, label) {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${label}: not a valid URL`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(`Invalid ${label}: credentials not allowed`);
  }
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp = parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) {
    throw new Error(`Invalid ${label}: must be https:// or loopback http://`);
  }
  return parsed.origin;
}

const config = {};
const webOrigin = normalizeOrigin(process.env.LECTOR_WEB_ORIGIN, "LECTOR_WEB_ORIGIN");
if (webOrigin) {
  config.webOrigin = webOrigin;
}
const apiOrigin = normalizeOrigin(process.env.LECTOR_API_ORIGIN, "LECTOR_API_ORIGIN");
if (apiOrigin) {
  config.apiOrigin = apiOrigin;
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
