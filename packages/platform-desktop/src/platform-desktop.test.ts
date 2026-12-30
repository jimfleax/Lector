import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type SafeStorageAdapter,
  DuplicateDesktopBookError,
  buildGoogleDesktopAuthUrl,
  createDesktopCredentialStore,
  deleteLibraryBook,
  generateOAuthState,
  generatePkcePair,
  getDirectorySizeBytes,
  getLibraryInfo,
  importBookFromBytes,
  importBookFromPath,
  isAllowedIpcChannel,
  listLibraryBooks,
  readLibraryBookBytes,
  startLoopbackOAuthServer,
  validateIpcPayload,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("library-fs", () => {
  it("imports TXT, EPUB, PDF, and HTML atomically with sanitized originalFilename and exact sha256", () => {
    const srcDir = makeTempDir("lector-src-");
    const libDir = makeTempDir("lector-lib-");

    const fixtures = [
      { name: "note.txt", content: Buffer.from("Hello Lector TXT"), format: "txt" },
      { name: "book.epub", content: Buffer.from("PK\x03\x04epub-bytes"), format: "epub" },
      { name: "doc.pdf", content: Buffer.from("%PDF-1.7\nbody"), format: "pdf" },
      { name: "page.html", content: Buffer.from("<html><body>Hi</body></html>"), format: "html" },
    ] as const;

    for (const fixture of fixtures) {
      const sourcePath = join(srcDir, fixture.name);
      writeFileSync(sourcePath, fixture.content);

      const imported = importBookFromPath(libDir, sourcePath);
      const expectedHash = createHash("sha256").update(fixture.content).digest("hex");

      expect(imported.originalFilename).toBe(fixture.name);
      expect(imported.format).toBe(fixture.format);
      expect(imported.sizeBytes).toBe(fixture.content.byteLength);
      expect(imported.sha256).toBe(expectedHash);

      const managedPath = join(libDir, `${imported.bookId}.${fixture.format}`);
      expect(existsSync(managedPath)).toBe(true);
      expect(statSync(managedPath).mode & 0o777).toBe(0o600);
      expect(readLibraryBookBytes(libDir, imported.bookId)).toEqual(fixture.content);
    }

    const listed = listLibraryBooks(libDir);
    expect(listed).toHaveLength(4);
    const indexRaw = readFileSync(join(libDir, "index.json"), "utf8");
    expect(indexRaw).not.toContain(srcDir);
  });

  it("preserves original source file when deleting a managed book", () => {
    const srcDir = makeTempDir("lector-src-");
    const libDir = makeTempDir("lector-lib-");
    const sourcePath = join(srcDir, "keep-me.txt");
    writeFileSync(sourcePath, "original content");

    const imported = importBookFromPath(libDir, sourcePath);
    expect(deleteLibraryBook(libDir, imported.bookId)).toBe(true);
    expect(deleteLibraryBook(libDir, imported.bookId)).toBe(false);
    expect(listLibraryBooks(libDir)).toHaveLength(0);
    expect(existsSync(sourcePath)).toBe(true);
    expect(readFileSync(sourcePath, "utf8")).toBe("original content");
  });

  it("rejects symlinks, unsupported extensions, null bytes, oversized files, and traversal IDs", () => {
    const srcDir = makeTempDir("lector-src-");
    const libDir = makeTempDir("lector-lib-");

    const realTxt = join(srcDir, "real.txt");
    writeFileSync(realTxt, "real");
    const linkPath = join(srcDir, "link.txt");
    symlinkSync(realTxt, linkPath);
    expect(() => importBookFromPath(libDir, linkPath)).toThrow(/symlink/i);

    const exePath = join(srcDir, "evil.exe");
    writeFileSync(exePath, "MZ");
    expect(() => importBookFromPath(libDir, exePath)).toThrow(/extension/i);

    expect(() => importBookFromPath(libDir, `${realTxt}\0.txt`)).toThrow(/null/i);

    const bigPath = join(srcDir, "big.txt");
    writeFileSync(bigPath, Buffer.alloc(128, 65));
    expect(() => importBookFromPath(libDir, bigPath, { maxBytes: 64 })).toThrow(/size/i);

    expect(() => readLibraryBookBytes(libDir, "../index.json")).toThrow(/bookId/i);
    expect(() => deleteLibraryBook(libDir, "../../etc/passwd")).toThrow(/bookId/i);
    expect(() => readLibraryBookBytes(libDir, "not-a-uuid")).toThrow(/bookId/i);
  });

  it("rejects duplicate file imports by size and SHA-256 hash without writing extra files", () => {
    const srcDir = makeTempDir("lector-src-");
    const libDir = makeTempDir("lector-lib-");

    const fileA = join(srcDir, "original.txt");
    const fileB = join(srcDir, "renamed-copy.txt");
    const sameSizeDiff = join(srcDir, "same-size-diff.txt");
    writeFileSync(fileA, "Exact same content!");
    writeFileSync(fileB, "Exact same content!");
    writeFileSync(sameSizeDiff, "Exact same contenz!");

    const first = importBookFromPath(libDir, fileA);
    expect(listLibraryBooks(libDir)).toHaveLength(1);

    // Same bytes under a different filename must be rejected without mutating library.
    expect(() => importBookFromPath(libDir, fileB)).toThrow(DuplicateDesktopBookError);
    expect(listLibraryBooks(libDir)).toHaveLength(1);

    // Same byte length but different content MUST be allowed.
    const second = importBookFromPath(libDir, sameSizeDiff);
    expect(second.bookId).not.toBe(first.bookId);
    expect(listLibraryBooks(libDir)).toHaveLength(2);

    // After deletion, re-importing the original file succeeds.
    expect(deleteLibraryBook(libDir, first.bookId)).toBe(true);
    const reimported = importBookFromPath(libDir, fileB);
    expect(reimported.sha256).toBe(first.sha256);
    expect(listLibraryBooks(libDir)).toHaveLength(2);
  });

  it("imports bytes atomically with format/filename validation, sha256, and duplicate detection", () => {
    const libDir = makeTempDir("lector-bytes-");
    const content = Buffer.from("PK\x03\x04binary-epub-content");
    const expectedHash = createHash("sha256").update(content).digest("hex");

    const imported = importBookFromBytes(libDir, {
      originalFilename: "sample.epub",
      bytes: content,
      title: "Sample EPUB",
      author: "Author Name",
    });

    expect(imported.originalFilename).toBe("sample.epub");
    expect(imported.format).toBe("epub");
    expect(imported.sizeBytes).toBe(content.byteLength);
    expect(imported.sha256).toBe(expectedHash);
    expect(imported.title).toBe("Sample EPUB");
    expect(imported.author).toBe("Author Name");
    expect(readLibraryBookBytes(libDir, imported.bookId)).toEqual(content);
    expect(statSync(join(libDir, `${imported.bookId}.epub`)).mode & 0o777).toBe(0o600);

    // Duplicate bytes rejected
    expect(() =>
      importBookFromBytes(libDir, {
        originalFilename: "copy.epub",
        bytes: content,
      }),
    ).toThrow(DuplicateDesktopBookError);

    // Reject traversal, path separators, null bytes, unsupported extensions
    expect(() =>
      importBookFromBytes(libDir, {
        originalFilename: "../evil.epub",
        bytes: Buffer.from("x"),
      }),
    ).toThrow(/filename/i);
    expect(() =>
      importBookFromBytes(libDir, {
        originalFilename: "dir/evil.txt",
        bytes: Buffer.from("x"),
      }),
    ).toThrow(/filename/i);
    expect(() =>
      importBookFromBytes(libDir, {
        originalFilename: "bad\0.txt",
        bytes: Buffer.from("x"),
      }),
    ).toThrow(/null/i);
    expect(() =>
      importBookFromBytes(libDir, {
        originalFilename: "evil.exe",
        bytes: Buffer.from("MZ"),
      }),
    ).toThrow(/extension/i);
  });

  it("supports explicit idempotent bookId in importBookFromBytes and rejects invalid bookId", () => {
    const libDir = makeTempDir("lector-explicit-id-");
    const explicitId = "550e8400-e29b-41d4-a716-446655440099";
    const content = Buffer.from("Cloud synced book bytes");

    const first = importBookFromBytes(libDir, {
      bookId: explicitId,
      originalFilename: "cloud-book.txt",
      bytes: content,
      title: "Cloud Book",
    });

    expect(first.bookId).toBe(explicitId);
    expect(existsSync(join(libDir, `${explicitId}.txt`))).toBe(true);
    expect(readLibraryBookBytes(libDir, explicitId)).toEqual(content);

    // Re-importing same explicit bookId returns existing record idempotently
    const second = importBookFromBytes(libDir, {
      bookId: explicitId,
      originalFilename: "cloud-book-renamed.txt",
      bytes: content,
      title: "Ignored Rename",
    });

    expect(second).toEqual(first);
    expect(listLibraryBooks(libDir)).toHaveLength(1);

    // Invalid non-UUID bookId rejected
    expect(() =>
      importBookFromBytes(libDir, {
        bookId: "not-a-uuid",
        originalFilename: "bad-id.txt",
        bytes: Buffer.from("bad"),
      }),
    ).toThrow(/bookId/i);
  });

  it("calculates directory size safely with getDirectorySizeBytes skipping symlinks and ENOENT", () => {
    expect(getDirectorySizeBytes(join(tmpdir(), "lector-nonexistent-dir-99999"))).toBe(0);

    const rootDir = makeTempDir("lector-dirsize-");
    const subDir = join(rootDir, "nested");
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(rootDir, "root.bin"), Buffer.alloc(10, 1));
    writeFileSync(join(subDir, "child.bin"), Buffer.alloc(25, 2));

    // Symlink pointing outside should be ignored
    const outsideDir = makeTempDir("lector-outside-");
    const outsideFile = join(outsideDir, "big.bin");
    writeFileSync(outsideFile, Buffer.alloc(500, 3));
    symlinkSync(outsideFile, join(rootDir, "link.bin"));
    symlinkSync(outsideDir, join(rootDir, "link-dir"));

    expect(getDirectorySizeBytes(rootDir)).toBe(35);
  });

  it("reports full library and userData metrics from getLibraryInfo", () => {
    const userDataDir = makeTempDir("lector-userdata-");
    const libDir = join(userDataDir, "library");
    writeFileSync(join(userDataDir, "settings.json"), Buffer.from("{}"));

    expect(getLibraryInfo(libDir, userDataDir)).toEqual({
      libraryDir: libDir,
      userDataDir,
      bookCount: 0,
      totalBytes: 0,
      userDataBytes: 2,
      byFormat: {
        txt: { count: 0, bytes: 0 },
        epub: { count: 0, bytes: 0 },
        pdf: { count: 0, bytes: 0 },
        html: { count: 0, bytes: 0 },
      },
    });

    const a = Buffer.from("alpha");
    const b = Buffer.from("beta-gamma");
    importBookFromBytes(libDir, { originalFilename: "a.txt", bytes: a });
    importBookFromBytes(libDir, { originalFilename: "b.html", bytes: b });

    const info = getLibraryInfo(libDir, userDataDir);
    expect(info.libraryDir).toBe(libDir);
    expect(info.userDataDir).toBe(userDataDir);
    expect(info.bookCount).toBe(2);
    expect(info.totalBytes).toBe(a.byteLength + b.byteLength);
    expect(info.userDataBytes).toBeGreaterThanOrEqual(2 + a.byteLength + b.byteLength);
    expect(info.byFormat).toEqual({
      txt: { count: 1, bytes: a.byteLength },
      epub: { count: 0, bytes: 0 },
      pdf: { count: 0, bytes: 0 },
      html: { count: 1, bytes: b.byteLength },
    });
  });
});

