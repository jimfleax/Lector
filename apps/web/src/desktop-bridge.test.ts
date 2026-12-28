import { describe, expect, it, vi } from "vitest";
import { type LectorDesktopBridge, getDesktopBridge } from "./desktop-bridge.js";

function makeMockBridge(): LectorDesktopBridge {
  return {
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
    readBook: vi.fn(async () => ({
      ok: true as const,
      data: {
        bookId: "bk_1",
        originalFilename: "sample.txt",
        format: "txt" as const,
        content: "hello",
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
});
