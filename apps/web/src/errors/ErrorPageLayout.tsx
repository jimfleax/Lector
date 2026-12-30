import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  Home,
  Library,
  type LucideIcon,
  RefreshCw,
} from "lucide-react";
import { type ReactNode, useEffect, useId } from "react";
import { AppLink } from "@/AppLink.js";
import { Button } from "@/components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  useContextMenuActions,
} from "@/components/ui/context-menu.js";
import { Reveal } from "@/components/ui/motion-primitives.js";
import { Separator } from "@/components/ui/separator.js";
import { cn } from "@/lib/utils.js";
import { type RouteState, navigateBack, navigateToRouteState } from "@/router.js";
import type { ErrorTone } from "./error-catalog.js";

export interface ErrorRecoveryLink {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly to: RouteState;
  readonly icon?: LucideIcon;
  readonly onSelect?: () => void;
}

export interface ErrorPageLayoutProps {
  readonly displayCode?: string;
  readonly documentTitle?: string;
  readonly heading: string;
  readonly description: string;
  readonly note?: string;
  readonly detailLabel?: string;
  readonly detailValue?: string;
  readonly tone?: ErrorTone;
  readonly variant?: "standalone" | "embedded";
  readonly role?: "alert" | "status" | "region";
  readonly actions?: ReactNode;
  readonly recoveryTitle?: string;
  readonly recoveryLinks?: readonly ErrorRecoveryLink[];
  readonly onBack?: () => void;
  readonly onGoHome?: () => void;
  readonly onRetry?: () => void;
  readonly onOpenLibrary?: () => void;
}

const TONE_TEXT_CLASS: Readonly<Record<ErrorTone, string>> = {
  accent: "text-[var(--ns-accent)]",
  warning: "text-[var(--warning)]",
  destructive: "text-[var(--destructive)]",
  neutral: "text-[var(--muted-foreground)]",
};

const TONE_RULE_CLASS: Readonly<Record<ErrorTone, string>> = {
  accent: "bg-[var(--ns-accent)]",
  warning: "bg-[var(--warning)]",
  destructive: "bg-[var(--destructive)]",
  neutral: "bg-[var(--border)]",
};

export function defaultErrorBack(): void {
  navigateBack({ kind: "app", tab: "home", bookId: null });
}

export function defaultErrorReload(): void {
  if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
    window.location.reload();
  }
}

function ErrorBody({
  headingId,
  displayCode,
  heading,
  description,
  note,
  detailLabel,
  detailValue,
  actions,
  codeAccentClass,
  ruleClass,
  embedded,
}: {
  readonly headingId: string;
  readonly displayCode?: string | undefined;
  readonly heading: string;
  readonly description: string;
  readonly note?: string | undefined;
  readonly detailLabel?: string | undefined;
  readonly detailValue?: string | undefined;
  readonly actions?: ReactNode;
  readonly codeAccentClass: string;
  readonly ruleClass: string;
  readonly embedded: boolean;
}) {
  return (
    <>
      {displayCode ? (
        <div className={embedded ? "flex items-center gap-3" : "flex items-baseline gap-4"}>
          {embedded ? (
            <span
              aria-hidden="true"
              className={cn("h-0.5 w-6 shrink-0 rounded-full opacity-75", ruleClass)}
            />
          ) : null}
          <span
            className={cn(
              embedded
                ? "font-display text-[1.125rem] font-normal italic leading-none tracking-[0.01em] tabular-nums"
                : "font-display text-[clamp(2rem,5vw,3.5rem)] font-normal leading-none tracking-[-0.03em] tabular-nums",
              codeAccentClass,
            )}
          >
            {displayCode}
          </span>
          {!embedded ? (
            <span
              aria-hidden="true"
              className={cn("h-px w-10 self-center opacity-40", ruleClass)}
            />
          ) : null}
        </div>
      ) : null}

      <div className={embedded ? "flex flex-col gap-2.5" : "flex flex-col gap-3"}>
        {embedded ? (
          <h2
            id={headingId}
            className="m-0 select-text font-display text-[clamp(1.625rem,2.6vw,2.1rem)] font-normal leading-[1.14] tracking-[-0.02em] text-[var(--foreground)]"
          >
            {heading}
          </h2>
        ) : (
          <h1
            id={headingId}
            className="m-0 select-text font-display text-[clamp(1.6rem,3.6vw,2.75rem)] font-normal leading-[1.09] tracking-[-0.02em] text-[var(--foreground)]"
          >
            {heading}
          </h1>
        )}
        <p
          className={
            embedded
              ? "m-0 max-w-[52ch] select-text font-sans text-[0.9rem] leading-[1.6] text-[var(--muted-foreground)]"
              : "m-0 max-w-[54ch] select-text font-sans text-[0.95rem] leading-[1.65] text-[var(--muted-foreground)]"
          }
        >
          {description}
        </p>
      </div>

      {detailValue ? (
        <p
          className={
            embedded
              ? "m-0 max-w-full select-text break-all rounded-[12px] bg-[var(--background)] px-3.5 py-2 font-mono text-[0.78rem] leading-snug text-[var(--muted-foreground)]"
              : "m-0 inline-flex w-fit max-w-full select-text flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[12px] bg-[var(--surface-soft)] px-4 py-2.5 font-mono text-[0.8rem] leading-snug text-[var(--muted-foreground)] break-all"
          }
        >
          {detailLabel ? (
            <span
              className={
                embedded
                  ? "mr-2 font-sans font-medium text-[var(--foreground)]"
                  : "font-sans text-[0.78rem] font-medium text-[var(--foreground)]"
              }
            >
              {detailLabel}
            </span>
          ) : null}
          <span>{detailValue}</span>
        </p>
      ) : null}

      {embedded && note ? (
        <p className="m-0 font-sans text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
          {note}
        </p>
      ) : null}

      {actions ? (
        <div
          className={
            embedded
              ? "flex flex-wrap items-center gap-2.5 pt-1"
              : "flex flex-wrap items-center gap-3 pt-1"
          }
        >
          {actions}
        </div>
      ) : null}

      {!embedded && note ? (
        <aside
          aria-label="Note"
          className="mt-1 rounded-[14px] bg-[var(--surface-soft)] px-4 py-3 font-sans text-[0.875rem] leading-[1.6] text-[var(--muted-foreground)] sm:rounded-[16px] sm:px-5 sm:py-4"
        >
          {note}
        </aside>
      ) : null}
    </>
  );
}

