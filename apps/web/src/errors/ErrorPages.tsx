import {
  ArrowLeft,
  BookOpen,
  Compass,
  FileText,
  Home,
  Library,
  RefreshCw,
  Settings,
  Shield,
  Wifi,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { type AppTab, type ErrorRouteCode, navigateBack, navigateToRouteState } from "@/router.js";
import { ErrorPageLayout, type ErrorRecoveryLink } from "./ErrorPageLayout.js";
import { getErrorPageMeta } from "./error-catalog.js";

export interface BaseErrorPageProps {
  readonly variant?: "standalone" | "embedded";
  readonly isAuthenticated?: boolean;
  readonly onGoHome?: () => void;
  readonly onBack?: () => void;
  readonly onNavigate?: (tab: AppTab) => void;
  readonly onRetry?: () => void;
}

export interface NotFoundPageProps extends BaseErrorPageProps {
  readonly requestedPath?: string;
}

export interface ForbiddenPageProps extends BaseErrorPageProps {
  readonly onSignOut?: () => void;
}

export interface UnauthorizedPageProps extends BaseErrorPageProps {
  readonly onSignIn?: () => void;
}

export interface ErrorPageViewProps extends NotFoundPageProps {
  readonly code: ErrorRouteCode;
  readonly onSignIn?: () => void;
  readonly onSignOut?: () => void;
}

export interface BookNotFoundViewProps {
  readonly bookId?: string | null;
  readonly onBackToLibrary: () => void;
  readonly onDiscover?: () => void;
  readonly onGoHome?: () => void;
}

function defaultGoHome(): void {
  navigateToRouteState({ kind: "app", tab: "home", bookId: null });
}

function defaultBack(): void {
  navigateBack({ kind: "app", tab: "home", bookId: null });
}

function defaultRetry(): void {
  if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
    window.location.reload();
  }
}

function defaultNavigate(tab: AppTab): void {
  navigateToRouteState({ kind: "app", tab, bookId: null });
}

function buildNotFoundLinks(
  isAuthenticated: boolean,
  onNavigate?: (tab: AppTab) => void,
): readonly ErrorRecoveryLink[] {
  const selectTab = onNavigate ?? defaultNavigate;

  if (isAuthenticated) {
    return [
      {
        id: "home",
        label: "Home",
        description: "Return to your reading desk",
        to: { kind: "app", tab: "home", bookId: null },
        icon: Home,
        onSelect: () => selectTab("home"),
      },
      {
        id: "library",
        label: "Library",
        description: "Browse books on your shelf",
        to: { kind: "app", tab: "library", bookId: null },
        icon: Library,
        onSelect: () => selectTab("library"),
      },
      {
        id: "discover",
        label: "Discover",
        description: "Explore curated public-domain titles",
        to: { kind: "app", tab: "discover", bookId: null },
        icon: Compass,
        onSelect: () => selectTab("discover"),
      },
      {
        id: "settings",
        label: "Settings",
        description: "Manage privacy, sync, and exports",
        to: { kind: "app", tab: "settings", bookId: null },
        icon: Settings,
        onSelect: () => selectTab("settings"),
      },
    ];
  }

  return [
    {
      id: "home",
      label: "Sign in",
      description: "Return to the Lector sign-in page",
      to: { kind: "app", tab: "home", bookId: null },
      icon: BookOpen,
      onSelect: () => selectTab("home"),
    },
    {
      id: "privacy",
      label: "Privacy Policy",
      description: "How Lector keeps your reading private",
      to: { kind: "legal", route: "privacy" },
      icon: Shield,
    },
    {
      id: "terms",
      label: "Terms of Service",
      description: "Draft terms for using Lector",
      to: { kind: "legal", route: "terms" },
      icon: FileText,
    },
  ];
}

export function NotFoundPage({
  variant = "standalone",
  isAuthenticated = false,
  requestedPath,
  onGoHome = defaultGoHome,
  onBack = defaultBack,
  onNavigate,
}: NotFoundPageProps) {
  const meta = getErrorPageMeta("404");

  return (
    <ErrorPageLayout
      displayCode={meta.displayCode}
      documentTitle={meta.documentTitle}
      heading={meta.heading}
      description={meta.description}
      tone={meta.tone}
      variant={variant}
      {...(requestedPath !== undefined
        ? { detailLabel: "Requested", detailValue: requestedPath }
        : {})}
      onBack={onBack}
      onGoHome={onGoHome}
      {...(onNavigate ? { onOpenLibrary: () => onNavigate("library") } : {})}
      actions={
        <>
          <Button size={variant === "standalone" ? "lg" : "default"} onClick={onGoHome}>
            <Home aria-hidden="true" />
            Go home
          </Button>
          <Button
            variant="secondary"
            size={variant === "standalone" ? "lg" : "default"}
            onClick={onBack}
          >
            <ArrowLeft aria-hidden="true" />
            Go back
          </Button>
        </>
      }
      {...(variant === "standalone"
        ? {
            recoveryTitle: "Where to go next",
            recoveryLinks: buildNotFoundLinks(isAuthenticated, onNavigate),
          }
        : {})}
    />
  );
}

