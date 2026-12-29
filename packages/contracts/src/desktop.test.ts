import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DESKTOP_IPC_CHANNELS,
  DESKTOP_IPC_EVENTS,
  DesktopAppInfoSchema,
  DesktopAuthStorageStatusSchema,
  DesktopBookContentSchema,
  DesktopBookFormatSchema,
  DesktopCredentialStorageModeSchema,
  DesktopDeleteBookRequestSchema,
  DesktopGoogleExchangeRequestSchema,
  DesktopImportBookBytesRequestSchema,
  DesktopImportBookRequestSchema,
  DesktopIpcErrorSchema,
  DesktopLibraryBookSchema,
  DesktopLibraryInfoSchema,
  DesktopOAuthStartResultSchema,
  DesktopOpenFolderRequestSchema,
  DesktopReadBookRequestSchema,
  DesktopWindowStateSchema,
  createDesktopIpcResultSchema,
} from "./index.js";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_SHA256 = "a".repeat(64);
const VALID_VERIFIER_43 = "v".repeat(43);
const VALID_VERIFIER_128 = "V".repeat(128);

describe("desktop contracts", () => {
  it("freezes DESKTOP_IPC_CHANNELS allowlist", () => {
    expect(Object.isFrozen(DESKTOP_IPC_CHANNELS)).toBe(true);
    expect(DESKTOP_IPC_CHANNELS).toEqual([
      "app:getInfo",
      "library:listBooks",
      "library:importBook",
      "library:readBook",
      "library:deleteBook",
      "auth:getStorageStatus",
      "auth:startOAuth",
      "auth:getSessionStatus",
      "auth:signOut",
      "library:getInfo",
      "library:openFolder",
      "library:importBytes",
      "window:minimize",
      "window:maximize",
      "window:close",
      "window:reload",
      "window:isMaximized",
    ]);
  });

  it("freezes DESKTOP_IPC_EVENTS allowlist", () => {
    expect(Object.isFrozen(DESKTOP_IPC_EVENTS)).toBe(true);
    expect(DESKTOP_IPC_EVENTS).toEqual(["window:maximizedChanged"]);
  });

  it("validates DesktopAppInfoSchema with signingStatus unsigned_alpha and rejects unknown fields", () => {
    const valid = {
      appName: "Lector",
      version: "0.1.0",
      platform: "linux",
      arch: "x64",
      electronVersion: "35.0.0",
      isPackaged: false,
      signingStatus: "unsigned_alpha",
    };

    expect(DesktopAppInfoSchema.safeParse(valid).success).toBe(true);
    expect(DesktopAppInfoSchema.safeParse({ ...valid, signingStatus: "signed" }).success).toBe(
      false,
    );
    expect(DesktopAppInfoSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
  });

  it("validates DesktopBookFormatSchema", () => {
    for (const fmt of ["txt", "epub", "pdf", "html"]) {
      expect(DesktopBookFormatSchema.safeParse(fmt).success).toBe(true);
    }
    expect(DesktopBookFormatSchema.safeParse("mobi").success).toBe(false);
  });

  it("validates DesktopLibraryBookSchema and rejects traversal/null-byte filenames and unknown fields", () => {
    const valid = {
      bookId: VALID_UUID,
      originalFilename: "dune.epub",
      format: "epub",
      sizeBytes: 1024,
      sha256: VALID_SHA256,
      importedAt: "2026-12-28T06:00:00.000Z",
      title: "Dune",
      author: "Frank Herbert",
    };

    expect(DesktopLibraryBookSchema.safeParse(valid).success).toBe(true);
    expect(
      DesktopLibraryBookSchema.safeParse({ ...valid, originalFilename: "../secret.epub" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryBookSchema.safeParse({ ...valid, originalFilename: "a/b.epub" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryBookSchema.safeParse({ ...valid, originalFilename: "a\\b.epub" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryBookSchema.safeParse({ ...valid, originalFilename: "bad\0name.epub" }).success,
    ).toBe(false);
    expect(DesktopLibraryBookSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
  });

  it("validates DesktopImportBookRequestSchema optional sourcePath and rejects null bytes and unknown fields", () => {
    expect(DesktopImportBookRequestSchema.safeParse({}).success).toBe(true);
    expect(
      DesktopImportBookRequestSchema.safeParse({ sourcePath: "/home/user/books/novel.epub" })
        .success,
    ).toBe(true);
    expect(
      DesktopImportBookRequestSchema.safeParse({ sourcePath: "/home/user/bad\0.epub" }).success,
    ).toBe(false);
    expect(DesktopImportBookRequestSchema.safeParse({ sourcePath: "" }).success).toBe(false);
    expect(DesktopImportBookRequestSchema.safeParse({ unknown: true }).success).toBe(false);
  });

  it("validates DesktopReadBookRequestSchema and DesktopDeleteBookRequestSchema strictly", () => {
    expect(DesktopReadBookRequestSchema.safeParse({ bookId: VALID_UUID }).success).toBe(true);
    expect(DesktopReadBookRequestSchema.safeParse({ bookId: "not-a-uuid" }).success).toBe(false);
    expect(DesktopReadBookRequestSchema.safeParse({ bookId: VALID_UUID, extra: "x" }).success).toBe(
      false,
    );

    expect(DesktopDeleteBookRequestSchema.safeParse({ bookId: VALID_UUID }).success).toBe(true);
    expect(
      DesktopDeleteBookRequestSchema.safeParse({ bookId: VALID_UUID, force: true }).success,
    ).toBe(false);
  });

  it("validates DesktopCredentialStorageModeSchema and DesktopAuthStorageStatusSchema", () => {
    expect(DesktopCredentialStorageModeSchema.safeParse("os_encrypted").success).toBe(true);
    expect(DesktopCredentialStorageModeSchema.safeParse("session_only").success).toBe(true);
    expect(DesktopCredentialStorageModeSchema.safeParse("plaintext").success).toBe(false);

    expect(
      DesktopAuthStorageStatusSchema.safeParse({
        mode: "os_encrypted",
        backend: "gnome_libsecret",
        persistentAllowed: true,
      }).success,
    ).toBe(true);

    expect(
      DesktopAuthStorageStatusSchema.safeParse({
        mode: "session_only",
        backend: "basic_text",
        persistentAllowed: false,
        warning: "OS keyring unavailable; tokens kept in memory only.",
      }).success,
    ).toBe(true);

    expect(
      DesktopAuthStorageStatusSchema.safeParse({
        mode: "session_only",
        persistentAllowed: false,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("validates DesktopOAuthStartResultSchema strictly", () => {
    for (const status of ["completed", "cancelled", "failed", "unconfigured"]) {
      expect(DesktopOAuthStartResultSchema.safeParse({ status }).success).toBe(true);
    }
    expect(
      DesktopOAuthStartResultSchema.safeParse({ status: "failed", errorCode: "TIMEOUT" }).success,
    ).toBe(true);
    expect(DesktopOAuthStartResultSchema.safeParse({ status: "pending" }).success).toBe(false);
    expect(DesktopOAuthStartResultSchema.safeParse({ status: "completed", extra: 1 }).success).toBe(
      false,
    );
  });

  it("validates DesktopGoogleExchangeRequestSchema loopback redirectUri and PKCE codeVerifier bounds", () => {
    const base = {
      code: "auth-code-123",
      codeVerifier: VALID_VERIFIER_43,
      redirectUri: "http://127.0.0.1:43210/callback",
      state: "single-use-state-token",
    };

    expect(DesktopGoogleExchangeRequestSchema.safeParse(base).success).toBe(true);
    expect(
      DesktopGoogleExchangeRequestSchema.safeParse({
        ...base,
        codeVerifier: VALID_VERIFIER_128,
        redirectUri: "http://[::1]:54321/callback",
        deviceName: "Linux Laptop",
      }).success,
    ).toBe(true);

    // Reject non-loopback / insecure / malformed redirect URIs
    for (const badUri of [
      "https://evil.com/callback",
      "http://0.0.0.0:1234/callback",
      "http://localhost:1234/callback",
      "https://127.0.0.1:1234/callback",
      "http://127.0.0.1/callback",
      "http://127.0.0.1:1234/callback#frag",
    ]) {
      expect(
        DesktopGoogleExchangeRequestSchema.safeParse({ ...base, redirectUri: badUri }).success,
      ).toBe(false);
    }

    // Reject codeVerifier out of bounds (43..128)
    expect(
      DesktopGoogleExchangeRequestSchema.safeParse({ ...base, codeVerifier: "v".repeat(42) })
        .success,
    ).toBe(false);
    expect(
      DesktopGoogleExchangeRequestSchema.safeParse({ ...base, codeVerifier: "v".repeat(129) })
        .success,
    ).toBe(false);

    // Reject unknown fields
    expect(DesktopGoogleExchangeRequestSchema.safeParse({ ...base, extra: true }).success).toBe(
      false,
    );
  });

  it("validates DesktopIpcErrorSchema and createDesktopIpcResultSchema", () => {
    const err = { code: "INVALID_ARGUMENT", message: "Bad input" };
    expect(DesktopIpcErrorSchema.safeParse(err).success).toBe(true);
    expect(DesktopIpcErrorSchema.safeParse({ ...err, stack: "secret" }).success).toBe(false);

    const resultSchema = createDesktopIpcResultSchema(z.object({ okFlag: z.boolean() }).strict());
    expect(resultSchema.safeParse({ ok: true, data: { okFlag: true } }).success).toBe(true);
    expect(resultSchema.safeParse({ ok: false, error: err }).success).toBe(true);
    expect(resultSchema.safeParse({ ok: true, data: { okFlag: true }, extra: 1 }).success).toBe(
      false,
    );
  });

  it("validates DesktopLibraryInfoSchema strictly and rejects null bytes and negative counts", () => {
    const valid = {
      libraryDir: "/home/user/.lector/library",
      userDataDir: "/home/user/.lector",
      bookCount: 3,
      totalBytes: 4096,
      userDataBytes: 8192,
      byFormat: {
        txt: { count: 1, bytes: 1024 },
        epub: { count: 1, bytes: 2048 },
        pdf: { count: 1, bytes: 1024 },
        html: { count: 0, bytes: 0 },
      },
    };
    expect(DesktopLibraryInfoSchema.safeParse(valid).success).toBe(true);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, libraryDir: "" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, libraryDir: "a".repeat(4097) }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, libraryDir: "/bad\0/dir" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, userDataDir: "" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, userDataDir: "/bad\0/data" }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, bookCount: -1 }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, bookCount: 1.5 }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, totalBytes: -10 }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, userDataBytes: -1 }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({
        ...valid,
        byFormat: { txt: { count: 1, bytes: 1024 } },
      }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({
        ...valid,
        byFormat: {
          ...valid.byFormat,
          mobi: { count: 0, bytes: 0 },
        },
      }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({
        ...valid,
        byFormat: {
          ...valid.byFormat,
          txt: { count: -1, bytes: 0 },
        },
      }).success,
    ).toBe(false);
    expect(
      DesktopLibraryInfoSchema.safeParse({ ...valid, extra: true }).success,
    ).toBe(false);
  });

  it("validates DesktopOpenFolderRequestSchema strictly with default library target", () => {
    expect(DesktopOpenFolderRequestSchema.parse({})).toEqual({ target: "library" });
    expect(DesktopOpenFolderRequestSchema.parse({ target: "userData" })).toEqual({
      target: "userData",
    });
    expect(DesktopOpenFolderRequestSchema.safeParse({ target: "home" }).success).toBe(false);
    expect(
      DesktopOpenFolderRequestSchema.safeParse({ target: "library", extra: true }).success,
    ).toBe(false);
  });

  it("validates DesktopImportBookBytesRequestSchema strictly", () => {
    const valid = {
      originalFilename: "dune.epub",
      contentBase64: Buffer.from("epub-bytes").toString("base64"),
      title: "Dune",
      author: "Frank Herbert",
    };
    expect(DesktopImportBookBytesRequestSchema.safeParse(valid).success).toBe(true);
    expect(
      DesktopImportBookBytesRequestSchema.safeParse({
        originalFilename: "note.txt",
        contentBase64: "SGVsbG8=",
      }).success,
    ).toBe(true);
    // Reject traversal / null byte filenames
    expect(
      DesktopImportBookBytesRequestSchema.safeParse({
        ...valid,
        originalFilename: "../secret.epub",
      }).success,
    ).toBe(false);
    expect(
      DesktopImportBookBytesRequestSchema.safeParse({
        ...valid,
        originalFilename: "bad\0.epub",
      }).success,
    ).toBe(false);
    // Reject empty or invalid base64
    expect(
      DesktopImportBookBytesRequestSchema.safeParse({ ...valid, contentBase64: "" }).success,
    ).toBe(false);
    expect(
      DesktopImportBookBytesRequestSchema.safeParse({ ...valid, contentBase64: "not valid!@#$" })
        .success,
    ).toBe(false);
    // Reject extra keys
    expect(
      DesktopImportBookBytesRequestSchema.safeParse({ ...valid, extra: 1 }).success,
    ).toBe(false);
  });

  it("validates DesktopBookContentSchema backward-compatibly and strictly", () => {
    const base = {
      bookId: VALID_UUID,
      originalFilename: "note.txt",
      format: "txt",
      content: "hello",
    };
    expect(DesktopBookContentSchema.safeParse(base).success).toBe(true);
    expect(
      DesktopBookContentSchema.safeParse({
        ...base,
        encoding: "utf8",
      }).success,
    ).toBe(true);
    expect(
      DesktopBookContentSchema.safeParse({
        ...base,
        format: "epub",
        content: "",
        encoding: "base64",
        contentBase64: Buffer.from("PK\x03\x04").toString("base64"),
      }).success,
    ).toBe(true);
    expect(
      DesktopBookContentSchema.safeParse({ ...base, encoding: "latin1" }).success,
    ).toBe(false);
    expect(
      DesktopBookContentSchema.safeParse({ ...base, originalFilename: "../evil.txt" }).success,
    ).toBe(false);
    expect(
      DesktopBookContentSchema.safeParse({ ...base, extra: true }).success,
    ).toBe(false);
  });

  it("validates DesktopWindowStateSchema strictly", () => {
    expect(DesktopWindowStateSchema.safeParse({ isMaximized: true }).success).toBe(true);
    expect(DesktopWindowStateSchema.safeParse({ isMaximized: false }).success).toBe(true);
    expect(DesktopWindowStateSchema.safeParse({ isMaximized: "yes" }).success).toBe(false);
    expect(DesktopWindowStateSchema.safeParse({ isMaximized: true, extra: 1 }).success).toBe(false);
  });
});
