import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  Menu: { buildFromTemplate: (t: unknown) => t },
  Tray: vi.fn(),
}));

import { createDesktopTray, type TrayMenuItemTemplate } from "./tray.js";

describe("desktop tray", () => {
  it("builds required menu items and toggles window visibility on click", () => {
    let capturedMenu: TrayMenuItemTemplate[] = [];
    let clickHandler: (() => void) | undefined;
    const setToolTip = vi.fn();
    const setContextMenu = vi.fn((menu: unknown) => {
      capturedMenu = menu as TrayMenuItemTemplate[];
    });
    const on = vi.fn((event: string, listener: () => void) => {
      if (event === "click") {
        clickHandler = listener;
      }
    });
    const destroy = vi.fn();

    let visible = false;
    const actions = {
      isWindowVisible: vi.fn(() => visible),
      showWindow: vi.fn(() => {
        visible = true;
      }),
      hideWindow: vi.fn(() => {
        visible = false;
      }),
      setAlwaysOnTop: vi.fn(),
      isAlwaysOnTop: vi.fn(() => false),
      openBooksFolder: vi.fn(),
      openAppDataFolder: vi.fn(),
      quit: vi.fn(),
    };

    const tray = createDesktopTray(actions, {
      iconPath: "/fake/icon.png",
      iconExists: () => true,
      createTray: () => ({ setToolTip, setContextMenu, on, destroy }),
      buildMenu: (template) => template,
    });

    expect(tray).not.toBeNull();
    expect(setToolTip).toHaveBeenCalledWith("Lector");
    expect(capturedMenu.map((item) => item.label).filter(Boolean)).toEqual([
      "Open Lector",
      "Always on Top",
      "Open Books Folder",
      "Open App Data Folder",
      "Quit",
    ]);

    const alwaysOnTopItem = capturedMenu.find((item) => item.label === "Always on Top");
    expect(alwaysOnTopItem?.type).toBe("checkbox");
    alwaysOnTopItem?.click?.({ checked: true });
    expect(actions.setAlwaysOnTop).toHaveBeenCalledWith(true);

    capturedMenu.find((item) => item.label === "Open Books Folder")?.click?.();
    expect(actions.openBooksFolder).toHaveBeenCalledTimes(1);

    capturedMenu.find((item) => item.label === "Open App Data Folder")?.click?.();
    expect(actions.openAppDataFolder).toHaveBeenCalledTimes(1);

    capturedMenu.find((item) => item.label === "Quit")?.click?.();
    expect(actions.quit).toHaveBeenCalledTimes(1);

    // Click toggles show -> hide -> show
    clickHandler?.();
    expect(actions.showWindow).toHaveBeenCalledTimes(1);
    clickHandler?.();
    expect(actions.hideWindow).toHaveBeenCalledTimes(1);
  });

  it("returns null gracefully when icon is missing or tray creation throws", () => {
    const actions = {
      isWindowVisible: () => true,
      showWindow: vi.fn(),
      hideWindow: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      isAlwaysOnTop: () => false,
      openBooksFolder: vi.fn(),
      openAppDataFolder: vi.fn(),
      quit: vi.fn(),
    };

    const missingIcon = createDesktopTray(actions, {
      iconPath: null,
      iconExists: () => false,
      createTray: vi.fn(),
      buildMenu: (t) => t,
    });
    expect(missingIcon).toBeNull();

    const throwsTray = createDesktopTray(actions, {
      iconPath: "/fake/icon.png",
      iconExists: () => true,
      createTray: () => {
        throw new Error("DBus tray unavailable");
      },
      buildMenu: (t) => t,
    });
    expect(throwsTray).toBeNull();
  });
});
