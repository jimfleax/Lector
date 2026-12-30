import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DESKTOP_IPC_CHANNELS } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  type IpcMainLike,
  type DesktopIpcHandlers,
  registerDesktopIpcHandlers,
} from "./ipc-handlers.js";
import {
  attachWindowSecurityGuards,
  buildDesktopCspHeader,
  buildHardenedWebPreferences,
  isAllowedNavigationUrl,
} from "./security.js";

describe("desktop security helpers", () => {
  it("buildHardenedWebPreferences enforces strict Electron isolation defaults", () => {
    const preloadPath = "/app/dist/preload/index.cjs";
    const prefs = buildHardenedWebPreferences(preloadPath);

    expect(prefs.contextIsolation).toBe(true);
    expect(prefs.sandbox).toBe(true);
    expect(prefs.nodeIntegration).toBe(false);
    expect(prefs.nodeIntegrationInWorker).toBe(false);
    expect(prefs.nodeIntegrationInSubFrames).toBe(false);
    expect(prefs.webSecurity).toBe(true);
    expect(prefs.allowRunningInsecureContent).toBe(false);
    expect(prefs.experimentalFeatures).toBe(false);
    expect(prefs.preload).toBe(preloadPath);
  });

  it("isAllowedNavigationUrl permits only the allowed app origin", () => {
    const allowedOrigin = "file://";
    expect(isAllowedNavigationUrl("file:///app/dist/renderer/index.html", allowedOrigin)).toBe(
      true,
    );
    expect(
      isAllowedNavigationUrl("http://127.0.0.1:5173/index.html", "http://127.0.0.1:5173"),
    ).toBe(true);

    expect(isAllowedNavigationUrl("https://evil.com", allowedOrigin)).toBe(false);
    expect(isAllowedNavigationUrl("javascript:alert(1)", allowedOrigin)).toBe(false);
    expect(isAllowedNavigationUrl("data:text/html,<h1>x</h1>", allowedOrigin)).toBe(false);
    expect(isAllowedNavigationUrl("file:///etc/passwd", allowedOrigin)).toBe(false);
    expect(isAllowedNavigationUrl("file:///etc/passwd", "http://127.0.0.1:5173")).toBe(false);
    expect(isAllowedNavigationUrl("not-a-url", allowedOrigin)).toBe(false);
  });

  it("buildDesktopCspHeader forbids unsafe-eval and enforces object-src/frame-ancestors none", () => {
    const baseCsp = buildDesktopCspHeader();
    expect(baseCsp).not.toContain("'unsafe-eval'");
    expect(baseCsp).toContain("default-src 'self'");
    expect(baseCsp).toContain("script-src 'self'");
    expect(baseCsp).toContain("object-src 'none'");
    expect(baseCsp).toContain("base-uri 'self'");
    expect(baseCsp).toContain("frame-ancestors 'none'");
    expect(baseCsp).toContain("img-src 'self' data: blob: https:");
    expect(baseCsp).toContain("font-src 'self' data: blob:");
    expect(baseCsp).toContain("style-src 'self' 'unsafe-inline'");
    expect(baseCsp).toContain("worker-src 'self' blob:");
    expect(baseCsp).toContain("frame-src 'self' data: blob:");
    expect(baseCsp).toContain(
      "connect-src 'self' https://api.fontsource.org https://cdn.jsdelivr.net",
    );

    const apiCsp = buildDesktopCspHeader("https://api.lector.example");
    expect(apiCsp).toContain(
      "connect-src 'self' https://api.fontsource.org https://cdn.jsdelivr.net https://api.lector.example",
    );
    expect(apiCsp).toContain("img-src 'self' data: blob: https:");
    expect(apiCsp).not.toContain("'unsafe-eval'");

    const localApiCsp = buildDesktopCspHeader("http://localhost:3001");
    expect(localApiCsp).toContain("img-src 'self' data: blob: https: http://localhost:3001");
  });

  it("attachWindowSecurityGuards blocks disallowed navigation and denies new windows", () => {
    const captured: {
      willNavigate?: (event: { preventDefault: () => void }, url: string) => void;
      windowOpen?: (details: { url: string }) => { action: "deny" };
    } = {};
    const onExternalUrl = vi.fn();

    const fakeWin = {
      webContents: {
        on: (event: string, listener: (e: { preventDefault: () => void }, url: string) => void) => {
          if (event === "will-navigate") {
            captured.willNavigate = listener;
          }
        },
        setWindowOpenHandler: (handler: (details: { url: string }) => { action: "deny" }) => {
          captured.windowOpen = handler;
        },
      },
    };

    attachWindowSecurityGuards(fakeWin, {
      allowedOrigin: "http://127.0.0.1:5173",
      onExternalUrl,
    });

    expect(captured.willNavigate).toBeDefined();
    expect(captured.windowOpen).toBeDefined();

    const blockedEvent = { preventDefault: vi.fn() };
    captured.willNavigate?.(blockedEvent, "https://evil.com/phish");
    expect(blockedEvent.preventDefault).toHaveBeenCalledTimes(1);

    const allowedEvent = { preventDefault: vi.fn() };
    captured.willNavigate?.(allowedEvent, "http://127.0.0.1:5173/reader");
    expect(allowedEvent.preventDefault).not.toHaveBeenCalled();

    expect(captured.windowOpen?.({ url: "https://lector.dev/docs" })).toEqual({ action: "deny" });
    expect(onExternalUrl).toHaveBeenCalledWith("https://lector.dev/docs");

    expect(captured.windowOpen?.({ url: "javascript:alert(1)" })).toEqual({ action: "deny" });
    expect(onExternalUrl).toHaveBeenCalledTimes(1);
  });
});

