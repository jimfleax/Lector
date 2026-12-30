import type { ThemePreference, UserProfile } from "@lector/contracts";
import { Cloud, LogOut, Monitor, Moon, Settings, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar.js";
import { useContextMenu } from "@/components/ui/context-menu.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import type { AppTab } from "@/router.js";

const AVATAR_SYNC_RING_RADIUS = 18.5;

export interface UserAvatarMenuProps {
  readonly user: UserProfile | null;
  readonly theme: ThemePreference;
  readonly busy?: boolean;
  readonly syncing?: boolean;
  readonly onThemeChange: (theme: ThemePreference) => void;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly onSignOut: () => void;
}

export function getUserInitials(user: UserProfile | null): string {
  const source = user?.displayName?.trim() || user?.email?.trim() || "R";
  const parts = source.split(/[\s@._-]+/).filter((part) => part.length > 0);
  const first = parts[0]?.[0] ?? "R";
  const second = parts.length > 1 ? (parts[1]?.[0] ?? "") : "";
  return `${first}${second}`.toUpperCase();
}

export function UserAvatarMenu({
  user,
  theme,
  busy = false,
  syncing = false,
  onThemeChange,
  onSelectTab,
  onSignOut,
}: UserAvatarMenuProps) {
  const displayName = user?.displayName ?? "Reader";
  const email = user?.email;
  const avatarUrl = user?.avatarUrl;
  const initials = getUserInitials(user);
  const { openContextMenu } = useContextMenu();
  const [ringLinger, setRingLinger] = useState(false);

  useEffect(() => {
    if (syncing) {
      setRingLinger(true);
      return;
    }
    if (!ringLinger) {
      return;
    }
    const timer = window.setTimeout(() => {
      setRingLinger(false);
    }, 280);
    return () => {
      window.clearTimeout(timer);
    };
  }, [syncing, ringLinger]);

  const showSyncRing = syncing || ringLinger;

  return (
    <>
      <span className="sr-only" aria-live="polite">
        {syncing ? "Syncing…" : ""}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Account menu"
            aria-busy={syncing || undefined}
            onContextMenu={(event) => {
              openContextMenu(event, {
                label: "Account menu",
                items: [
                  {
                    kind: "submenu",
                    id: "avatar-theme",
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
                        id: "avatar-theme-system",
                        label: "System",
                        icon: <Monitor className="size-4" strokeWidth={1.75} />,
                        checked: theme === "system",
                        disabled: busy,
                        onSelect: () => onThemeChange("system"),
                      },
                      {
                        kind: "action",
                        id: "avatar-theme-light",
                        label: "Light",
                        icon: <Sun className="size-4" strokeWidth={1.75} />,
                        checked: theme === "light",
                        disabled: busy,
                        onSelect: () => onThemeChange("light"),
                      },
                      {
                        kind: "action",
                        id: "avatar-theme-dark",
                        label: "Dark",
                        icon: <Moon className="size-4" strokeWidth={1.75} />,
                        checked: theme === "dark",
                        disabled: busy,
                        onSelect: () => onThemeChange("dark"),
                      },
                    ],
                  },
                  { kind: "separator", id: "avatar-nav-separator" },
                  {
                    kind: "action",
                    id: "avatar-drive",
                    label: "Go to Google Drive",
                    icon: <Cloud className="size-4" strokeWidth={1.75} />,
                    onSelect: () => onSelectTab("drive"),
                  },
                  {
                    kind: "action",
                    id: "avatar-settings",
                    label: "Go to Settings",
                    icon: <Settings className="size-4" strokeWidth={1.75} />,
                    onSelect: () => onSelectTab("settings"),
                  },
                  { kind: "separator", id: "avatar-signout-separator" },
                  {
                    kind: "action",
                    id: "avatar-sign-out",
                    label: "Sign out",
                    icon: <LogOut className="size-4" strokeWidth={1.75} />,
                    destructive: true,
                    disabled: busy,
                    onSelect: onSignOut,
                  },
                ],
              });
            }}
            className="touch-hit relative inline-flex size-9 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            {showSyncRing && (
              <svg
                aria-hidden="true"
                data-slot="avatar-sync-spinner"
                data-syncing={syncing ? "true" : "false"}
                viewBox="0 0 40 40"
                fill="none"
                className="lector-avatar-sync-ring pointer-events-none absolute -inset-[2px] size-10"
              >
                <circle
                  cx="20"
                  cy="20"
                  r={AVATAR_SYNC_RING_RADIUS}
                  stroke="var(--ns-accent)"
                  strokeOpacity="0.16"
                  strokeWidth="1.75"
                />
                <g className="lector-avatar-sync-orbit">
                  <circle
                    cx="20"
                    cy="20"
                    r={AVATAR_SYNC_RING_RADIUS}
                    stroke="var(--ns-accent)"
                    strokeWidth="1.85"
                    strokeLinecap="round"
                    className="lector-avatar-sync-arc"
                  />
                </g>
              </svg>
            )}
            <Avatar className="size-8">
              {avatarUrl && (
                <AvatarImage src={avatarUrl} alt={displayName} referrerPolicy="no-referrer" />
              )}
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-60 max-w-[calc(100vw-1.5rem)]">
          <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
            <span className="truncate text-[0.86rem] font-medium text-[var(--foreground)]">
              {displayName}
            </span>
            {email && (
              <span className="truncate text-[0.75rem] font-normal text-[var(--muted-foreground)]">
                {email}
              </span>
            )}
          </DropdownMenuLabel>

          <DropdownMenuSeparator />

          <DropdownMenuLabel className="py-1 text-[0.72rem] font-medium">
            Appearance
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(value) => onThemeChange(value as ThemePreference)}
          >
            <DropdownMenuRadioItem value="system" disabled={busy}>
              <Monitor className="size-3.5 text-[var(--muted-foreground)]" strokeWidth={1.75} />
              <span>System</span>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="light" disabled={busy}>
              <Sun className="size-3.5 text-[var(--muted-foreground)]" strokeWidth={1.75} />
              <span>Light</span>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark" disabled={busy}>
              <Moon className="size-3.5 text-[var(--muted-foreground)]" strokeWidth={1.75} />
              <span>Dark</span>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>

          <DropdownMenuSeparator />

          <DropdownMenuItem onSelect={() => onSelectTab("drive")}>
            <Cloud className="size-4 text-[var(--muted-foreground)]" strokeWidth={1.75} />
            <span>Google Drive</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onSelectTab("settings")}>
            <Settings className="size-4 text-[var(--muted-foreground)]" strokeWidth={1.75} />
            <span>Settings</span>
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            disabled={busy}
            onSelect={onSignOut}
            className="text-[#b91c1c] dark:text-[#fca5a5]"
          >
            <LogOut className="size-4" strokeWidth={1.75} />
            <span>Sign out</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
