import type { ThemePreference, UserProfile } from "@lector/contracts";
import { Cloud, LogOut, Monitor, Moon, Settings, Sun } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar.js";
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

export interface UserAvatarMenuProps {
  readonly user: UserProfile | null;
  readonly theme: ThemePreference;
  readonly busy?: boolean;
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
  onThemeChange,
  onSelectTab,
  onSignOut,
}: UserAvatarMenuProps) {
  const displayName = user?.displayName ?? "Reader";
  const email = user?.email;
  const avatarUrl = user?.avatarUrl;
  const initials = getUserInitials(user);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          className="touch-hit inline-flex size-9 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <Avatar className="size-8">
            {avatarUrl && (
              <AvatarImage src={avatarUrl} alt={displayName} referrerPolicy="no-referrer" />
            )}
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-60">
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
  );
}
