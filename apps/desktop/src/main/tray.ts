import { existsSync } from "node:fs";
import { Menu, Tray } from "electron";

export interface TrayMenuItemTemplate {
  label?: string;
  type?: "normal" | "separator" | "checkbox";
  checked?: boolean;
  click?: (item?: { checked?: boolean }) => void;
}

export interface TrayLike {
  setToolTip: (toolTip: string) => void;
  setContextMenu: (menu: unknown) => void;
  on: (event: "click", listener: () => void) => void;
  destroy: () => void;
}

export interface DesktopTrayActions {
  isWindowVisible: () => boolean;
  showWindow: () => void;
  hideWindow: () => void;
  setAlwaysOnTop: (flag: boolean) => void;
  isAlwaysOnTop: () => boolean;
  openBooksFolder: () => void;
  openAppDataFolder: () => void;
  quit: () => void;
}

export interface CreateDesktopTrayOptions {
  iconPath: string | null;
  iconExists?: (path: string) => boolean;
  createTray?: (iconPath: string) => TrayLike;
  buildMenu?: (template: TrayMenuItemTemplate[]) => unknown;
}

export function createDesktopTray(
  actions: DesktopTrayActions,
  options: CreateDesktopTrayOptions,
): TrayLike | null {
  const { iconPath } = options;
  const iconExists = options.iconExists ?? existsSync;
  if (!iconPath || !iconExists(iconPath)) {
    return null;
  }

  const createTray =
    options.createTray ?? ((path: string) => new Tray(path) as unknown as TrayLike);
  const buildMenu =
    options.buildMenu ??
    ((template: TrayMenuItemTemplate[]) =>
      Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]));

  let tray: TrayLike;
  try {
    tray = createTray(iconPath);
  } catch {
    return null;
  }

  const template: TrayMenuItemTemplate[] = [
    {
      label: "Open Lector",
      click: () => {
        actions.showWindow();
      },
    },
    {
      label: "Always on Top",
      type: "checkbox",
      checked: actions.isAlwaysOnTop(),
      click: (item) => {
        actions.setAlwaysOnTop(Boolean(item?.checked));
      },
    },
    { type: "separator" },
    {
      label: "Open Books Folder",
      click: () => {
        actions.openBooksFolder();
      },
    },
    {
      label: "Open App Data Folder",
      click: () => {
        actions.openAppDataFolder();
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        actions.quit();
      },
    },
  ];

  tray.setToolTip("Lector");
  tray.setContextMenu(buildMenu(template));
  tray.on("click", () => {
    if (actions.isWindowVisible()) {
      actions.hideWindow();
    } else {
      actions.showWindow();
    }
  });

  return tray;
}
