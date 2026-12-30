import { ArrowLeft, Home } from "lucide-react";
import type { ReactNode } from "react";
import { AppLink } from "@/AppLink.js";
import { Button } from "@/components/ui/button.js";
import { useContextMenuActions } from "@/components/ui/context-menu.js";
import { Reveal } from "@/components/ui/motion-primitives.js";
import { Separator } from "@/components/ui/separator.js";
import { type LegalRoute, navigateBack, navigateToRouteState } from "@/router.js";

export interface LegalDocumentSection {
  readonly title: string;
  readonly body: string;
}

export interface LegalDocumentLayoutProps {
  readonly title: string;
  readonly updatedLabel: string;
  readonly sections: readonly LegalDocumentSection[];
  readonly alternateRoute: LegalRoute;
  readonly alternateLabel: string;
  readonly alternateIcon: ReactNode;
  readonly menuIdPrefix: string;
  readonly onBack?: (() => void) | undefined;
}

function handleDefaultBack(): void {
  navigateBack({ kind: "app", tab: "home", bookId: null });
}

export function LegalDocumentLayout({
  title,
  updatedLabel,
  sections,
  alternateRoute,
  alternateLabel,
  alternateIcon,
  menuIdPrefix,
  onBack,
}: LegalDocumentLayoutProps) {
  const handleBack = onBack ?? handleDefaultBack;
  const { openContextMenu } = useContextMenuActions();

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu scoping wrapper
    <div
      className="min-h-[var(--app-viewport-h,100dvh)] bg-[var(--background)] text-[var(--foreground)]"
      onContextMenu={(event) => {
        openContextMenu(event, {
          label: title,
          items: [
            {
              kind: "action",
              id: `${menuIdPrefix}-back`,
              label: "Back",
              icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
              onSelect: handleBack,
            },
            {
              kind: "action",
              id: `${menuIdPrefix}-switch-${alternateRoute}`,
              label: alternateLabel,
              icon: alternateIcon,
              onSelect: () => navigateToRouteState({ kind: "legal", route: alternateRoute }),
            },
            {
              kind: "action",
              id: `${menuIdPrefix}-home`,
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
              {title}
            </h1>
            <p className="mt-3 font-sans text-[0.875rem] text-[var(--muted-foreground)] tabular-nums">
              {updatedLabel}
            </p>
          </div>

          <Separator className="my-8" />

          <article className="max-w-[78ch] select-text space-y-8 font-sans text-[0.9375rem] leading-[1.68] text-[var(--foreground)]">
            {sections.map((section) => (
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
              to={{ kind: "legal", route: alternateRoute }}
              className="text-[var(--ns-accent)] underline-offset-4 hover:underline"
            >
              {alternateLabel}
            </AppLink>
            <Button variant="ghost" size="sm" onClick={handleBack}>
              <ArrowLeft aria-hidden="true" />
              Back
            </Button>
          </footer>
        </Reveal>
      </main>
    </div>
  );
}