describe("desktop ipc handlers", () => {
  function createHarness() {
    const registered = new Map<
      string,
      (event: { senderFrame: { url: string } | null }, payload?: unknown) => Promise<unknown>
    >();
    const ipcMain: IpcMainLike = {
      handle: (channel, listener) => {
        registered.set(channel, listener);
      },
    };
    const handlers: DesktopIpcHandlers = {
      getAppInfo: vi.fn(async () => ({
        appName: "Lector",
        version: "0.1.0",
        platform: "linux" as const,
        arch: "x64" as const,
        electronVersion: "45.8.2",
        isPackaged: false,
        signingStatus: "unsigned_alpha" as const,
      })),
      listBooks: vi.fn(async () => []),
      importBook: vi.fn(async () => null),
      readBook: vi.fn(async () => ({
        bookId: "bk_test_1",
        originalFilename: "sample.txt",
        format: "txt" as const,
        content: "hello",
        encoding: "utf8" as const,
      })),
      deleteBook: vi.fn(async () => ({ deleted: true })),
      getLibraryInfo: vi.fn(async () => ({
        libraryDir: "/tmp/lib",
        userDataDir: "/tmp/userdata",
        bookCount: 0,
        totalBytes: 0,
        userDataBytes: 0,
        byFormat: {
          txt: { count: 0, bytes: 0 },
          epub: { count: 0, bytes: 0 },
          pdf: { count: 0, bytes: 0 },
          html: { count: 0, bytes: 0 },
        },
      })),
      openFolder: vi.fn(async () => ({ opened: true })),
      importBookBytes: vi.fn(async () => ({
        bookId: "bk_test_1",
        originalFilename: "sample.txt",
        format: "txt" as const,
        sizeBytes: 5,
        sha256: "a".repeat(64),
        importedAt: new Date().toISOString(),
      })),
      getAuthStorageStatus: vi.fn(async () => ({
        mode: "session_only" as const,
        persistentAllowed: false,
        warning: "Keyring unavailable; session only.",
      })),
      startOAuth: vi.fn(async () => ({ status: "unconfigured" as const })),
      getSessionStatus: vi.fn(async () => ({ signedIn: false })),
      signOut: vi.fn(async () => ({ signedOut: true })),
      minimizeWindow: vi.fn(async () => ({ ok: true as const })),
      maximizeWindow: vi.fn(async () => ({ isMaximized: true })),
      closeWindow: vi.fn(async () => ({ ok: true as const })),
      reloadWindow: vi.fn(async () => ({ ok: true as const })),
      isMaximized: vi.fn(async () => ({ isMaximized: false })),
    };

    registerDesktopIpcHandlers(ipcMain, {
      allowedOrigin: "http://127.0.0.1:5173",
      handlers,
    });

    return { registered, handlers };
  }

  it("registers exact DESKTOP_IPC_CHANNELS allowlist", () => {
    const { registered } = createHarness();
    expect([...registered.keys()].sort()).toEqual([...DESKTOP_IPC_CHANNELS].sort());
  });

  it("rejects unauthorized sender frame", async () => {
    const { registered, handlers } = createHarness();
    const listener = registered.get("app:getInfo");
    const result = await listener?.({ senderFrame: { url: "https://evil.com/x" } });
    expect(result).toEqual({
      ok: false,
      error: {
        code: "UNAUTHORIZED_FRAME",
        message: "This action was blocked for your safety.",
      },
    });
    expect(handlers.getAppInfo).not.toHaveBeenCalled();
  });

  it("rejects unknown payload fields via strict Zod schemas", async () => {
    const { registered, handlers } = createHarness();
    const listener = registered.get("library:importBook");
    const result = await listener?.(
      { senderFrame: { url: "http://127.0.0.1:5173/index.html" } },
      { sourcePath: "/tmp/book.txt", extraField: "nope" },
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_PAYLOAD",
      },
    });
    expect(handlers.importBook).not.toHaveBeenCalled();
  });

  it("rejects unauthorized sender frame on window:* and library:* channels", async () => {
    const { registered, handlers } = createHarness();
    for (const channel of [
      "window:minimize",
      "window:maximize",
      "window:close",
      "window:reload",
      "window:isMaximized",
      "library:getInfo",
      "library:openFolder",
      "library:importBytes",
    ]) {
      const listener = registered.get(channel);
      const result = await listener?.({ senderFrame: { url: "https://evil.com/x" } });
      expect(result).toEqual({
        ok: false,
        error: {
          code: "UNAUTHORIZED_FRAME",
          message: "This action was blocked for your safety.",
        },
      });
    }
    expect(handlers.minimizeWindow).not.toHaveBeenCalled();
    expect(handlers.maximizeWindow).not.toHaveBeenCalled();
    expect(handlers.closeWindow).not.toHaveBeenCalled();
    expect(handlers.reloadWindow).not.toHaveBeenCalled();
    expect(handlers.isMaximized).not.toHaveBeenCalled();
    expect(handlers.getLibraryInfo).not.toHaveBeenCalled();
    expect(handlers.openFolder).not.toHaveBeenCalled();
    expect(handlers.importBookBytes).not.toHaveBeenCalled();
  });

  it("rejects invalid openFolder target and invalid importBytes payload", async () => {
    const { registered, handlers } = createHarness();
    const frame = { senderFrame: { url: "http://127.0.0.1:5173/index.html" } };

    const badFolder = await registered.get("library:openFolder")?.(frame, { target: "etc" });
    expect(badFolder).toMatchObject({ ok: false, error: { code: "INVALID_PAYLOAD" } });
    expect(handlers.openFolder).not.toHaveBeenCalled();

    const badBytes = await registered.get("library:importBytes")?.(frame, {
      originalFilename: "../evil.txt",
      contentBase64: "not-valid-b64!!!",
    });
    expect(badBytes).toMatchObject({ ok: false, error: { code: "INVALID_PAYLOAD" } });
    expect(handlers.importBookBytes).not.toHaveBeenCalled();
  });

  it("returns ok envelope for valid requests and hides internal error stack traces", async () => {
    const { registered, handlers } = createHarness();
    const infoListener = registered.get("app:getInfo");
    const okResult = await infoListener?.({
      senderFrame: { url: "http://127.0.0.1:5173/index.html" },
    });
    expect(okResult).toMatchObject({
      ok: true,
      data: { appName: "Lector", signingStatus: "unsigned_alpha" },
    });

    vi.mocked(handlers.listBooks).mockRejectedValueOnce(
      new Error("Secret path /home/user/.lector stack trace"),
    );
    const listListener = registered.get("library:listBooks");
    const errResult = await listListener?.({
      senderFrame: { url: "http://127.0.0.1:5173/index.html" },
    });
    expect(errResult).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    });
  });
});

