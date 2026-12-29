import {
  Activity,
  BookA,
  Cloud,
  Compass,
  Highlighter,
  Home,
  Library,
  type LucideIcon,
  Settings,
} from "lucide-react";
import { useContextMenu } from "@/components/ui/context-menu.js";
import { cn } from "@/lib/utils.js";
import type { AppTab } from "@/router.js";
import { SyncStatusChip, type SyncStatusChipProps } from "./SyncStatusChip.js";

interface SidebarItemDef {
  readonly id: AppTab;
  readonly label: string;
  readonly icon: LucideIcon;
}

const PRIMARY_ITEMS: readonly SidebarItemDef[] = [
  { id: "home", label: "Home", icon: Home },
  { id: "library", label: "Library", icon: Library },
  { id: "annotations", label: "Annotations", icon: Highlighter },
  { id: "vocabulary", label: "Vocabulary", icon: BookA },
];

const INSIGHTS_ITEMS: readonly SidebarItemDef[] = [
  { id: "activity", label: "Activity", icon: Activity },
  { id: "discover", label: "Discover", icon: Compass },
];

const FOOTER_ITEMS: readonly SidebarItemDef[] = [
  { id: "drive", label: "Drive", icon: Cloud },
  { id: "settings", label: "Settings", icon: Settings },
];

export interface SidebarNavContentProps {
  readonly activeTab: AppTab;
  readonly hasActiveBook: boolean;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly onNavigateComplete?: () => void;
  readonly sync: SyncStatusChipProps;
}

function SidebarButton({
  item,
  active,
  onClick,
}: {
  readonly item: SidebarItemDef;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  const Icon = item.icon;
  const { openContextMenu } = useContextMenu();
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      onContextMenu={(event) => {
        openContextMenu(event, {
          label: item.label,
          items: [
            {
              kind: "action",
              id: `open-tab-${item.id}`,
              label: `Open ${item.label}`,
              icon: <Icon className="size-4" strokeWidth={1.75} />,
              onSelect: onClick,
            },
          ],
        });
      }}
      className={cn(
        "flex w-full cursor-pointer appearance-none items-center gap-2.5 rounded-[10px] border-0 px-2.5 py-2 pointer-coarse:min-h-11 text-left font-sans text-[0.875rem] leading-tight transition-colors duration-150",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        active
          ? "bg-[var(--sidebar-active)] font-medium text-[var(--sidebar-active-fg)]"
          : "bg-transparent font-normal text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]",
      )}
    >
      <Icon className="size-[17px] shrink-0" strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
      <span className="truncate">{item.label}</span>
    </button>
  );
}

export function SidebarNavContent({
  activeTab,
  hasActiveBook,
  onSelectTab,
  onNavigateComplete,
  sync,
}: SidebarNavContentProps) {
  const handleSelect = (tab: AppTab) => {
    onSelectTab(tab);
    onNavigateComplete?.();
  };

  return (
    <nav aria-label="Primary" className="flex h-full flex-col">
      <div className="flex flex-col gap-0.5">
        {PRIMARY_ITEMS.map((item) => (
          <SidebarButton
            key={item.id}
            item={item}
            active={activeTab === item.id && !hasActiveBook}
            onClick={() => handleSelect(item.id)}
          />
        ))}
      </div>

      <div className="mt-5 flex flex-col gap-0.5">
        {INSIGHTS_ITEMS.map((item) => (
          <SidebarButton
            key={item.id}
            item={item}
            active={activeTab === item.id && !hasActiveBook}
            onClick={() => handleSelect(item.id)}
          />
        ))}
      </div>

      <div className="mt-auto flex flex-col gap-0.5 pt-6">
        {FOOTER_ITEMS.map((item) => (
          <SidebarButton
            key={item.id}
            item={item}
            active={activeTab === item.id && !hasActiveBook}
            onClick={() => handleSelect(item.id)}
          />
        ))}
        <SyncStatusChip {...sync} />
      </div>
    </nav>
  );
}

export function WorkspaceSidebar(props: Omit<SidebarNavContentProps, "onNavigateComplete">) {
  return (
    <aside
      aria-label="Workspace navigation"
      className="hidden shrink-0 lg:flex lg:w-[236px] lg:flex-col sticky top-16 h-[calc(var(--app-viewport-h,100dvh)-4rem)] box-border bg-[var(--sidebar)] px-3 py-5"
    >
      <SidebarNavContent {...props} />
    </aside>
  );
}
