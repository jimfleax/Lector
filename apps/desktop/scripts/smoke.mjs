import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(__dirname, "..");
const mainEntry = resolve(desktopRoot, "dist/main/index.js");
const rendererEntry = resolve(desktopRoot, "dist/renderer/index.html");
const preloadEntry = resolve(desktopRoot, "dist/preload/index.cjs");

const ALLOWED_BRIDGE_KEYS = [
  "closeWindow",
  "deleteBook",
  "getAppInfo",
  "getAuthStorageStatus",
  "getLibraryInfo",
  "getSessionStatus",
  "importBook",
  "importBookBytes",
  "isElectron",
  "isMaximized",
  "listBooks",
  "maximizeWindow",
  "minimizeWindow",
  "onMaximizedChange",
  "onSessionChanged",
  "openFolder",
  "readBook",
  "reloadWindow",
  "signOut",
  "startOAuth",
];

function resolveElectronExecutable() {
  const require = createRequire(import.meta.url);
  return require("electron");
}

async function runSmoke() {
  assert.ok(existsSync(mainEntry), `Missing built main entry: ${mainEntry}`);
  assert.ok(existsSync(rendererEntry), `Missing built renderer entry: ${rendererEntry}`);
  assert.ok(existsSync(preloadEntry), `Missing built preload entry: ${preloadEntry}`);

  const executablePath = resolveElectronExecutable();
  assert.equal(typeof executablePath, "string", "Failed to resolve Electron executable path");

  const args = [mainEntry];
  if (process.platform === "linux" && process.env.CI === "true") {
    args.unshift("--no-sandbox");
  }

  const app = await electron.launch({
    executablePath,
    args,
    env: {
      ...process.env,
      NODE_ENV: "production",
    },
  });

  try {
    const win = await app.firstWindow();
    const pageErrors = [];
    win.on("pageerror", (error) => {
      pageErrors.push(error instanceof Error ? error.message : String(error));
    });
    await win.waitForLoadState("domcontentloaded");

    const url = win.url();
    assert.ok(
      url.startsWith("file://") && url.includes("dist/renderer/index.html"),
      `Unexpected renderer URL: ${url}`,
    );

    await win.waitForFunction(() => {
      const root = document.querySelector("#root");
      return root !== null && root.children.length > 0;
    });

    const reactMounted = await win.evaluate(() => {
      const root = document.querySelector("#root");
      return root !== null && root.children.length > 0;
    });
    assert.equal(reactMounted, true, "Shared React web app must mount inside #root");
    assert.equal(
      pageErrors.length,
      0,
      `Expected zero pageerror exceptions on boot; got: ${pageErrors.join(" | ")}`,
    );

    const globalsCheck = await win.evaluate(() => {
      const bridge = window.lectorDesktop;
      return {
        typeofRequire: typeof window.require,
        typeofProcess: typeof window.process,
        hasBridge: typeof bridge === "object" && bridge !== null,
        bridgeKeys: typeof bridge === "object" && bridge !== null ? Object.keys(bridge).sort() : [],
      };
    });

    assert.equal(globalsCheck.typeofRequire, "undefined", "window.require must be undefined");
    assert.equal(globalsCheck.typeofProcess, "undefined", "window.process must be undefined");
    assert.equal(globalsCheck.hasBridge, true, "window.lectorDesktop must exist");
    assert.deepEqual(
      globalsCheck.bridgeKeys,
      ALLOWED_BRIDGE_KEYS,
      `window.lectorDesktop must expose only allowlisted keys; got ${globalsCheck.bridgeKeys.join(", ")}`,
    );

    const appInfoResult = await win.evaluate(() => window.lectorDesktop.getAppInfo());
    assert.equal(appInfoResult?.ok, true, "getAppInfo() must return ok: true");
    assert.ok(
      ["unsigned", "self_signed", "signed"].includes(appInfoResult?.data?.signingStatus),
      `signingStatus must be unsigned, self_signed, or signed; got ${appInfoResult?.data?.signingStatus}`,
    );

    const storageResult = await win.evaluate(() => window.lectorDesktop.getAuthStorageStatus());
    assert.equal(storageResult?.ok, true, "getAuthStorageStatus() must return ok: true");
    assert.ok(
      storageResult?.data?.mode === "os_encrypted" || storageResult?.data?.mode === "session_only",
      `Unexpected storage mode: ${storageResult?.data?.mode}`,
    );

    const booksResult = await win.evaluate(() => window.lectorDesktop.listBooks());
    assert.equal(booksResult?.ok, true, "listBooks() must return ok: true offline");
    assert.ok(Array.isArray(booksResult?.data), "listBooks().data must be an array");

    const libraryInfoResult = await win.evaluate(() => window.lectorDesktop.getLibraryInfo());
    assert.equal(libraryInfoResult?.ok, true, "getLibraryInfo() must return ok: true");
    assert.equal(typeof libraryInfoResult?.data?.bookCount, "number");

    const maximizedResult = await win.evaluate(() => window.lectorDesktop.isMaximized());
    assert.equal(maximizedResult?.ok, true, "isMaximized() must return ok: true");
    assert.equal(typeof maximizedResult?.data?.isMaximized, "boolean");

    console.log(
      JSON.stringify({
        ok: true,
        url,
        platform: appInfoResult.data.platform,
        signingStatus: appInfoResult.data.signingStatus,
        storageMode: storageResult.data.mode,
        bookCount: booksResult.data.length,
        isMaximized: maximizedResult.data.isMaximized,
      }),
    );
  } finally {
    await app.close();
  }
}

runSmoke().catch((error) => {
  console.error("Desktop smoke failed:", error);
  process.exitCode = 1;
});
