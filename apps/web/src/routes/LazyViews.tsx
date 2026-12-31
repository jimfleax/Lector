import { Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { SplashLoadingBar } from "../SplashScreen.js";

export const LazyReaderShell = lazy(() =>
  import("../reader/ReaderShell.js").then((m) => ({ default: m.ReaderShell })),
);

export const LazyActivityView = lazy(() =>
  import("../activity/ActivityView.js").then((m) => ({ default: m.ActivityView })),
);

export const LazyGoalsEditor = lazy(() =>
  import("../activity/GoalsEditor.js").then((m) => ({ default: m.GoalsEditor })),
);

export const LazyAnnotationsReviewView = lazy(() =>
  import("../annotations/AnnotationsReviewView.js").then((m) => ({
    default: m.AnnotationsReviewView,
  })),
);

export const LazyVocabularyView = lazy(() =>
  import("../vocabulary/VocabularyView.js").then((m) => ({ default: m.VocabularyView })),
);

export const LazyDrivePanel = lazy(() =>
  import("../drive/DrivePanel.js").then((m) => ({ default: m.DrivePanel })),
);

export const LazyDriveOnboardingPage = lazy(() =>
  import("../drive/DriveOnboardingPage.js").then((m) => ({ default: m.DriveOnboardingPage })),
);

export const LazyDiscoverView = lazy(() =>
  import("../discover/DiscoverView.js").then((m) => ({ default: m.DiscoverView })),
);

export const LazySettingsView = lazy(() =>
  import("../settings/SettingsView.js").then((m) => ({ default: m.SettingsView })),
);

export const LazyOfflineStoragePanel = lazy(() =>
  import("../sync/OfflineStoragePanel.js").then((m) => ({ default: m.OfflineStoragePanel })),
);

export const LazyQuoteCardModal = lazy(() =>
  import("../annotations/QuoteCardModal.js").then((m) => ({ default: m.QuoteCardModal })),
);

export const LazyPrivacyPolicyView = lazy(() =>
  import("../legal/PrivacyPolicyView.js").then((m) => ({ default: m.PrivacyPolicyView })),
);

export const LazyTermsOfServiceView = lazy(() =>
  import("../legal/TermsOfServiceView.js").then((m) => ({ default: m.TermsOfServiceView })),
);

export const LazyBookNotFoundView = lazy(() =>
  import("../errors/index.js").then((m) => ({ default: m.BookNotFoundView })),
);

export const LazyErrorPageView = lazy(() =>
  import("../errors/index.js").then((m) => ({ default: m.ErrorPageView })),
);

export const LazyDesktopAuthHandoffPage = lazy(() =>
  import("../auth/DesktopAuthHandoffPage.js").then((m) => ({
    default: m.DesktopAuthHandoffPage,
  })),
);

export interface RouteFallbackProps {
  readonly label?: string;
  readonly fullViewport?: boolean;
}

export function RouteFallback({ label = "Loading…", fullViewport = false }: RouteFallbackProps) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className={
        fullViewport
          ? "flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col items-center justify-center bg-[var(--background)] px-6 py-10 font-sans text-[var(--foreground)]"
          : "flex min-h-[240px] w-full flex-1 flex-col items-center justify-center px-6 py-10 font-sans text-[var(--foreground)]"
      }
    >
      <SplashLoadingBar
        label={label}
        color="var(--ns-accent)"
        trackColor="var(--dot-inactive)"
        labelColor="var(--muted-foreground)"
        width={120}
      />
    </div>
  );
}

export function LazyBoundary({
  label,
  fullViewport = false,
  children,
}: {
  readonly label: string;
  readonly fullViewport?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Suspense fallback={<RouteFallback label={label} fullViewport={fullViewport} />}>
      {children}
    </Suspense>
  );
}

export type LazyComponentProps<T extends ComponentType<never>> =
  T extends ComponentType<infer P> ? P : never;
