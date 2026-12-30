import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesktopCredentialStore, type SafeStorageAdapter } from "@lector/platform-desktop";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildWebsiteHandoffUrl,
  createDesktopMainHandlers,
  exchangeDesktopHandoffWithApi,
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
  userDataDir?: string;
  credFile: string;
  safeStorage: SafeStorageAdapter;
  platform?: NodeJS.Platform;
  googleDesktopClientId?: string;
  webOrigin?: string;
  apiOrigin?: string;
  openExternalUrl?: (url: string) => Promise<void> | void;
  openFolderPath?: (dirPath: string) => Promise<string>;
  oauthTimeoutMs?: number;
  onOAuthCallback?: (params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    state: string;
  }) => Promise<void>;
  onHandoffCallback?: (params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    state: string;
  }) => Promise<void>;
  onSessionChanged?: (status: { signedIn: boolean }) => void;
  onClearCookies?: () => Promise<void> | void;
  windowControls?: {
    minimize: () => void;
    toggleMaximize: () => boolean;
    close: () => void;
    reload: () => void;
    isMaximized: () => boolean;
  };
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
    userDataDir: options.userDataDir ?? options.libraryDir,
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
    webOrigin: options.webOrigin,
    apiOrigin: options.apiOrigin,
    openExternalUrl: options.openExternalUrl,
    openFolderPath: options.openFolderPath,
    oauthTimeoutMs: options.oauthTimeoutMs,
    onOAuthCallback: options.onOAuthCallback,
    onHandoffCallback: options.onHandoffCallback,
    onSessionChanged: options.onSessionChanged,
    onClearCookies: options.onClearCookies,
    windowControls: options.windowControls,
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
        encoding: "utf8",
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
      error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." },
    });

    const badExtImport = await invoke("library:importBook", { sourcePath: badExtFile });
    expect(badExtImport).toEqual({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." },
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

  it("imports binary epub/pdf via importBytes and reads back real base64 bytes (no placeholder)", async () => {
    const epubBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0xff, 0xfe]);
    const pdfBytes = Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1");

    const { invoke } = setupWiredIpc({
      libraryDir,
      userDataDir: tempDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
    });

    const epubRes = (await invoke("library:importBytes", {
      originalFilename: "novel.epub",
      contentBase64: epubBytes.toString("base64"),
      title: "My Novel",
    })) as { ok: true; data: { bookId: string; format: string; sizeBytes: number } };
    expect(epubRes.ok).toBe(true);
    expect(epubRes.data.format).toBe("epub");
    expect(epubRes.data.sizeBytes).toBe(epubBytes.length);

    const pdfRes = (await invoke("library:importBytes", {
      originalFilename: "paper.pdf",
      contentBase64: pdfBytes.toString("base64"),
    })) as { ok: true; data: { bookId: string; format: string } };
    expect(pdfRes.ok).toBe(true);
    expect(pdfRes.data.format).toBe("pdf");

    const readEpub = (await invoke("library:readBook", { bookId: epubRes.data.bookId })) as {
      ok: true;
      data: {
        bookId: string;
        originalFilename: string;
        format: string;
        content: string;
        encoding: string;
        contentBase64: string;
      };
    };
    expect(readEpub).toEqual({
      ok: true,
      data: {
        bookId: epubRes.data.bookId,
        originalFilename: "novel.epub",
        format: "epub",
        content: "",
        encoding: "base64",
        contentBase64: epubBytes.toString("base64"),
      },
    });

    const readPdf = (await invoke("library:readBook", { bookId: pdfRes.data.bookId })) as {
      ok: true;
      data: { content: string; encoding: string; contentBase64: string };
    };
    expect(readPdf.ok).toBe(true);
    expect(readPdf.data.encoding).toBe("base64");
    expect(readPdf.data.content).toBe("");
    expect(Buffer.from(readPdf.data.contentBase64, "base64")).toEqual(pdfBytes);

    const infoRes = (await invoke("library:getInfo")) as {
      ok: true;
      data: {
        libraryDir: string;
        userDataDir: string;
        bookCount: number;
        totalBytes: number;
        userDataBytes: number;
        byFormat: Record<string, { count: number; bytes: number }>;
      };
    };
    expect(infoRes.ok).toBe(true);
    expect(infoRes.data.libraryDir).toBe(libraryDir);
    expect(infoRes.data.userDataDir).toBe(tempDir);
    expect(infoRes.data.bookCount).toBe(2);
    expect(infoRes.data.totalBytes).toBe(epubBytes.length + pdfBytes.length);
    expect(infoRes.data.byFormat.epub).toEqual({ count: 1, bytes: epubBytes.length });
    expect(infoRes.data.byFormat.pdf).toEqual({ count: 1, bytes: pdfBytes.length });
  });

  it("passes explicit bookId through library:importBytes idempotently and rejects invalid bookId", async () => {
    const explicitId = "550e8400-e29b-41d4-a716-446655440077";
    const bytes = Buffer.from("synced content");

    const { invoke } = setupWiredIpc({
      libraryDir,
      userDataDir: tempDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
    });

    const first = (await invoke("library:importBytes", {
      bookId: explicitId,
      originalFilename: "synced.txt",
      contentBase64: bytes.toString("base64"),
      title: "Synced",
    })) as { ok: true; data: { bookId: string; originalFilename: string } };
    expect(first.ok).toBe(true);
    expect(first.data.bookId).toBe(explicitId);

    const second = (await invoke("library:importBytes", {
      bookId: explicitId,
      originalFilename: "synced.txt",
      contentBase64: bytes.toString("base64"),
      title: "Synced",
    })) as { ok: true; data: { bookId: string } };
    expect(second.ok).toBe(true);
    expect(second.data).toEqual(first.data);

    const readRes = (await invoke("library:readBook", { bookId: explicitId })) as {
      ok: true;
      data: { bookId: string; content: string };
    };
    expect(readRes.ok).toBe(true);
    expect(readRes.data.content).toBe("synced content");

    const invalidRes = await invoke("library:importBytes", {
      bookId: "not-a-uuid",
      originalFilename: "bad.txt",
      contentBase64: bytes.toString("base64"),
    });
    expect(invalidRes).toMatchObject({ ok: false, error: { code: "INVALID_PAYLOAD" } });
  });

  it("restricts library:openFolder strictly to libraryDir or userDataDir", async () => {
    const openedPaths: string[] = [];
    const { invoke } = setupWiredIpc({
      libraryDir,
      userDataDir: tempDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      openFolderPath: async (dirPath) => {
        openedPaths.push(dirPath);
        return "";
      },
    });

    const libRes = await invoke("library:openFolder", { target: "library" });
    expect(libRes).toEqual({ ok: true, data: { opened: true } });

    const dataRes = await invoke("library:openFolder", { target: "userData" });
    expect(dataRes).toEqual({ ok: true, data: { opened: true } });

    expect(openedPaths).toEqual([libraryDir, tempDir]);

    const badRes = await invoke("library:openFolder", { target: "../../etc" });
    expect(badRes).toMatchObject({ ok: false, error: { code: "INVALID_PAYLOAD" } });
    expect(openedPaths).toHaveLength(2);
  });

  it("wires window control IPC handlers cleanly", async () => {
    let maximized = false;
    const windowControls = {
      minimize: vi.fn(),
      toggleMaximize: vi.fn(() => {
        maximized = !maximized;
        return maximized;
      }),
      close: vi.fn(),
      reload: vi.fn(),
      isMaximized: vi.fn(() => maximized),
    };

    const { invoke } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      windowControls,
    });

    expect(await invoke("window:isMaximized")).toEqual({ ok: true, data: { isMaximized: false } });
    expect(await invoke("window:maximize")).toEqual({ ok: true, data: { isMaximized: true } });
    expect(await invoke("window:isMaximized")).toEqual({ ok: true, data: { isMaximized: true } });
    expect(await invoke("window:minimize")).toEqual({ ok: true, data: { ok: true } });
    expect(await invoke("window:reload")).toEqual({ ok: true, data: { ok: true } });
    expect(await invoke("window:close")).toEqual({ ok: true, data: { ok: true } });

    expect(windowControls.minimize).toHaveBeenCalledTimes(1);
    expect(windowControls.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowControls.reload).toHaveBeenCalledTimes(1);
    expect(windowControls.close).toHaveBeenCalledTimes(1);
  });

  it("buildWebsiteHandoffUrl builds strict /desktop-auth URL with S256 PKCE params", () => {
    const url = buildWebsiteHandoffUrl({
      webOrigin: "https://lector.example/",
      redirectUri: "http://127.0.0.1:49152/callback",
      codeChallenge: "a".repeat(43),
      state: "s".repeat(24),
    });
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://lector.example");
    expect(parsed.pathname).toBe("/desktop-auth");
    expect(parsed.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:49152/callback");
    expect(parsed.searchParams.get("state")).toBe("s".repeat(24));
    expect(parsed.searchParams.get("code_challenge")).toBe("a".repeat(43));
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("exchangeDesktopHandoffWithApi parses envelope, stores tokens, and fails closed", async () => {
    const sampleUser = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "active",
      email: "user@example.com",
      displayName: "Reader",
      interests: [],
      preferences: {},
      eligibility: {},
      onboardingComplete: true,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
    };
    const sampleSession = {
      sessionId: "22222222-2222-4222-8222-222222222222",
      platform: "desktop",
      issuedAt: "2026-12-30T00:00:00.000Z",
      expiresAt: "2027-01-30T00:00:00.000Z",
    };

    const fetchOk = vi.fn<typeof fetch>(async () => {
      const headers = new Headers({ "Content-Type": "application/json" });
      headers.append(
        "Set-Cookie",
        "__Host-lector_session=cookie-sess-tok; Path=/; HttpOnly; Secure; SameSite=Lax",
      );
      return new Response(
        JSON.stringify({
          data: {
            authenticated: true,
            user: sampleUser,
            session: sampleSession,
            csrfToken: "csrf-handoff-1",
            sessionToken: "body-sess-tok",
          },
        }),
        { status: 200, headers },
      );
    });

    const store = createDesktopCredentialStore({
      adapter: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      filePath: join(tempDir, "handoff-creds.bin"),
      platform: "linux",
    });

    const res = await exchangeDesktopHandoffWithApi({
      apiOrigin: "https://api.lector.example",
      code: "c".repeat(32),
      codeVerifier: "v".repeat(64),
      redirectUri: "http://127.0.0.1:49152/callback",
      state: "s".repeat(24),
      deviceName: "Linux Desktop",
      credentialStore: store,
      fetchImpl: fetchOk,
    });
    expect(res).toEqual({
      ok: true,
      sessionToken: "body-sess-tok",
      csrfToken: "csrf-handoff-1",
    });
    expect(store.getToken("session")).toBe("body-sess-tok");
    expect(store.getToken("csrf")).toBe("csrf-handoff-1");
    expect(fetchOk.mock.calls[0]?.[0]).toBe(
      "https://api.lector.example/api/v1/auth/desktop/exchange",
    );
    expect(fetchOk.mock.calls[0]?.[1]?.redirect).toBe("error");

    const fetchBad = vi.fn<typeof fetch>(async () => new Response("nope", { status: 401 }));
    const badStore = createDesktopCredentialStore({
      adapter: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      filePath: join(tempDir, "handoff-bad.bin"),
      platform: "linux",
    });
    const badRes = await exchangeDesktopHandoffWithApi({
      apiOrigin: "https://api.lector.example",
      code: "c".repeat(32),
      codeVerifier: "v".repeat(64),
      redirectUri: "http://127.0.0.1:49152/callback",
      state: "s".repeat(24),
      credentialStore: badStore,
      fetchImpl: fetchBad,
    });
    expect(badRes).toEqual({ ok: false, errorCode: "API_EXCHANGE_FAILED" });
    expect(badStore.getToken("session")).toBeNull();
  });

  it("startOAuth prefers website handoff over Google Desktop PKCE and emits auth:sessionChanged on sign-in and sign-out", async () => {
    const onHandoffCallback = vi.fn(async () => {});
    const onOAuthCallback = vi.fn(async () => {});
    const onSessionChanged = vi.fn();
    const onClearCookies = vi.fn(async () => {});
    let capturedUrl = "";

    const { invoke, credentialStore } = setupWiredIpc({
      libraryDir,
      credFile,
      safeStorage: createMockSafeStorage({ available: true, backend: "gnome_libsecret" }),
      googleDesktopClientId: "should-not-be-used.apps.googleusercontent.com",
      webOrigin: "https://lector.example",
      apiOrigin: "https://api.lector.example",
      oauthTimeoutMs: 5_000,
      onHandoffCallback,
      onOAuthCallback,
      onSessionChanged,
      onClearCookies,
      openExternalUrl: async (url) => {
        capturedUrl = url;
        const parsed = new URL(url);
        const redirectUri = parsed.searchParams.get("redirect_uri");
        const state = parsed.searchParams.get("state");
        if (!redirectUri || !state) {
          throw new Error("Missing redirect_uri or state");
        }
        const cb = new URL(redirectUri);
        cb.searchParams.set("code", "h".repeat(32));
        cb.searchParams.set("state", state);
        const resp = await fetch(cb);
        expect(resp.status).toBe(200);
      },
    });

    const startRes = await invoke("auth:startOAuth");
    expect(startRes).toEqual({ ok: true, data: { status: "completed" } });
    expect(capturedUrl.startsWith("https://lector.example/desktop-auth?")).toBe(true);
    expect(onHandoffCallback).toHaveBeenCalledTimes(1);
    expect(onOAuthCallback).not.toHaveBeenCalled();
    expect(onSessionChanged).toHaveBeenCalledWith({ signedIn: true });

    credentialStore.saveToken("session", "tok-123");
    credentialStore.saveToken("csrf", "csrf-123");
    const outRes = await invoke("auth:signOut");
    expect(outRes).toEqual({ ok: true, data: { signedOut: true } });
    expect(credentialStore.getToken("session")).toBeNull();
    expect(credentialStore.getToken("csrf")).toBeNull();
    expect(onClearCookies).toHaveBeenCalledTimes(1);
    expect(onSessionChanged).toHaveBeenCalledWith({ signedIn: false });
  });
});