/**
 * Shared Neo-Swiss literary minimalist layout for Lector error screens.
 *
 * - `standalone`: Open canvas with the Lector wordmark header, calm serif hierarchy,
 *   optional borderless tonal recovery strip, and quiet legal footer.
 * - `embedded`: Compact tonal surface designed to sit cleanly inside `AppWorkspace`
 *   (e.g. for missing `/books/<id>` or scoped `ErrorBoundary` fallbacks).
 */
export function ErrorPageLayout({
  displayCode,
  documentTitle,
  heading,
  description,
  note,
  detailLabel,
  detailValue,
  tone = "accent",
  variant = "standalone",
  role,
  actions,
  recoveryTitle,
  recoveryLinks,
  onBack,
  onGoHome,
  onRetry,
  onOpenLibrary,
}: ErrorPageLayoutProps) {
  const headingId = useId();
  const handleBack = onBack ?? defaultErrorBack;
  const { openContextMenu } = useContextMenuActions();

  const handleContextMenu = (event: React.MouseEvent) => {
    const items: ContextMenuItemDef[] = [
      {
        kind: "action",
        id: "error-go-home",
        label: "Go home",
        icon: <Home className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (onGoHome) {
            onGoHome();
          } else {
            navigateToRouteState({ kind: "app", tab: "home", bookId: null });
          }
        },
      },
      {
        kind: "action",
        id: "error-go-back",
        label: "Go back",
        icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
        onSelect: handleBack,
      },
      {
        kind: "action",
        id: "error-reload",
        label: onRetry ? "Retry" : "Reload",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (onRetry) {
            onRetry();
          } else {
            defaultErrorReload();
          }
        },
      },
      {
        kind: "action",
        id: "error-open-library",
        label: "Open library",
        icon: <Library className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (onOpenLibrary) {
            onOpenLibrary();
          } else {
            navigateToRouteState({ kind: "app", tab: "library", bookId: null });
          }
        },
      },
    ];
    if (displayCode || detailValue) {
      items.push({ kind: "separator", id: "error-copy-separator" });
    }
    if (displayCode) {
      items.push({
        kind: "action",
        id: "error-copy-code",
        label: "Copy error code",
        icon: <Copy className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          void copyTextToClipboard(displayCode);
        },
      });
    }
    if (detailValue) {
      items.push({
        kind: "action",
        id: "error-copy-detail",
        label: "Copy details",
        icon: <Copy className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          void copyTextToClipboard(detailValue);
        },
      });
    }
    openContextMenu(event, { items, label: "Error actions" });
  };

  useEffect(() => {
    if (variant !== "standalone" || !documentTitle || typeof document === "undefined") {
      return;
    }
    const previousTitle = document.title;
    document.title = documentTitle;
    return () => {
      document.title = previousTitle;
    };
  }, [documentTitle, variant]);

  const codeAccentClass = TONE_TEXT_CLASS[tone];
  const ruleClass = TONE_RULE_CLASS[tone];

  if (variant === "embedded") {
    return (
      <section
        role={role}
        aria-labelledby={headingId}
        onContextMenu={handleContextMenu}
        className="mx-auto flex w-full max-w-[560px] flex-col items-start gap-4 rounded-[16px] bg-[var(--surface-soft)] px-4 py-6 sm:gap-5 sm:rounded-[20px] sm:px-9 sm:py-12"
      >
        <ErrorBody
          headingId={headingId}
          displayCode={displayCode}
          heading={heading}
          description={description}
          note={note}
          detailLabel={detailLabel}
          detailValue={detailValue}
          actions={actions}
          codeAccentClass={codeAccentClass}
          ruleClass={ruleClass}
          embedded={true}
        />
      </section>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu scoping wrapper
    <div
      onContextMenu={handleContextMenu}
      className="flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] text-[var(--foreground)]"
    >
      <div className="mx-auto flex w-full max-w-[840px] flex-1 flex-col px-4 py-6 sm:px-6 sm:py-12">
        <Reveal className="flex flex-1 flex-col">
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

          <main
            role={role}
            aria-labelledby={headingId}
            className="flex flex-1 flex-col justify-center py-8 sm:py-16"
          >
            <div className="flex flex-col gap-6 sm:gap-7">
              <ErrorBody
                headingId={headingId}
                displayCode={displayCode}
                heading={heading}
                description={description}
                note={note}
                detailLabel={detailLabel}
                detailValue={detailValue}
                actions={actions}
                codeAccentClass={codeAccentClass}
                ruleClass={ruleClass}
                embedded={false}
              />

              {recoveryLinks && recoveryLinks.length > 0 && (
                <section
                  aria-label={recoveryTitle ?? "Where to go next"}
                  className="lector-library-card mt-4 flex flex-col gap-2.5 rounded-[16px] p-3.5 sm:gap-3 sm:rounded-[20px] sm:p-6"
                >
                  <h2 className="m-0 px-1 font-sans text-[0.84rem] font-medium text-[var(--muted-foreground)]">
                    {recoveryTitle ?? "Where to go next"}
                  </h2>
                  <ul className="m-0 grid list-none grid-cols-1 gap-1.5 p-0 sm:grid-cols-2">
                    {recoveryLinks.map((link) => {
                      const Icon = link.icon;
                      return (
                        <li key={link.id}>
                          <AppLink
                            to={link.to}
                            onClick={link.onSelect}
                            className="group flex items-start justify-between gap-3 rounded-[14px] px-3.5 py-3 no-underline transition-colors duration-150 hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                          >
                            <div className="flex min-w-0 items-start gap-3">
                              {Icon && (
                                <Icon
                                  className="mt-0.5 size-4 shrink-0 text-[var(--muted-foreground)] transition-colors group-hover:text-[var(--ns-accent)]"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              )}
                              <div className="min-w-0">
                                <span className="block font-serif text-[1.0625rem] leading-snug text-[var(--foreground)]">
                                  {link.label}
                                </span>
                                <span className="mt-0.5 block font-sans text-[0.78rem] leading-snug text-[var(--muted-foreground)]">
                                  {link.description}
                                </span>
                              </div>
                            </div>
                            <ArrowUpRight
                              className="mt-1 size-3.5 shrink-0 text-[var(--ns-accent)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                          </AppLink>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          </main>

          <Separator className="my-6" />

          <footer className="flex flex-wrap items-center justify-between gap-4 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <div className="flex flex-wrap items-center gap-5">
              <AppLink
                to={{ kind: "legal", route: "privacy" }}
                className="text-[var(--muted-foreground)] underline-offset-4 transition-colors hover:text-[var(--ns-accent)] hover:underline"
              >
                Privacy Policy
              </AppLink>
              <AppLink
                to={{ kind: "legal", route: "terms" }}
                className="text-[var(--muted-foreground)] underline-offset-4 transition-colors hover:text-[var(--ns-accent)] hover:underline"
              >
                Terms of Service
              </AppLink>
            </div>
            <Button variant="ghost" size="sm" onClick={handleBack}>
              <ArrowLeft aria-hidden="true" />
              Back
            </Button>
          </footer>
        </Reveal>
      </div>
    </div>
  );
}
