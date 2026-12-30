import { ArrowLeft, Home, Shield } from "lucide-react";
import { MotionConfig } from "motion/react";
import { AppLink } from "@/AppLink.js";
import { Button } from "@/components/ui/button.js";
import { useContextMenu } from "@/components/ui/context-menu.js";
import { Reveal } from "@/components/ui/motion-primitives.js";
import { Separator } from "@/components/ui/separator.js";
import { navigateBack, navigateToRouteState } from "@/router.js";

export interface TermsOfServiceViewProps {
  readonly onBack?: () => void;
}

const SECTIONS = [
  {
    title: "Acceptance of these terms",
    body: "By signing in to or using Lector, you agree to these draft terms. If you do not agree, please discontinue use and remove any local files or connected permissions.",
  },
  {
    title: "Your account",
    body: "Access is authenticated via Google OAuth. You are responsible for keeping your Google account secure and for activity carried out under your session.",
  },
  {
    title: "Your books & content",
    body: "You bring your own books and documents to Lector. You retain ownership of everything you import, annotate, or write, and you are responsible for ensuring you have the right to use those files.",
  },
  {
    title: "Optional Google Drive integration",
    body: "If you choose to connect Google Drive, Lector uses only the drive.file scope to manage files created by Lector or explicitly selected by you. You may disconnect Drive at any time.",
  },
  {
    title: "Acceptable use",
    body: "Please use Lector respectfully. Do not attempt to abuse service limits, bypass access controls, disrupt availability for others, or upload unlawful content.",
  },
  {
    title: "Export, deletion & changes",
    body: "You can export your reading data or delete your account at any time. Lector is provided as-is while these draft terms are refined ahead of final publication.",
  },
] as const;

function handleDefaultBack(): void {
  navigateBack({ kind: "app", tab: "home", bookId: null });
}

export function TermsOfServiceView({ onBack }: TermsOfServiceViewProps) {
  const handleBack = onBack ?? handleDefaultBack;
  const { openContextMenu } = useContextMenu();

  return (
    <MotionConfig reducedMotion="user">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu scoping wrapper */}
      <div
        className="min-h-svh bg-[var(--background)] text-[var(--foreground)]"
        onContextMenu={(event) => {
          openContextMenu(event, {
            label: "Terms of Service",
            items: [
              {
                kind: "action",
                id: "legal-terms-back",
                label: "Back",
                icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
                onSelect: handleBack,
              },
              {
                kind: "action",
                id: "legal-terms-switch-privacy",
                label: "Privacy Policy",
                icon: <Shield className="size-4" strokeWidth={1.75} />,
                onSelect: () => navigateToRouteState({ kind: "legal", route: "privacy" }),
              },
              {
                kind: "action",
                id: "legal-terms-home",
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
                Terms of Service
              </h1>
              <p className="mt-3 font-sans text-[0.875rem] text-[var(--muted-foreground)] tabular-nums">
                Draft · Last updated December 2026
              </p>
            </div>

            <aside
              aria-label="Draft notice"
              className="mt-6 rounded-[14px] bg-[var(--surface-soft)] px-4 py-3 font-sans text-[0.875rem] leading-[1.6] text-[var(--muted-foreground)] sm:mt-8 sm:rounded-[16px] sm:px-5 sm:py-4"
            >
              This document is a working draft summarizing how Lector may be used. A finalized
              version will replace this notice after formal legal review.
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
                to={{ kind: "legal", route: "privacy" }}
                className="text-[var(--ns-accent)] underline-offset-4 hover:underline"
              >
                Privacy Policy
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
