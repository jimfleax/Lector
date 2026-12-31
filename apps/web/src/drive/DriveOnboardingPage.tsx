import type { UserProfile } from "@lector/contracts";
import { BookOpen, Cloud, Loader2, LogOut, ShieldCheck } from "lucide-react";
import { AppLink } from "@/AppLink.js";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar.js";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import { Reveal, StaggerItem, StaggerList } from "@/components/ui/motion-primitives.js";
import { getUserInitials } from "@/shell/UserAvatarMenu.js";

export interface DriveOnboardingPageProps {
  readonly user?: UserProfile | null;
  readonly busy?: boolean;
  readonly connecting?: boolean;
  readonly error?: string | null;
  readonly unavailable?: boolean;
  readonly onConnect: () => void;
  readonly onContinueWithoutDrive: () => void;
  readonly onSignOut: () => void;
  readonly onOpenPrivacy?: () => void;
}

const REASONS = [
  {
    icon: Cloud,
    title: "Your library stays yours",
    description:
      "Your books live in a Lector folder inside your own Google Drive — never locked into our app.",
  },
  {
    icon: BookOpen,
    title: "Seamless reading across devices",
    description:
      "Open and save your books for offline reading on web and desktop without uploading them again.",
  },
  {
    icon: ShieldCheck,
    title: "Minimal access",
    description:
      "Lector can only access the books it saves or files you choose to share—never anything else in your Drive.",
  },
] as const;

export function DriveOnboardingPage(props: DriveOnboardingPageProps) {
  const {
    user = null,
    busy = false,
    connecting = false,
    error = null,
    unavailable = false,
    onConnect,
    onContinueWithoutDrive,
    onSignOut,
    onOpenPrivacy,
  } = props;

  const isActionBusy = busy || connecting;

  const displayName = user?.displayName ?? "Reader";
  const email = user?.email;
  const avatarUrl = user?.avatarUrl;
  const initials = getUserInitials(user);

  return (
    <div className="flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] px-4 py-4 font-sans text-[var(--foreground)] sm:px-8 sm:py-8 lg:px-[52px]">
      <header className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-4">
        <span className="font-display text-[1.5rem] leading-none tracking-[-0.02em] text-[var(--ns-accent)]">
          Lector
        </span>
        <div className="flex items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                className="inline-flex size-9 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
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
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Sign out"
            title="Sign out"
            disabled={isActionBusy}
            onClick={onSignOut}
            className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <LogOut className="size-[18px]" strokeWidth={1.75} />
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center py-6 sm:py-14">
        <Reveal className="flex flex-col gap-5 sm:gap-8">
          <div className="flex flex-col gap-2.5 sm:gap-3">
            <h1 className="m-0 font-serif text-[clamp(1.6rem,3.6vw,2.6rem)] leading-[1.12] font-normal tracking-[-0.02em] text-[var(--foreground)]">
              Connect your Google Drive
            </h1>
            <p className="m-0 max-w-[56ch] text-[0.95rem] leading-relaxed text-[var(--muted-foreground)]">
              Lector uses your Google Drive as the home for your ebooks so you keep complete
              ownership of your library and reading experience.
            </p>
          </div>

          <section
            aria-label="Why Google Drive is needed"
            className="rounded-[16px] bg-[var(--surface-soft)] p-4 sm:rounded-[20px] sm:p-8"
          >
            <StaggerList>
              <ul className="m-0 flex list-none flex-col gap-5 p-0">
                {REASONS.map((reason) => {
                  const Icon = reason.icon;
                  return (
                    <li key={reason.title}>
                      <StaggerItem className="flex items-start gap-4">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--background)] text-[var(--ns-accent)]"
                        >
                          <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                        </span>
                        <div className="flex flex-col gap-1">
                          <h2 className="m-0 font-serif text-[1.125rem] leading-snug font-normal text-[var(--foreground)]">
                            {reason.title}
                          </h2>
                          <p className="m-0 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
                            {reason.description}
                          </p>
                        </div>
                      </StaggerItem>
                    </li>
                  );
                })}
              </ul>
            </StaggerList>
          </section>

          {unavailable ? (
            <p
              role="status"
              className="m-0 rounded-[14px] bg-[var(--surface-soft)] px-4 py-3 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
            >
              {error ??
                "Google Drive isn't available right now. You can keep using Lector with books on this device."}
            </p>
          ) : (
            error && (
              <p
                role="alert"
                className="m-0 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 text-[0.875rem] leading-relaxed text-[var(--destructive)]"
              >
                {error}
              </p>
            )
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <Button
              type="button"
              variant={unavailable ? "secondary" : "default"}
              size="lg"
              aria-busy={connecting || undefined}
              disabled={isActionBusy || unavailable}
              title={unavailable ? "Google Drive isn't available right now" : undefined}
              onClick={onConnect}
              className="sm:min-w-[220px]"
            >
              {connecting && (
                <Loader2
                  aria-hidden="true"
                  className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                  strokeWidth={2}
                />
              )}
              {connecting ? "Connecting to Google Drive…" : "Connect Google Drive"}
            </Button>
            <Button
              type="button"
              variant={unavailable ? "default" : "ghost"}
              size={unavailable ? "lg" : "default"}
              disabled={isActionBusy}
              onClick={onContinueWithoutDrive}
            >
              {unavailable ? "Continue with local library" : "Continue without Drive"}
            </Button>
          </div>

          <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
            You can connect or disconnect Google Drive anytime in settings.{" "}
            {onOpenPrivacy ? (
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="cursor-pointer border-0 bg-transparent p-0 font-sans text-[0.8125rem] text-[var(--ns-accent)] underline underline-offset-4 hover:opacity-80"
              >
                Privacy Policy
              </button>
            ) : (
              <AppLink
                to={{ kind: "legal", route: "privacy" }}
                className="text-[var(--ns-accent)] underline underline-offset-4 hover:opacity-80"
              >
                Privacy Policy
              </AppLink>
            )}
          </p>
        </Reveal>
      </main>
    </div>
  );
}
