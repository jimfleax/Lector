import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesktopCredentialStore, type SafeStorageAdapter } from "@lector/platform-desktop";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopMainHandlers,
  exchangeDesktopOAuthWithApi,
  type IpcMainLike,
  registerDesktopIpcHandlers,
} from "./ipc-handlers.js";

const ALLOWED_ORIGIN = "http://127.0.0.1:5173";
const SENDER_FRAME = { senderFrame: { url: `${ALLOWED_ORIGIN}/index.html` } };

function createMockSafeStorage(options: {
  available: boolean;
  backend?: string;
}): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => options.available,
    ...(options.backend ? { getSelectedStorageBackend: () => options.backend as string } : {}),
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (buf: Uint8Array) => Buffer.from(buf).toString("utf8"),
  };
}

function setupWiredIpc(options: {
  libraryDir: string;
  credFile: string;
  safeStorage: SafeStorageAdapter;
  platform?: NodeJS.Platform;
  googleDesktopClientId?: string;
  apiOrigin?: string;
  openExternalUrl?: (url: string) => Promise<void> | void;
  oauthTimeoutMs?: number;
  onOAuthCallback?: (params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    state: string;
  }) => Promise<void>;
}) {
  const registered = new Map<
    string,
    (event: { senderFrame: { url: string } | null }, payload?: unknown) => Promise<unknown>
  >();
  const ipcMain: IpcMainLike = {
    handle: (channel, listener) => {
      registered.set(channel, listener);
    },
  };

  const credentialStore = createDesktopCredentialStore({
    adapter: options.safeStorage,
    filePath: options.credFile,
    platform: options.platform ?? "linux",
  });

  const handlers = createDesktopMainHandlers({
    libraryDir: options.libraryDir,
    credentialStore,
    getAppInfo: () => ({
      appName: "Lector",
      version: "0.1.0",
      platform:
        options.platform === "darwin" || options.platform === "win32" ? options.platform : "linux",
      arch: "x64",
      electronVersion: "45.8.2",
      isPackaged: false,
      signingStatus: "unsigned_alpha",
    }),
    googleDesktopClientId: options.googleDesktopClientId,
    apiOrigin: options.apiOrigin,
    openExternalUrl: options.openExternalUrl,
    oauthTimeoutMs: options.oauthTimeoutMs,
    onOAuthCallback: options.onOAuthCallback,
  });

  registerDesktopIpcHandlers(ipcMain, {
    allowedOrigin: ALLOWED_ORIGIN,
    handlers,
  });

  return {
    invoke: async (channel: string, payload?: unknown) => {
      const listener = registered.get(channel);
      if (!listener) {
        throw new Error(`Channel not registered: ${channel}`);
      }
      return listener(SENDER_FRAME, payload);
    },
    credentialStore,
  };
}