describe("credential-store", () => {
  function createMockAdapter(overrides: Partial<SafeStorageAdapter> = {}): SafeStorageAdapter {
    return {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => "gnome_libsecret",
      encryptString: (value: string) => Buffer.from(Buffer.from(value, "utf8").toString("base64")),
      decryptString: (buf: Uint8Array) =>
        Buffer.from(Buffer.from(buf).toString("utf8"), "base64").toString("utf8"),
      ...overrides,
    };
  }

  it("round-trips encrypted credentials at mode 0o600 when os_encrypted", () => {
    const dir = makeTempDir("lector-cred-");
    const filePath = join(dir, "credentials.bin");
    const adapter = createMockAdapter();

    const store = createDesktopCredentialStore({ adapter, filePath, platform: "linux" });
    expect(store.getStorageStatus()).toEqual({
      mode: "os_encrypted",
      backend: "gnome_libsecret",
      persistentAllowed: true,
    });

    store.saveToken("refreshToken", "super-secret-token");
    expect(existsSync(filePath)).toBe(true);
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
    expect(readFileSync(filePath, "utf8")).not.toContain("super-secret-token");

    const reloaded = createDesktopCredentialStore({ adapter, filePath, platform: "linux" });
    expect(reloaded.getToken("refreshToken")).toBe("super-secret-token");

    reloaded.clearAll();
    expect(reloaded.getToken("refreshToken")).toBeNull();
    expect(existsSync(filePath)).toBe(false);
  });

  it("forces session_only on Linux basic_text backend and never writes to disk", () => {
    const dir = makeTempDir("lector-cred-");
    const filePath = join(dir, "credentials.bin");
    const adapter = createMockAdapter({
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => "basic_text",
    });

    const store = createDesktopCredentialStore({ adapter, filePath, platform: "linux" });
    const status = store.getStorageStatus();
    expect(status.mode).toBe("session_only");
    expect(status.persistentAllowed).toBe(false);
    expect(status.warning).toBeTruthy();

    store.saveToken("accessToken", "mem-only-token");
    expect(store.getToken("accessToken")).toBe("mem-only-token");
    expect(existsSync(filePath)).toBe(false);

    store.clearAll();
    expect(store.getToken("accessToken")).toBeNull();
  });

  it("forces session_only when encryption is unavailable and never writes to disk", () => {
    const dir = makeTempDir("lector-cred-");
    const filePath = join(dir, "credentials.bin");
    const adapter = createMockAdapter({
      isEncryptionAvailable: () => false,
    });

    const store = createDesktopCredentialStore({ adapter, filePath, platform: "darwin" });
    const status = store.getStorageStatus();
    expect(status.mode).toBe("session_only");
    expect(status.persistentAllowed).toBe(false);
    expect(status.warning).toBeTruthy();

    store.saveToken("accessToken", "no-enc-token");
    expect(store.getToken("accessToken")).toBe("no-enc-token");
    expect(existsSync(filePath)).toBe(false);
  });
});

