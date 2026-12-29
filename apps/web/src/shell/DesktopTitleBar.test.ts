import type { DesktopAppInfo } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LectorDesktopBridge } from "../desktop-bridge.js";
import { DesktopTitleBar } from "./DesktopTitleBar.js";

function makeAppInfo(overrides: Partial<DesktopAppInfo> = {}): DesktopAppInfo {
  return {
    appName: "Lector",
    version: "0.1.0",
    platform: "linux",
    arch: "x64",
    electronVersion: "45.8.2",
    isPackaged: false,
    signingStatus: "unsigned_alpha",
    ...overrides,
  };
}

function makeElectronBridge(overrides: Partial<LectorDesktopBridge> = {}): LectorDesktopBridge {
  return {
    isElectron: true,
    getAppInfo: vi.fn(async () => ({ ok: true as const, data: makeAppInfo() })),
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
    openFolder: vi.fn(async () => ({ ok: true as const, data: { opened: true } })),
    minimizeWindow: vi.fn(async () => ({ ok: true as const, data: undefined })),
    maximizeWindow: vi.fn(async () => ({ ok: true as const, data: { isMaximized: true } })),
    closeWindow: vi.fn(async () => ({ ok: true as const, data: undefined })),
    reloadWindow: vi.fn(async () => ({ ok: true as const, data: undefined })),
    isMaximized: vi.fn(async () => ({ ok: true as const, data: { isMaximized: false } })),
    onMaximizedChange: vi.fn(() => () => {}),
    ...overrides,
  };
}

describe("DesktopTitleBar", () => {
  it("renders nothing in regular browsers when bridge is null", () => {
    const html = renderToStaticMarkup(createElement(DesktopTitleBar, { bridge: null }));
    expect(html).toBe("");
  });

  it("renders nothing when bridge.isElectron is not strictly true", () => {
    const html = renderToStaticMarkup(
      createElement(DesktopTitleBar, {
        bridge: makeElectronBridge({ isElectron: false }),
      }),
    );
    expect(html).toBe("");
  });

  it("renders 36px draggable titlebar with icon, title, controls, and aria-labels in Electron", () => {
    const html = renderToStaticMarkup(
      createElement(DesktopTitleBar, {
        bridge: makeElectronBridge(),
        initialAppInfo: makeAppInfo(),
      }),
    );

    expect(html).toContain("<header");
    expect(html).toContain("h-9");
    expect(html).toContain("icons/favicon-32x32.png");
    expect(html).toContain('alt="Lector"');
    expect(html).toContain("Lector");
    expect(html).not.toContain("Alpha");
    expect(html).not.toContain("unsigned_alpha");
    expect(html).toContain('aria-label="Reload"');
    expect(html).toContain('aria-label="Open Books Folder"');
    expect(html).toContain('aria-label="About Lector"');
    expect(html).toContain('aria-label="Minimize"');
    expect(html).toContain('aria-label="Maximize"');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain("drag");
    expect(html).toContain("no-drag");
  });

  it("shows Restore aria-label when initialMaximized is true", () => {
    const html = renderToStaticMarkup(
      createElement(DesktopTitleBar, {
        bridge: makeElectronBridge(),
        initialAppInfo: makeAppInfo(),
        initialMaximized: true,
      }),
    );
    expect(html).toContain('aria-label="Restore"');
  });
});