describe("desktop main wiring (@lector/platform-desktop)", () => {
  let tempDir: string;
  let libraryDir: string;
  let credFile: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "lector-desktop-wiring-"));
    libraryDir = join(tempDir, "library");
    credFile = join(tempDir, "credentials.bin");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("round-trips TXT and HTML import/list/read/delete while preserving source files", async () => {
    const txtPath = join(tempDir, "my-novel.txt");
    const htmlPath = join(tempDir, "essay.html");
    const txtContent = "It was a bright cold day in April.";
    const htmlContent = "<h1>Essay</h1><p>Hello Lector</p>";
    writeFileSync(txtPath, txtContent, "utf8");
    writeFileSync(htmlPath, htmlContent, "utf8");

    const { invoke } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
    });

    const importTxt = (await invoke("library:importBook", { sourcePath: txtPath })) as {
      ok: true;
      data: { bookId: string; originalFilename: string; format: string; sizeBytes: number };
    };
    expect(importTxt.ok).toBe(true);
    expect(importTxt.data.originalFilename).toBe("my-novel.txt");
    expect(importTxt.data.format).toBe("txt");
    expect(importTxt.data.sizeBytes).toBe(Buffer.byteLength(txtContent, "utf8"));
    expect(JSON.stringify(importTxt.data)).not.toContain(tempDir);

    const importHtml = (await invoke("library:importBook", { sourcePath: htmlPath })) as {
      ok: true;
      data: { bookId: string; originalFilename: string; format: string };
    };
    expect(importHtml.ok).toBe(true);
    expect(importHtml.data.originalFilename).toBe("essay.html");
    expect(importHtml.data.format).toBe("html");
    expect(JSON.stringify(importHtml.data)).not.toContain(tempDir);

    const listRes = (await invoke("library:listBooks")) as {
      ok: true;
      data: Array<{ bookId: string; originalFilename: string }>;
    };
    expect(listRes.ok).toBe(true);
    expect(listRes.data.map((b) => b.originalFilename).sort()).toEqual([
      "essay.html",
      "my-novel.txt",
    ]);

    const readTxt = (await invoke("library:readBook", { bookId: importTxt.data.bookId })) as {
      ok: true;
      data: { bookId: string; originalFilename: string; format: string; content: string };
    };
    expect(readTxt).toEqual({
      ok: true,
      data: {
        bookId: importTxt.data.bookId,
        originalFilename: "my-novel.txt",
        format: "txt",
        content: txtContent,
      },
    });

    const readHtml = (await invoke("library:readBook", { bookId: importHtml.data.bookId })) as {
      ok: true;
      data: { content: string };
    };
    expect(readHtml.ok).toBe(true);
    expect(readHtml.data.content).toBe(htmlContent);

    const delRes = (await invoke("library:deleteBook", { bookId: importTxt.data.bookId })) as {
      ok: true;
      data: { deleted: boolean };
    };
    expect(delRes).toEqual({ ok: true, data: { deleted: true } });

    // Original source file MUST remain untouched on disk
    expect(existsSync(txtPath)).toBe(true);
    expect(readFileSync(txtPath, "utf8")).toBe(txtContent);

    const listAfter = (await invoke("library:listBooks")) as {
      ok: true;
      data: Array<{ bookId: string }>;
    };
    expect(listAfter.data).toHaveLength(1);
    expect(listAfter.data[0]?.bookId).toBe(importHtml.data.bookId);
  });

  it("rejects traversal bookId, symlink import, and unknown file extension cleanly", async () => {
    const realFile = join(tempDir, "real.txt");
    const symlinkFile = join(tempDir, "link.txt");
    const badExtFile = join(tempDir, "malware.exe");
    writeFileSync(realFile, "content", "utf8");
    symlinkSync(realFile, symlinkFile);
    writeFileSync(badExtFile, "mz", "utf8");

    const { invoke } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
    });

    const traversalRead = await invoke("library:readBook", { bookId: "../../etc/passwd" });
    expect(traversalRead).toMatchObject({ ok: false, error: { code: "INVALID_PAYLOAD" } });

    const traversalDelete = await invoke("library:deleteBook", { bookId: "../index.json" });
    expect(traversalDelete).toMatchObject({ ok: false, error: { code: "INVALID_PAYLOAD" } });

    const symlinkImport = await invoke("library:importBook", { sourcePath: symlinkFile });
    expect(symlinkImport).toEqual({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Desktop operation failed" },
    });

    const badExtImport = await invoke("library:importBook", { sourcePath: badExtFile });
    expect(badExtImport).toEqual({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Desktop operation failed" },
    });

    const listRes = (await invoke("library:listBooks")) as { ok: true; data: unknown[] };
    expect(listRes).toEqual({ ok: true, data: [] });
  });

  it("reports session_only on Linux basic_text and os_encrypted when available", async () => {
    const basicTextHarness = setupWiredIpc({
      libraryDir,
      credFile,
      platform: "linux",
      safeStorage: createMockSafeStorage({ available: true, backend: "basic_text" }),
    });
    const basicStatus = (await basicTextHarness.invoke("auth:getStorageStatus")) as {
      ok: true;
      data: { mode: string; backend?: string; persistentAllowed: boolean; warning?: string };
    };
    expect(basicStatus.ok).toBe(true);
    expect(basicStatus.data.mode).toBe("session_only");
    expect(basicStatus.data.backend).toBe("basic_text");
    expect(basicStatus.data.persistentAllowed).toBe(false);
    expect(basicStatus.data.warning).toBeTruthy();

    const encryptedHarness = setupWiredIpc({
      libraryDir,
      credFile,
      platform: "linux",
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
    });
    const encStatus = (await encryptedHarness.invoke("auth:getStorageStatus")) as {
      ok: true;
      data: { mode: string; backend?: string; persistentAllowed: boolean };
    };
    expect(encStatus.ok).toBe(true);
    expect(encStatus.data.mode).toBe("os_encrypted");
    expect(encStatus.data.backend).toBe("gnome_libsecret");
    expect(encStatus.data.persistentAllowed).toBe(true);
  });

  it("returns unconfigured when GOOGLE_DESKTOP_CLIENT_ID is unset", async () => {
    const { invoke } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
    });

    const result = await invoke("auth:startOAuth");
    expect(result).toEqual({
      ok: true,
      data: {
        status: "unconfigured",
        errorCode: "OAUTH_NOT_CONFIGURED",
      },
    });
  });

  it("fails closed as unconfigured when onOAuthCallback is not supplied", async () => {
    const openExternalUrl = vi.fn();
    const { invoke } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      googleDesktopClientId: "test-client-id.apps.googleusercontent.com",
      openExternalUrl,
    });

    const result = await invoke("auth:startOAuth");
    expect(result).toEqual({
      ok: true,
      data: {
        status: "unconfigured",
        errorCode: "OAUTH_NOT_CONFIGURED",
      },
    });
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it("completes PKCE loopback OAuth on matching state and rejects mismatching state", async () => {
    const onOAuthCallback = vi.fn<
      (params: {
        code: string;
        codeVerifier: string;
        redirectUri: string;
        state: string;
      }) => Promise<void>
    >(async () => {});
    let capturedAuthUrl = "";

    const matchingHarness = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      googleDesktopClientId: "test-client-id.apps.googleusercontent.com",
      oauthTimeoutMs: 5_000,
      onOAuthCallback,
      openExternalUrl: async (authUrl) => {
        capturedAuthUrl = authUrl;
        const parsed = new URL(authUrl);
        const redirectUri = parsed.searchParams.get("redirect_uri");
        const state = parsed.searchParams.get("state");
        if (!redirectUri || !state) {
          throw new Error("Missing redirect_uri or state");
        }
        const callbackUrl = new URL(redirectUri);
        callbackUrl.searchParams.set("code", "mock-auth-code-123");
        callbackUrl.searchParams.set("state", state);
        const resp = await fetch(callbackUrl);
        expect(resp.status).toBe(200);
      },
    });

    const okResult = await matchingHarness.invoke("auth:startOAuth");
    expect(okResult).toEqual({ ok: true, data: { status: "completed" } });
    expect(onOAuthCallback).toHaveBeenCalledTimes(1);

    const parsedAuth = new URL(capturedAuthUrl);
    const callArg = onOAuthCallback.mock.calls[0]?.[0];
    expect(callArg?.code).toBe("mock-auth-code-123");
    expect(callArg?.state).toBe(parsedAuth.searchParams.get("state"));
    if (!callArg) {
      throw new Error("Expected OAuth callback arg");
    }
    const expectedChallenge = createHash("sha256")
      .update(callArg.codeVerifier, "ascii")
      .digest("base64url");
    expect(parsedAuth.searchParams.get("code_challenge")).toBe(expectedChallenge);
    expect(parsedAuth.searchParams.get("code_challenge_method")).toBe("S256");

    const mismatchCallback = vi.fn(async () => {});
    const mismatchHarness = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      googleDesktopClientId: "test-client-id.apps.googleusercontent.com",
      oauthTimeoutMs: 5_000,
      onOAuthCallback: mismatchCallback,
      openExternalUrl: async (authUrl) => {
        const parsed = new URL(authUrl);
        const redirectUri = parsed.searchParams.get("redirect_uri");
        if (!redirectUri) {
          throw new Error("Missing redirect_uri");
        }
        const callbackUrl = new URL(redirectUri);
        callbackUrl.searchParams.set("code", "mock-auth-code-999");
        callbackUrl.searchParams.set("state", "tampered-wrong-state");
        const resp = await fetch(callbackUrl);
        expect(resp.status).toBe(400);
      },
    });

    const failResult = await mismatchHarness.invoke("auth:startOAuth");
    expect(failResult).toEqual({
      ok: true,
      data: {
        status: "failed",
        errorCode: "OAUTH_FAILED",
      },
    });
    expect(mismatchCallback).not.toHaveBeenCalled();
  });

  it("exchangeDesktopOAuthWithApi persists encrypted session, uses memory-only on Linux basic_text, and fails closed cleanly", async () => {
    const fetchOk = vi.fn<typeof fetch>(async () => {
      const headers = new Headers({ "Content-Type": "application/json" });
      headers.append(
        "Set-Cookie",
        "__Host-lector_session=sess-tok-encrypted; Path=/; HttpOnly; Secure; SameSite=Lax",
      );
      return new Response(JSON.stringify({ data: { csrfToken: "csrf-tok-1" } }), {
        status: 200,
        headers,
      });
    });

    const encCredFile = join(tempDir, "enc-creds.bin");
    const encStore = createDesktopCredentialStore({
      adapter: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      filePath: encCredFile,
      platform: "linux",
    });

    const okRes = await exchangeDesktopOAuthWithApi({
      apiOrigin: "https://api.lector.example",
      code: "code-123",
      codeVerifier: "v".repeat(64),
      redirectUri: "http://127.0.0.1:49152/cb",
      state: "state-123",
      credentialStore: encStore,
      fetchImpl: fetchOk,
    });
    expect(okRes).toEqual({ ok: true });
    expect(encStore.getToken("session")).toBe("sess-tok-encrypted");
    expect(encStore.getToken("csrf")).toBe("csrf-tok-1");
    expect(existsSync(encCredFile)).toBe(true);
    expect(fetchOk).toHaveBeenCalledTimes(1);
    const firstCall = fetchOk.mock.calls[0];
    if (!firstCall) {
      throw new Error("Expected fetchOk call");
    }
    const [url, init] = firstCall;
    expect(url).toBe("https://api.lector.example/api/v1/auth/google/desktop-exchange");
    expect(init?.redirect).toBe("error");

    const memCredFile = join(tempDir, "mem-creds.bin");
    const memStore = createDesktopCredentialStore({
      adapter: createMockSafeStorage({ available: true, backend: "basic_text" }),
      filePath: memCredFile,
      platform: "linux",
    });
    const memRes = await exchangeDesktopOAuthWithApi({
      apiOrigin: "http://127.0.0.1:3001",
      code: "code-456",
      codeVerifier: "w".repeat(64),
      redirectUri: "http://127.0.0.1:49152/cb",
      state: "state-456",
      credentialStore: memStore,
      fetchImpl: fetchOk,
    });
    expect(memRes).toEqual({ ok: true });
    expect(memStore.getToken("session")).toBe("sess-tok-encrypted");
    expect(existsSync(memCredFile)).toBe(false);

    const failFetch = vi.fn<typeof fetch>(async () => new Response("nope", { status: 401 }));
    const failStore = createDesktopCredentialStore({
      adapter: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      filePath: join(tempDir, "fail-creds.bin"),
      platform: "linux",
    });
    const failRes = await exchangeDesktopOAuthWithApi({
      apiOrigin: "https://api.lector.example",
      code: "code-789",
      codeVerifier: "x".repeat(64),
      redirectUri: "http://127.0.0.1:49152/cb",
      state: "state-789",
      credentialStore: failStore,
      fetchImpl: failFetch,
    });
    expect(failRes).toEqual({ ok: false, errorCode: "API_EXCHANGE_FAILED" });
    expect(failStore.getToken("session")).toBeNull();

    const unconfiguredFetch = vi.fn<typeof fetch>();
    const unconfiguredRes = await exchangeDesktopOAuthWithApi({
      apiOrigin: "",
      code: "code-000",
      codeVerifier: "y".repeat(64),
      redirectUri: "http://127.0.0.1:49152/cb",
      state: "state-000",
      credentialStore: failStore,
      fetchImpl: unconfiguredFetch,
    });
    expect(unconfiguredRes).toEqual({ ok: false, errorCode: "API_ORIGIN_NOT_CONFIGURED" });
    expect(unconfiguredFetch).not.toHaveBeenCalled();

    const insecureRes = await exchangeDesktopOAuthWithApi({
      apiOrigin: "http://api.lector.example",
      code: "code-000",
      codeVerifier: "y".repeat(64),
      redirectUri: "http://127.0.0.1:49152/cb",
      state: "state-000",
      credentialStore: failStore,
      fetchImpl: unconfiguredFetch,
    });
    expect(insecureRes).toEqual({ ok: false, errorCode: "API_ORIGIN_NOT_CONFIGURED" });
    expect(unconfiguredFetch).not.toHaveBeenCalled();
  });

  it("fails closed with API_ORIGIN_NOT_CONFIGURED when apiOrigin is missing before opening browser", async () => {
    const openExternalUrl = vi.fn();
    const { invoke } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      googleDesktopClientId: "test-client-id.apps.googleusercontent.com",
      apiOrigin: "",
      openExternalUrl,
      onOAuthCallback: async () => {},
    });

    const result = await invoke("auth:startOAuth");
    expect(result).toEqual({
      ok: true,
      data: {
        status: "unconfigured",
        errorCode: "API_ORIGIN_NOT_CONFIGURED",
      },
    });
    expect(openExternalUrl).not.toHaveBeenCalled();
  });
});
