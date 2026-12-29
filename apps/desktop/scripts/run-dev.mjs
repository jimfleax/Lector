import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDesktopDevEnv } from "./dev-env.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");

const desktopEnv = buildDesktopDevEnv(repoRoot, process.env);
const childEnv = {
  ...process.env,
  ...desktopEnv,
};

console.log(
  `[dev:desktop] webOrigin=${desktopEnv.LECTOR_WEB_ORIGIN ?? "unset"} apiOrigin=${desktopEnv.LECTOR_API_ORIGIN ?? "unset"} viteApiBaseUrl=${desktopEnv.VITE_API_BASE_URL ?? "unset"} desktopClientId=${desktopEnv.GOOGLE_DESKTOP_CLIENT_ID ? "set" : "unset"}`,
);

if (!desktopEnv.LECTOR_WEB_ORIGIN || !desktopEnv.LECTOR_API_ORIGIN) {
  console.warn(
    "[dev:desktop] Set LECTOR_WEB_ORIGIN and LECTOR_API_ORIGIN (or WEB_ORIGIN / API_BASE_URL) in .env.local to enable desktop sign-in.",
  );
}

const buildResult = spawnSync("pnpm", ["run", "build:desktop"], {
  cwd: repoRoot,
  env: childEnv,
  stdio: "inherit",
  shell: process.platform === "win32",
});

if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

const startResult = spawnSync("pnpm", ["--filter", "@lector/desktop", "start"], {
  cwd: repoRoot,
  env: childEnv,
  stdio: "inherit",
  shell: process.platform === "win32",
});

process.exit(startResult.status ?? 0);