describe("desktop preload boundary", () => {
  it("exposes lectorDesktop via contextBridge without leaking raw Node/Electron globals", () => {
    const preloadPath = resolve(import.meta.dirname, "../preload/index.ts");
    const source = readFileSync(preloadPath, "utf8");

    expect(source).toContain('contextBridge.exposeInMainWorld("lectorDesktop"');
    expect(source).toContain("Object.freeze(");
    expect(source).toContain("isElectron: true");
    expect(source).toContain("onMaximizedChange");
    expect(source).toContain('"window:maximizedChanged"');
    expect(source).toContain("onSessionChanged");
    expect(source).toContain('"auth:sessionChanged"');
    expect(source).toContain("removeListener");
    expect(source).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/);
    expect(source).not.toMatch(/\brequire\b/);
    expect(source).not.toMatch(/\bprocess\b/);
    expect(source).not.toMatch(/\bnode:fs\b|\bfrom\s+["']fs["']/);
    expect(source).not.toMatch(/\binvoke\s*:\s*\(\s*channel/);
    expect(source).not.toMatch(/cb\([^)]*event/);
  });

  it("exposes exact 17 allowlisted invoke methods plus isElectron, onMaximizedChange, and onSessionChanged", () => {
    const preloadPath = resolve(import.meta.dirname, "../preload/index.ts");
    const source = readFileSync(preloadPath, "utf8");
    const expectedMethods = [
      "getAppInfo",
      "listBooks",
      "importBook",
      "importBookBytes",
      "readBook",
      "deleteBook",
      "getLibraryInfo",
      "openFolder",
      "getAuthStorageStatus",
      "startOAuth",
      "getSessionStatus",
      "signOut",
      "minimizeWindow",
      "maximizeWindow",
      "closeWindow",
      "reloadWindow",
      "isMaximized",
      "onSessionChanged",
    ];
    for (const method of expectedMethods) {
      expect(source).toContain(`${method}:`);
    }
  });
});
