import { describe, expect, it, vi } from "vitest";
import {
  type DesktopBookContent,
  type LectorDesktopBridge,
  getDesktopBridge,
} from "./desktop-bridge.js";

function makeMockBridge(overrides: Partial<LectorDesktopBridge> = {}): LectorDesktopBridge {
  return {
    isElectron: true,
    getAppInfo: vi.fn(async () => ({
      ok: true as const,
      data: {
        appName: "Lector",
        version: "0.1.0",
        platform: "linux" as const,
        arch: "x64" as const,
        electronVersion: "45.8.2",
        isPackaged: false,
        signingStatus: "unsigned_alpha" as const,
      },
    })),
    listBooks: vi.fn(async () => ({ ok: true as const, data: [] })),
    importBook: vi.fn(async () => ({ ok: true as const, data: null })),
    importBookBytes: vi.fn(async (req) => ({
      ok: true as const,
      data: {
        bookId: "bk_2",
        originalFilename: req.originalFilename,
        format: "txt" as const,
        sizeBytes: 5,
        sha256: "a".repeat(64),
        importedAt: "2026-12-29T10:00:00.000Z",
        ...(req.title ? { title: req.title } : {}),
        ...(req.author ? { author: req.author } : {}),
      },
    })),
    getLibraryInfo: vi.fn(async () => ({
      ok: true as const,
      data: {
        libraryDir: "/home/user/.config/Lector/library",
        userDataDir: "/home/user/.config/Lector",
        bookCount: 1,
        totalBytes: 5,
        userDataBytes: 10,
        byFormat: {
          txt: { count: 1, bytes: 5 },
          epub: { count: 0, bytes: 0 },
          pdf: { count: 0, bytes: 0 },
          html: { count: 0, bytes: 0 },
        },
      },
    })),
    openFolder: vi.fn(async () => ({ ok: true as const, data: { opened: true } })),
    readBook: vi.fn(async () => ({
      ok: true as const,
      data: {
        bookId: "bk_1",
        originalFilename: "sample.txt",
        format: "txt" as const,
        content: "hello",
        encoding: "utf8" as const,
      },
    })),
    deleteBook: vi.fn(async () => ({ ok: true as const, data: { deleted: true } })),
    getAuthStorageStatus: vi.fn(async () => ({
      ok: true as const,
      data: {
        mode: "session_only" as const,
        persistentAllowed: false,
        warning: "Keyring unavailable.",
      },
    })),
    startOAuth: vi.fn(async () => ({
      ok: true as const,
      data: { status: "unconfigured" as const },
    })),
    getSessionStatus: vi.fn(async () => ({
      ok: true as const,
      data: { signedIn: false },
    })),
    signOut: vi.fn(async () => ({ ok: true as const, data: { signedOut: true } })),
    minimizeWindow: vi.fn(async () => ({ ok: true as const, data: undefined })),
    maximizeWindow: vi.fn(async () => ({ ok: true as const, data: { isMaximized: true } })),
    closeWindow: vi.fn(async () => ({ ok: true as const, data: undefined })),
    reloadWindow: vi.fn(async () => ({ ok: true as const, data: undefined })),
    isMaximized: vi.fn(async () => ({ ok: true as const, data: { isMaximized: false } })),
    onMaximizedChange: vi.fn(() => () => {}),
    ...overrides,
  };
}

describe("getDesktopBridge", () => {
  it("returns null in SSR / undefined window environments", () => {
    expect(getDesktopBridge(undefined)).toBeNull();
    expect(getDesktopBridge({})).toBeNull();
  });

  it("returns null when lectorDesktop is missing, null, or non-object", () => {
    expect(getDesktopBridge({ lectorDesktop: null })).toBeNull();
    expect(getDesktopBridge({ lectorDesktop: "invalid" })).toBeNull();
    expect(getDesktopBridge({ lectorDesktop: 123 })).toBeNull();
  });

  it("returns the typed bridge object when window.lectorDesktop is present", () => {
    const bridge = makeMockBridge();
    expect(getDesktopBridge({ lectorDesktop: bridge })).toBe(bridge);
  });

  it("defaults to globalThis.window safely in node SSR", () => {
    expect(getDesktopBridge()).toBeNull();
  });

  it("supports extended desktop window, folder, and byte-import methods", async () => {
    const bridge = makeMockBridge();
    expect(bridge.isElectron).toBe(true);
    const libInfo = await bridge.getLibraryInfo?.();
    expect(libInfo?.ok).toBe(true);
    const opened = await bridge.openFolder?.({ target: "library" });
    expect(opened?.ok).toBe(true);
    const imported = await bridge.importBookBytes?.({
      originalFilename: "notes.txt",
      contentBase64: "aGVsbG8=",
      title: "Notes",
    });
    expect(imported?.ok).toBe(true);
    const maxState = await bridge.isMaximized?.();
    expect(maxState).toEqual({ ok: true, data: { isMaximized: false } });
    const unsub = bridge.onMaximizedChange?.(() => {});
    expect(typeof unsub).toBe("function");
    unsub?.();
  });

  it("supports optional onSessionChanged subscription returning cleanup", () => {
    let listener: ((status: { readonly signedIn: boolean }) => void) | undefined;
    const unsubscribe = vi.fn();
    const bridge = makeMockBridge({
      onSessionChanged: vi.fn((cb) => {
        listener = cb;
        return unsubscribe;
      }),
    });

    const seen: Array<{ readonly signedIn: boolean }> = [];
    const cleanup = bridge.onSessionChanged?.((status) => seen.push(status));
    expect(typeof cleanup).toBe("function");

    listener?.({ signedIn: true });
    listener?.({ signedIn: false });
    expect(seen).toEqual([{ signedIn: true }, { signedIn: false }]);

    cleanup?.();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("keeps DesktopBookContent compatible with optional encoding and contentBase64", () => {
    const utf8: DesktopBookContent = {
      bookId: "bk_1",
      originalFilename: "a.txt",
      format: "txt",
      content: "hello",
    };
    const binary: DesktopBookContent = {
      bookId: "bk_2",
      originalFilename: "b.epub",
      format: "epub",
      content: "",
      encoding: "base64",
      contentBase64: "UEsDBAo=",
    };
    expect(utf8.encoding).toBeUndefined();
    expect(binary.encoding).toBe("base64");
    expect(binary.contentBase64).toBe("UEsDBAo=");
  });
});