describe("pkce & loopback-oauth", () => {
  it("generates valid S256 PKCE pairs and builds strict Google auth URLs", () => {
    const pair = generatePkcePair();
    expect(pair.method).toBe("S256");
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.codeVerifier.length).toBeLessThanOrEqual(128);
    expect(pair.codeVerifier).toMatch(/^[A-Za-z0-9_-]+$/);

    const expectedChallenge = createHash("sha256")
      .update(pair.codeVerifier, "ascii")
      .digest("base64url");
    expect(pair.codeChallenge).toBe(expectedChallenge);

    const state = generateOAuthState();
    expect(state).toMatch(/^[A-Za-z0-9_-]+$/);

    const url = new URL(
      buildGoogleDesktopAuthUrl({
        clientId: "desktop-client.apps.googleusercontent.com",
        redirectUri: "http://127.0.0.1:43210/oauth/callback",
        codeChallenge: pair.codeChallenge,
        state,
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(pair.codeChallenge);
    expect(url.searchParams.get("state")).toBe(state);

    expect(() =>
      buildGoogleDesktopAuthUrl({
        clientId: "client-id",
        redirectUri: "https://evil.example.com/callback",
        codeChallenge: pair.codeChallenge,
        state,
      }),
    ).toThrow(/loopback/i);
  });

  it("completes a live 127.0.0.1 loopback OAuth callback and closes cleanly", async () => {
    const state = generateOAuthState();
    const server = await startLoopbackOAuthServer({ expectedState: state, timeoutMs: 5000 });
    expect(server.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);

    const responsePromise = fetch(
      `${server.redirectUri}?code=test-auth-code&state=${encodeURIComponent(state)}`,
    );
    const [res, callback] = await Promise.all([responsePromise, server.waitForCallback]);
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toContain("Sign-in <em>complete</em>");
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("prefers-reduced-motion: reduce");
    expect(html).toContain("--ns-accent");
    expect(html).not.toContain('class="pill');
    expect(html).not.toContain('class="divider"');
    expect(html.toLowerCase()).not.toContain("<script");
    expect(callback).toEqual({ code: "test-auth-code", state });
  });

  it("rejects mismatched state with 400 and no script tags", async () => {
    const server = await startLoopbackOAuthServer({
      expectedState: "expected-state-value",
      timeoutMs: 5000,
    });
    const callbackExpect = expect(server.waitForCallback).rejects.toThrow(/state/i);

    const res = await fetch(`${server.redirectUri}?code=abc&state=wrong-state`);
    const html = await res.text();

    expect(res.status).toBe(400);
    expect(html).toContain("Verification <em>failed</em>");
    expect(html.toLowerCase()).not.toContain("<script");
    await callbackExpect;
  });

  it("times out cleanly and closes the loopback server", async () => {
    const server = await startLoopbackOAuthServer({
      expectedState: "timeout-state",
      timeoutMs: 50,
    });
    await expect(server.waitForCallback).rejects.toThrow(/timeout/i);
  });
});

describe("ipc-validators", () => {
  it("allows exact frozen channels and rejects unknown channels", () => {
    expect(isAllowedIpcChannel("app:getInfo")).toBe(true);
    expect(isAllowedIpcChannel("library:importBook")).toBe(true);
    expect(isAllowedIpcChannel("library:readBook")).toBe(true);
    expect(isAllowedIpcChannel("library:deleteBook")).toBe(true);
    expect(isAllowedIpcChannel("auth:signOut")).toBe(true);
    expect(isAllowedIpcChannel("shell:exec")).toBe(false);
    expect(isAllowedIpcChannel("__proto__")).toBe(false);
  });

  it("accepts valid payloads and rejects unknown fields and traversal bookIds", () => {
    const validBookId = "123e4567-e89b-12d3-a456-426614174000";

    expect(validateIpcPayload("app:getInfo", undefined).ok).toBe(true);
    expect(validateIpcPayload("app:getInfo", { extra: true }).ok).toBe(false);

    expect(validateIpcPayload("library:importBook", { sourcePath: "/books/demo.epub" }).ok).toBe(
      true,
    );
    expect(
      validateIpcPayload("library:importBook", { sourcePath: "/books/demo.epub", extra: 1 }).ok,
    ).toBe(false);
    expect(validateIpcPayload("library:importBook", { sourcePath: "/books/a\0b.txt" }).ok).toBe(
      false,
    );

    expect(validateIpcPayload("library:readBook", { bookId: validBookId }).ok).toBe(true);
    expect(validateIpcPayload("library:readBook", { bookId: "../secret" }).ok).toBe(false);
    expect(validateIpcPayload("library:deleteBook", { bookId: validBookId, force: true }).ok).toBe(
      false,
    );
    expect(validateIpcPayload("unknown:channel", {}).ok).toBe(false);
  });
});