export function UnauthorizedPage({
  variant = "standalone",
  onGoHome = defaultGoHome,
  onBack = defaultBack,
  onNavigate,
  onRetry,
  onSignIn,
}: UnauthorizedPageProps) {
  const meta = getErrorPageMeta("401");
  const handleSignIn = onSignIn ?? onGoHome;

  return (
    <ErrorPageLayout
      displayCode={meta.displayCode}
      documentTitle={meta.documentTitle}
      heading={meta.heading}
      description={meta.description}
      {...(meta.note !== undefined ? { note: meta.note } : {})}
      tone={meta.tone}
      variant={variant}
      role="alert"
      onBack={onBack}
      onGoHome={onGoHome}
      {...(onRetry ? { onRetry } : {})}
      {...(onNavigate ? { onOpenLibrary: () => onNavigate("library") } : {})}
      actions={
        <>
          <Button size={variant === "standalone" ? "lg" : "default"} onClick={handleSignIn}>
            Sign in
          </Button>
          <Button
            variant="secondary"
            size={variant === "standalone" ? "lg" : "default"}
            onClick={onBack}
          >
            <ArrowLeft aria-hidden="true" />
            Go back
          </Button>
        </>
      }
    />
  );
}

export function ForbiddenPage({
  variant = "standalone",
  isAuthenticated = false,
  onGoHome = defaultGoHome,
  onBack = defaultBack,
  onNavigate,
  onRetry,
  onSignOut,
}: ForbiddenPageProps) {
  const meta = getErrorPageMeta("403");

  return (
    <ErrorPageLayout
      displayCode={meta.displayCode}
      documentTitle={meta.documentTitle}
      heading={meta.heading}
      description={meta.description}
      tone={meta.tone}
      variant={variant}
      role="alert"
      onBack={onBack}
      onGoHome={onGoHome}
      {...(onRetry ? { onRetry } : {})}
      {...(onNavigate ? { onOpenLibrary: () => onNavigate("library") } : {})}
      actions={
        <>
          <Button size={variant === "standalone" ? "lg" : "default"} onClick={onGoHome}>
            <Home aria-hidden="true" />
            Go home
          </Button>
          <Button
            variant="secondary"
            size={variant === "standalone" ? "lg" : "default"}
            onClick={onBack}
          >
            <ArrowLeft aria-hidden="true" />
            Go back
          </Button>
          {isAuthenticated && onSignOut && (
            <Button
              variant="ghost"
              size={variant === "standalone" ? "lg" : "default"}
              onClick={onSignOut}
            >
              Sign out
            </Button>
          )}
        </>
      }
    />
  );
}

export function ServerErrorPage({
  variant = "standalone",
  onGoHome = defaultGoHome,
  onBack = defaultBack,
  onNavigate,
  onRetry = defaultRetry,
}: BaseErrorPageProps) {
  const meta = getErrorPageMeta("500");

  return (
    <ErrorPageLayout
      displayCode={meta.displayCode}
      documentTitle={meta.documentTitle}
      heading={meta.heading}
      description={meta.description}
      {...(meta.note !== undefined ? { note: meta.note } : {})}
      tone={meta.tone}
      variant={variant}
      role="alert"
      onBack={onBack}
      onGoHome={onGoHome}
      {...(onRetry ? { onRetry } : {})}
      {...(onNavigate ? { onOpenLibrary: () => onNavigate("library") } : {})}
      actions={
        <>
          <Button size={variant === "standalone" ? "lg" : "default"} onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Try again
          </Button>
          <Button
            variant="secondary"
            size={variant === "standalone" ? "lg" : "default"}
            onClick={onGoHome}
          >
            <Home aria-hidden="true" />
            Go home
          </Button>
        </>
      }
    />
  );
}

