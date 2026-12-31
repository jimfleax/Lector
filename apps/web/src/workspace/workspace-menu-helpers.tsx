import type { OfflineRetentionDays, ThemePreference } from "@lector/contracts";
import { ArrowLeft, ArrowRight, Monitor, Moon, RefreshCw, Search, Sun } from "lucide-react";
import { createContext, useContext, useEffect } from "react";
import type { ContextMenuItemDef } from "../components/ui/context-menu.js";
import { reloadPage } from "../lib/browser.js";
import { navigateBack } from "../router.js";

export function normalizeOfflineRetentionDays(value: unknown): OfflineRetentionDays {
  return value === 3 || value === 7 || value === 14 || value === 30 ? value : 3;
}

export interface BuildNavHistoryMenuItemsOptions {
  readonly idPrefix: string;
  readonly onBack?: () => void;
  readonly onSearch?: () => void;
}

export function buildNavHistoryMenuItems({
  idPrefix,
  onBack = () => navigateBack({ kind: "app", tab: "home", bookId: null }),
  onSearch,
}: BuildNavHistoryMenuItemsOptions): ContextMenuItemDef[] {
  const items: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: `${idPrefix}-back`,
      label: "Back",
      icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
      onSelect: onBack,
    },
    {
      kind: "action",
      id: `${idPrefix}-forward`,
      label: "Forward",
      icon: <ArrowRight className="size-4" strokeWidth={1.75} />,
      onSelect: () => {
        if (typeof window !== "undefined") {
          window.history.forward();
        }
      },
    },
    {
      kind: "action",
      id: `${idPrefix}-reload`,
      label: "Reload",
      icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
      onSelect: reloadPage,
    },
  ];
  if (onSearch) {
    items.push({
      kind: "action",
      id: `${idPrefix}-search`,
      label: "Search",
      icon: <Search className="size-4" strokeWidth={1.75} />,
      shortcut: "Ctrl+K",
      onSelect: onSearch,
    });
  }
  return items;
}

export interface BuildThemeMenuItemOptions {
  readonly idPrefix: string;
  readonly theme: ThemePreference;
  readonly disabled: boolean;
  readonly onThemeChange: (theme: ThemePreference) => void;
}

export function buildThemeMenuItem({
  idPrefix,
  theme,
  disabled,
  onThemeChange,
}: BuildThemeMenuItemOptions): ContextMenuItemDef {
  return {
    kind: "submenu",
    id: `${idPrefix}-theme`,
    label: "Theme",
    icon:
      theme === "dark" ? (
        <Moon className="size-4" strokeWidth={1.75} />
      ) : theme === "light" ? (
        <Sun className="size-4" strokeWidth={1.75} />
      ) : (
        <Monitor className="size-4" strokeWidth={1.75} />
      ),
    items: [
      {
        kind: "action",
        id: `${idPrefix}-theme-system`,
        label: "System",
        icon: <Monitor className="size-4" strokeWidth={1.75} />,
        checked: theme === "system",
        disabled,
        onSelect: () => onThemeChange("system"),
      },
      {
        kind: "action",
        id: `${idPrefix}-theme-light`,
        label: "Light",
        icon: <Sun className="size-4" strokeWidth={1.75} />,
        checked: theme === "light",
        disabled,
        onSelect: () => onThemeChange("light"),
      },
      {
        kind: "action",
        id: `${idPrefix}-theme-dark`,
        label: "Dark",
        icon: <Moon className="size-4" strokeWidth={1.75} />,
        checked: theme === "dark",
        disabled,
        onSelect: () => onThemeChange("dark"),
      },
    ],
  };
}

export type WorkspaceContextMenuRegistrar = (items: readonly ContextMenuItemDef[] | null) => void;

export const WorkspaceContextMenuRegistrarContext =
  createContext<WorkspaceContextMenuRegistrar | null>(null);

export function useRegisterWorkspaceContextMenuItems(items: readonly ContextMenuItemDef[]): void {
  const register = useContext(WorkspaceContextMenuRegistrarContext);
  useEffect(() => {
    if (!register) {
      return;
    }
    register(items);
    return () => {
      register(null);
    };
  }, [items, register]);
}
