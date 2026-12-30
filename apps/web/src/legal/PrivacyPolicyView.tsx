import { ArrowLeft, FileText, Home } from "lucide-react";
import { MotionConfig } from "motion/react";
import { AppLink } from "@/AppLink.js";
import { Button } from "@/components/ui/button.js";
import { useContextMenu } from "@/components/ui/context-menu.js";
import { Reveal } from "@/components/ui/motion-primitives.js";
import { Separator } from "@/components/ui/separator.js";
import { navigateBack, navigateToRouteState } from "@/router.js";

export interface PrivacyPolicyViewProps {
  readonly onBack?: () => void;
}

const SECTIONS = [
  {
    title: "Local-first design",
    body: "Lector is built around a quiet, local-first reading desk. Your imported books, reading progress, highlights, notes, and vocabulary entries are stored on your device first so you can keep reading offline.",
  },
  {
    title: "Sign-in & account data",
    body: "When you sign in with Google OAuth, Lector receives basic profile details—such as your name, email address, and profile picture—solely to identify your account and keep your workspace consistent across sessions.",
  },
  {
    title: "Optional Google Drive sync",
    body: "Connecting Google Drive is optional. Lector requests only the narrow drive.file scope, which limits access to files created by Lector or files you explicitly choose to open. You can disconnect or revoke Drive access at any time in your Google Account settings.",
  },
  {
    title: "No third-party ad tracking",
    body: "Lector contains no advertising SDKs, no third-party ad tracking, and no data-broker integrations. We do not sell, rent, or profile your reading habits for advertisers.",
  },
  {
    title: "Export & account deletion",
    body: "Your library belongs to you. You control when to export your reading data and can request full account deletion directly from Lector settings whenever you choose to leave.",
  },
] as const;

function handleDefaultBack(): void {
  navigateBack({ kind: "app", tab: "home", bookId: null });
}

export function PrivacyPolicyView({ onBack }: PrivacyPolicyViewProps) {
  const handleBack = onBack ?? handleDefaultBack;
  const { openContextMenu } = useContextMenu();

  return (
    <MotionConfig reducedMotion="user">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu scoping wrapper */}
      <div
        className="min-h-svh bg-[var(--background)] text-[var(--foreground)]"
        onContextMenu={(event) => {
          openContextMenu(event, {
            label: "Privacy Policy",
            items: [
              {
                kind: "action",
                id: "legal-privacy-back",
                label: "Back",
                icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
                onSelect: handleBack,
              },
              {
                kind: "action",
                id: "legal-privacy-switch-terms",
                label: "Terms of Service",
                icon: <FileText className="size-4" strokeWidth={1.75} />,
                onSelect: () => navigateToRouteState({ kind: "legal", route: "terms" }),
              },
              {
                kind: "action",
                id: "legal-privacy-home",
                label: "Go home",
                icon: <Home className="size-4" strokeWidth={1.75} />,
                onSelect: () => navigateToRouteState({ kind: "app", tab: "home", bookId: null }),
              },
            ],
          });
        }}
      >
        <main className="mx-auto w-full max-w-[840px] px-4 py-6 sm:px-6 sm:py-12">
          <Reveal>
            <header className="flex items-center justify-between gap-4">
              <AppLink
                to={{ kind: "app", tab: "home", bookId: null }}
                className="font-display text-[1.625rem] font-medium leading-none tracking-[0.015em] text-[var(--ns-accent)] no-underline focus-visible:rounded-sm"
              >
                Lector
              </AppLink>
              <Button variant="ghost" size="sm" onClick={handleBack}>
                <ArrowLeft aria-hidden="true" />
                Back
              </Button>
            </header>

            <div className="mt-8 sm:mt-14">
              <h1 className="m-0 font-display text-[1.75rem] font-normal leading-[1.1] tracking-[-0.015em] text-[var(--foreground)] sm:text-[2.75rem]">
                Privacy Policy
              </h1>
              <p className="mt-3 font-sans text-[0.875rem] text-[var(--muted-foreground)] tabular-nums">
                Draft · Last updated December 2026
              </p>
            </div>

            <aside
              aria-label="Draft notice"
              className="mt-6 rounded-[14px] bg-[var(--surface-soft)] px-4 py-3 font-sans text-[0.875rem] leading-[1.6] text-[var(--muted-foreground)] sm:mt-8 sm:rounded-[16px] sm:px-5 sm:py-4"
            >
              This document is a working draft that outlines how Lector handles your data today. A
              finalized version will replace this notice after formal legal review.
            </aside>

            <Separator className="my-8" />

            <article className="max-w-[78ch] select-text space-y-8 font-sans text-[0.9375rem] leading-[1.68] text-[var(--foreground)]">
              {SECTIONS.map((section) => (
                <section key={section.title}>
                  <h2 className="m-0 font-sans text-[0.9375rem] font-semibold tracking-[-0.01em] text-[var(--foreground)]">
                    {section.title}
                  </h2>
                  <p className="mt-2 mb-0 text-[var(--muted-foreground)]">{section.body}</p>
                </section>
              ))}
            </article>

            <Separator className="my-10" />

            <footer className="flex flex-wrap items-center justify-between gap-4 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
              <AppLink
                to={{ kind: "legal", route: "terms" }}
                className="text-[var(--ns-accent)] underline-offset-4 hover:underline"
              >
                Terms of Service
              </AppLink>
              <Button variant="ghost" size="sm" onClick={handleBack}>
                <ArrowLeft aria-hidden="true" />
                Back
              </Button>
            </footer>
          </Reveal>
        </main>
      </div>
    </MotionConfig>
  );
}