export function ServiceUnavailablePage({
  variant = "standalone",
  isAuthenticated = false,
  onGoHome = defaultGoHome,
  onBack = defaultBack,
  onNavigate,
  onRetry = defaultRetry,
}: BaseErrorPageProps) {
  const meta = getErrorPageMeta("503");
  const selectTab = onNavigate ?? defaultNavigate;

  return (
    <ErrorPageLayout
      displayCode={meta.displayCode}
      documentTitle={meta.documentTitle}
      heading={meta.heading}
      description={meta.description}
      {...(meta.note !== undefined ? { note: meta.note } : {})}
      tone={meta.tone}
      variant={variant}
      role="alert"
      onBack={onBack}
      onGoHome={onGoHome}
      {...(onRetry ? { onRetry } : {})}
      {...(onNavigate ? { onOpenLibrary: () => onNavigate("library") } : {})}
      actions={
        <>
          <Button size={variant === "standalone" ? "lg" : "default"} onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Try again
          </Button>
          {isAuthenticated ? (
            <Button
              variant="secondary"
              size={variant === "standalone" ? "lg" : "default"}
              onClick={() => selectTab("library")}
            >
              <Library aria-hidden="true" />
              Open library
            </Button>
          ) : (
            <Button
              variant="secondary"
              size={variant === "standalone" ? "lg" : "default"}
              onClick={onGoHome}
            >
              <Home aria-hidden="true" />
              Go home
            </Button>
          )}
        </>
      }
    />
  );
}

export function OfflinePage({
  variant = "standalone",
  isAuthenticated = false,
  onGoHome = defaultGoHome,
  onBack = defaultBack,
  onNavigate,
  onRetry = defaultRetry,
}: BaseErrorPageProps) {
  const meta = getErrorPageMeta("offline");
  const selectTab = onNavigate ?? defaultNavigate;

  return (
    <ErrorPageLayout
      displayCode={meta.displayCode}
      documentTitle={meta.documentTitle}
      heading={meta.heading}
      description={meta.description}
      {...(meta.note !== undefined ? { note: meta.note } : {})}
      tone={meta.tone}
      variant={variant}
      role="status"
      onBack={onBack}
      onGoHome={onGoHome}
      onRetry={onRetry}
      onOpenLibrary={() => selectTab("library")}
      actions={
        <>
          <Button size={variant === "standalone" ? "lg" : "default"} onClick={onRetry}>
            <Wifi aria-hidden="true" />
            Check connection
          </Button>
          {isAuthenticated ? (
            <Button
              variant="secondary"
              size={variant === "standalone" ? "lg" : "default"}
              onClick={() => selectTab("library")}
            >
              <Library aria-hidden="true" />
              Open library
            </Button>
          ) : (
            <Button
              variant="secondary"
              size={variant === "standalone" ? "lg" : "default"}
              onClick={onGoHome}
            >
              <Home aria-hidden="true" />
              Go home
            </Button>
          )}
        </>
      }
    />
  );
}

/** Embedded 404 panel rendered inside the workspace when `/books/<id>` cannot be found. */
export function BookNotFoundView({
  bookId,
  onBackToLibrary,
  onDiscover,
  onGoHome,
}: BookNotFoundViewProps) {
  return (
    <div className="flex flex-1 items-center justify-center py-10 sm:py-16">
      <ErrorPageLayout
        variant="embedded"
        displayCode="404"
        heading="Book not found"
        description="This book isn’t in your library. It may have been removed or belongs to a different account."
        {...(bookId ? { detailLabel: "Book ID", detailValue: bookId } : {})}
        tone="accent"
        onOpenLibrary={onBackToLibrary}
        {...(onGoHome ? { onGoHome } : {})}
        actions={
          <>
            <Button onClick={onBackToLibrary}>
              <Library aria-hidden="true" />
              Back to library
            </Button>
            {onDiscover && (
              <Button variant="secondary" onClick={onDiscover}>
                <Compass aria-hidden="true" />
                Discover books
              </Button>
            )}
            {onGoHome && (
              <Button variant="ghost" onClick={onGoHome}>
                <Home aria-hidden="true" />
                Go home
              </Button>
            )}
          </>
        }
      />
    </div>
  );
}

/** Route-level dispatcher rendering the matching error page for any `ErrorRouteCode`. */
export function ErrorPageView({
  code,
  requestedPath,
  onSignIn,
  onSignOut,
  ...rest
}: ErrorPageViewProps) {
  switch (code) {
    case "401":
      return <UnauthorizedPage {...rest} {...(onSignIn !== undefined ? { onSignIn } : {})} />;
    case "403":
      return <ForbiddenPage {...rest} {...(onSignOut !== undefined ? { onSignOut } : {})} />;
    case "500":
      return <ServerErrorPage {...rest} />;
    case "503":
      return <ServiceUnavailablePage {...rest} />;
    case "offline":
      return <OfflinePage {...rest} />;
    case "404":
      return <NotFoundPage {...rest} {...(requestedPath !== undefined ? { requestedPath } : {})} />;
  }
}
