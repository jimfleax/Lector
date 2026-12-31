import type { BookRecord, ThemePreference, UserProfile } from "@lector/contracts";
import { AppShell } from "@lector/ui";
import { Cloud, FileText, Home, LogIn, Shield } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoute } from "./AppLink.js";
import { AppWorkspace } from "./AppWorkspace.js";
import { SplashLoadingBar, SplashScreen } from "./SplashScreen.js";
import { AuthPanel, type AuthView } from "./auth/AuthPanel.js";
import { ReadingVideoPanel } from "./auth/ReadingVideoPanel.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { type ContextMenuItemDef, ContextMenuProvider } from "./components/ui/context-menu.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
import type { DesktopSessionStatus } from "./desktop-bridge.js";
import { clearDriveAccessHint, readDriveAccessHint } from "./drive/drive-access-hint.js";
import { useDrive } from "./drive/useDrive.js";
import { getWebEnv } from "./env.js";
import { redirectToUrl, reloadPage } from "./lib/browser.js";
import { deleteAccountCoverCache } from "./library/cover-store.js";
import {
  createDesktopPersistentFileStore,
  getDesktopFileStoreBridge,
} from "./library/desktop-persistent-file-store.js";
import { LandingPage } from "./landing/LandingPage.js";
import { clearAccountLocalProgress } from "./reader/progress-store.js";
import {
  type AppTab,
  DEFAULT_TAB,
  type LegalRoute,
  navigateBack,
  navigateToRouteState,
} from "./router.js";
import {
  LazyBoundary,
  LazyDesktopAuthHandoffPage,
  LazyDriveOnboardingPage,
  LazyErrorPageView,
  LazyPrivacyPolicyView,
  LazyTermsOfServiceView,
} from "./routes/LazyViews.js";
import { PwaBanners } from "./pwa/PwaBanners.js";
import { LogoutWarningDialog } from "./sync/LogoutWarningDialog.js";
import { createOfflineActivityApi } from "./sync/offline-activity-api.js";
import { createOfflineAdapter } from "./sync/offline-adapter.js";
import { createOfflineLibraryApi } from "./sync/offline-library-api.js";
import {
  createOfflineAnnotationsApi,
  createOfflineVocabularyApi,
} from "./sync/offline-mutations.js";
import { runLogoutGate, useSync } from "./sync/useSync.js";
import { useThemePreference } from "./theme/useThemePreference.js";
import { AppServicesProvider, useAppServices } from "./workspace/AppServicesContext.js";
import { useAccountStorage } from "./workspace/useAccountStorage.js";
import { useDesktopBridge } from "./workspace/useDesktopBridge.js";
import { useDriveOAuthCallback } from "./workspace/useDriveOAuthCallback.js";
import { usePreferencesUpdater } from "./workspace/usePreferencesUpdater.js";
import {
  WorkspaceContextMenuRegistrarContext,
  buildNavHistoryMenuItems,
  buildThemeMenuItem,
  normalizeOfflineRetentionDays,
} from "./workspace/workspace-menu-helpers.js";

export interface AppProps {
  /** Explicit initial tab override (useful for unit tests); otherwise derived from URL hash. */
  readonly initialTab?: AppTab;
  /** Defaults to getWebEnv().autoLoadSession (true unless VITE_AUTO_LOAD_SESSION=false/0). */
  readonly autoLoadSession?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadSync?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadDrive?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadAi?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadPhase7?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadLibrary?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadAnnotations?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadVocabulary?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadActivity?: boolean;
  /** Defaults to autoLoadSession so prod tracks reading activity while isolated CI e2e avoids unmocked 503s. */
  readonly trackReadingActivity?: boolean;
}

export function App(props: AppProps = {}) {
  const { apiBaseUrl, googlePickerApiKey } = getWebEnv();
  return (
    <AppServicesProvider apiBaseUrl={apiBaseUrl} googlePickerApiKey={googlePickerApiKey}>
      <AppInner {...props} />
    </AppServicesProvider>
  );
}

function AppInner({
  initialTab,
  autoLoadSession,
  autoLoadSync,
  autoLoadDrive,
  autoLoadAi,
  autoLoadPhase7,
  autoLoadLibrary,
  autoLoadAnnotations,
  autoLoadVocabulary,
  autoLoadActivity,
  trackReadingActivity,
}: AppProps = {}) {
  const { googleClientId, autoLoadSession: envAutoLoadSession } = getWebEnv();
  const {
    authApi,
    libraryApi,
    annotationsApi,
    vocabularyApi,
    activityApi,
    syncApi,
    driveApi,
    aiApi,
    discoverApi,
    catalogApi,
    reviewsApi,
    settingsApi,
    drivePickerLoader,
  } = useAppServices();
  const resolvedAutoLoadSession = autoLoadSession ?? envAutoLoadSession;
  const resolvedAutoLoadSync = autoLoadSync ?? resolvedAutoLoadSession;
  const resolvedAutoLoadDrive = autoLoadDrive ?? resolvedAutoLoadSession;
  const resolvedAutoLoadAi = autoLoadAi ?? resolvedAutoLoadSession;
  const resolvedAutoLoadPhase7 = autoLoadPhase7 ?? resolvedAutoLoadSession;
  const resolvedAutoLoadLibrary = autoLoadLibrary ?? resolvedAutoLoadSession;
  const resolvedAutoLoadAnnotations = autoLoadAnnotations ?? resolvedAutoLoadSession;
  const resolvedAutoLoadVocabulary = autoLoadVocabulary ?? resolvedAutoLoadSession;
  const resolvedAutoLoadActivity = autoLoadActivity ?? resolvedAutoLoadSession;
  const resolvedTrackReadingActivity = trackReadingActivity ?? resolvedAutoLoadSession;

  const [authView, setAuthView] = useState<AuthView>(() =>
    resolvedAutoLoadSession ? "loading" : "signed_out",
  );
  const [authUser, setAuthUser] = useState<UserProfile | null>(null);
  const [sessionChecked, setSessionChecked] = useState(!resolvedAutoLoadSession);
  const [desktopSessionError, setDesktopSessionError] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [pendingPostAuthDriveCheck, setPendingPostAuthDriveCheck] = useState(false);
  const [redirectingToDrive, setRedirectingToDrive] = useState(false);
  const [workspaceContextMenuItems, setWorkspaceContextMenuItems] = useState<
    readonly ContextMenuItemDef[] | null
  >(null);

  const prevAuthViewRef = useRef<AuthView>(authView);

  const handleDesktopSessionChanged = useCallback(
    (status: DesktopSessionStatus) => {
      if (status.signedIn) {
        setDesktopSessionError(null);
        void authApi
          .getSession()
          .then((session) => {
            if (session.authenticated) {
              prevAuthViewRef.current = "ready";
              setAuthUser(session.user);
              setAuthView("ready");
              setSessionChecked(true);
              setPendingPostAuthDriveCheck(true);
            }
          })
          .catch((err) => {
            setDesktopSessionError(
              err instanceof Error
                ? err.message
                : "Couldn't refresh your desktop session. Please try again.",
            );
          });
      } else {
        prevAuthViewRef.current = "signed_out";
        setDesktopSessionError(null);
        setAuthUser(null);
        setAuthView("signed_out");
        setSessionChecked(true);
      }
    },
    [authApi],
  );
  const desktop = useDesktopBridge(handleDesktopSessionChanged);

  const route = useRoute();
  const [tabOverride, setTabOverride] = useState<AppTab | undefined>(initialTab);
  const legalRoute: LegalRoute | null = route.kind === "legal" ? route.route : null;
  const errorRoute = route.kind === "error" ? route : null;
  const isDesktopAuthRoute = route.kind === "desktop-auth";
  const isSignInRoute = route.kind === "signin";
  const activeTab: AppTab = tabOverride ?? (route.kind === "app" ? route.tab : "home");
  const isRootAppRoute = route.kind === "app" && activeTab === DEFAULT_TAB && route.bookId === null;
  const urlBookId: string | null = route.kind === "app" ? route.bookId : null;
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [missingBookId, setMissingBookId] = useState<string | null>(null);
  const effectiveActiveBook =
    urlBookId !== null && activeBook?.publicId === urlBookId ? activeBook : null;
  const pendingBookId = urlBookId !== null && effectiveActiveBook === null ? urlBookId : null;
  const [logoutWarningOpen, setLogoutWarningOpen] = useState(false);

  const logoutResolverRef = useRef<((proceed: boolean) => void) | null>(null);
  const accountId = authUser?.id ?? null;
  const clearExtraLocalData = useCallback(() => {
    if (accountId) {
      clearAccountLocalProgress(accountId);
      clearDriveAccessHint(accountId);
      void deleteAccountCoverCache(accountId);
    }
  }, [accountId]);
  const desktopFileStore = useMemo(() => {
    const desktopStoreBridge = getDesktopFileStoreBridge();
    return desktopStoreBridge ? createDesktopPersistentFileStore(desktopStoreBridge) : null;
  }, []);
  const {
    fileStore,
    localAiCache,
    getIdbStore,
    clearLocalData: handleClearLocalData,
  } = useAccountStorage(accountId, clearExtraLocalData);
  const effectiveFileStore = desktopFileStore ?? fileStore;

  const sync = useSync({
    api: syncApi,
    accountId,
    autoLoadSync: authView === "ready" && resolvedAutoLoadSync,
  });

  const refreshPendingCountRef = useRef<(() => Promise<void>) | undefined>(
    sync.refreshPendingCount,
  );
  useEffect(() => {
    refreshPendingCountRef.current = sync.refreshPendingCount;
  }, [sync.refreshPendingCount]);

  const offlineAdapter = useMemo(() => {
    if (!getIdbStore || !resolvedAutoLoadSync) {
      return null;
    }
    return createOfflineAdapter({
      getStore: async () => await getIdbStore().catch(() => null),
      onEnqueued: () => {
        void refreshPendingCountRef.current?.();
      },
    });
  }, [getIdbStore, resolvedAutoLoadSync]);

  const effectiveLibraryApi = useMemo(
    () => (offlineAdapter ? createOfflineLibraryApi(libraryApi, offlineAdapter) : libraryApi),
    [libraryApi, offlineAdapter],
  );
  const effectiveAnnotationsApi = useMemo(
    () =>
      offlineAdapter ? createOfflineAnnotationsApi(annotationsApi, offlineAdapter) : annotationsApi,
    [annotationsApi, offlineAdapter],
  );
  const effectiveVocabularyApi = useMemo(
    () =>
      offlineAdapter ? createOfflineVocabularyApi(vocabularyApi, offlineAdapter) : vocabularyApi,
    [offlineAdapter, vocabularyApi],
  );
  const effectiveActivityApi = useMemo(
    () => (offlineAdapter ? createOfflineActivityApi(activityApi, offlineAdapter) : activityApi),
    [activityApi, offlineAdapter],
  );

  const drive = useDrive({
    driveApi,
    accountId,
    fileStore: effectiveFileStore,
    pickerLoader: drivePickerLoader,
    autoLoad: authView === "ready" && resolvedAutoLoadDrive,
  });

  const hasStoredDriveAccess =
    drive.hasStoredDriveAccess === true || readDriveAccessHint(accountId) === true;

  const {
    driveOnboardingSkipped,
    driveConnecting,
    driveCallbackError,
    setDriveCallbackError,
    continueWithoutDrive: handleContinueWithoutDrive,
    resetOnSignOut: resetDriveOnboardingOnSignOut,
  } = useDriveOAuthCallback({
    accountId,
    authReady: authView === "ready",
    drive,
    onClearTabOverride: () => setTabOverride(undefined),
  });

  useEffect(() => {
    if (urlBookId === null && activeBook !== null) {
      setActiveBook(null);
    }
    if (urlBookId === null && missingBookId !== null) {
      setMissingBookId(null);
    } else if (urlBookId !== null && missingBookId !== null && missingBookId !== urlBookId) {
      setMissingBookId(null);
    }
  }, [activeBook, missingBookId, urlBookId]);

  const handleLegalBack = useCallback(() => {
    if (authView === "ready") {
      setActiveBook(null);
      setMissingBookId(null);
    }
    navigateBack({ kind: "app", tab: "home", bookId: null });
  }, [authView]);

  const handleErrorGoHome = useCallback(() => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab: "home", bookId: null });
  }, []);

  const handleGoSignIn = useCallback(() => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "signin" });
  }, []);

  useEffect(() => {
    if (authView === "ready" && isSignInRoute) {
      navigateToRouteState({ kind: "app", tab: "home", bookId: null }, { replace: true });
    }
  }, [authView, isSignInRoute]);

  const handleSelectTab = useCallback((tab: AppTab) => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab, bookId: null });
  }, []);

  const handleOpenBook = useCallback((book: BookRecord) => {
    setTabOverride(undefined);
    setActiveBook(book);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab: "library", bookId: book.publicId });
  }, []);

  const handleCloseBook = useCallback(() => {
    setActiveBook(null);
    setMissingBookId(null);
    navigateBack({ kind: "app", tab: activeTab, bookId: null });
  }, [activeTab]);

  const handleResolvePendingBook = useCallback(
    (book: BookRecord | null) => {
      if (book) {
        setMissingBookId(null);
        setActiveBook(book);
        return;
      }
      setTabOverride(undefined);
      setActiveBook(null);
      setMissingBookId(pendingBookId);
    },
    [pendingBookId],
  );

  const handleDismissMissingBook = useCallback(() => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab: "library", bookId: null }, { replace: true });
  }, []);

  const handleErrorRetry = useCallback(() => {
    if (errorRoute?.code === "offline") {
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        navigateBack({ kind: "app", tab: "home", bookId: null });
      }
      return;
    }
    reloadPage();
  }, [errorRoute?.code]);

  const handleAuthStateChange = useCallback((view: AuthView, user: UserProfile | null) => {
    const prevView = prevAuthViewRef.current;
    prevAuthViewRef.current = view;
    setAuthView(view);
    setAuthUser(user);
    if (view !== "loading") {
      setSessionChecked(true);
    }
    if (prevView === "ready" && view === "signed_out") {
      setWorkspaceReady(false);
      setPendingPostAuthDriveCheck(false);
      setActiveBook(null);
      setMissingBookId(null);
      setTabOverride(undefined);
      navigateToRouteState({ kind: "app", tab: "home", bookId: null }, { replace: true });
    } else if (prevView === "signed_out" && view === "ready") {
      setPendingPostAuthDriveCheck(true);
    } else if (view !== "ready") {
      setWorkspaceReady(false);
      setPendingPostAuthDriveCheck(false);
    }
  }, []);

  const handleWorkspaceReadinessChange = useCallback((ready: boolean) => {
    if (ready) {
      setWorkspaceReady(true);
    }
  }, []);

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
  }, []);

  const handleOpenPrivacyFromOnboarding = useCallback(() => {
    navigateToRouteState({ kind: "legal", route: "privacy" });
  }, []);

  const showDriveConnecting = authView === "ready" && driveConnecting;

  const driveStatusPending =
    authView === "ready" &&
    resolvedAutoLoadDrive &&
    !driveOnboardingSkipped &&
    !driveConnecting &&
    drive.status === null &&
    drive.error === null &&
    driveCallbackError === null;

  useEffect(() => {
    if (pendingPostAuthDriveCheck && !driveStatusPending) {
      setPendingPostAuthDriveCheck(false);
    }
  }, [driveStatusPending, pendingPostAuthDriveCheck]);

  const driveCheckPending = !hasStoredDriveAccess && driveStatusPending;

  const showDriveCheck =
    !showSplash && driveStatusPending && (pendingPostAuthDriveCheck || !hasStoredDriveAccess);

  const showDriveOnboarding =
    authView === "ready" &&
    resolvedAutoLoadDrive &&
    !driveOnboardingSkipped &&
    !driveConnecting &&
    !driveStatusPending &&
    (drive.status !== null
      ? drive.status.status !== "connected"
      : !hasStoredDriveAccess && drive.error !== null);

  const isAppReady =
    legalRoute !== null ||
    errorRoute !== null ||
    isDesktopAuthRoute ||
    (authView !== "loading" &&
      (authView !== "ready" ||
        showDriveConnecting ||
        showDriveOnboarding ||
        (!driveCheckPending && workspaceReady)));
  const splashLoadingMessage =
    authView === "loading"
      ? "Checking your account…"
      : driveConnecting
        ? "Connecting Google Drive…"
        : driveCheckPending
          ? "Checking Google Drive…"
          : authView === "ready" && !workspaceReady && !showDriveOnboarding
            ? "Preparing your library…"
            : undefined;

  const handleBeforeLogout = useCallback(async (): Promise<boolean> => {
    return runLogoutGate(sync.pendingCount, () => {
      return new Promise<boolean>((resolve) => {
        logoutResolverRef.current = resolve;
        setLogoutWarningOpen(true);
      });
    });
  }, [sync.pendingCount]);

  const handleCancelLogout = useCallback(() => {
    setLogoutWarningOpen(false);
    const resolve = logoutResolverRef.current;
    logoutResolverRef.current = null;
    resolve?.(false);
  }, []);

  const handleConfirmLogout = useCallback(() => {
    setLogoutWarningOpen(false);
    const resolve = logoutResolverRef.current;
    logoutResolverRef.current = null;
    resolve?.(true);
  }, []);

  const currentTheme: ThemePreference = authUser?.preferences.theme ?? "system";
  useThemePreference(currentTheme);

  const currentOfflineRetentionDays = normalizeOfflineRetentionDays(
    authUser?.preferences.offlineRetentionDays,
  );
  const currentDriveAutoUpload = authUser?.preferences.driveAutoUpload !== false;

  const prefs = usePreferencesUpdater({
    authApi,
    authUser,
    onUserUpdated: setAuthUser,
  });

  const handleSignOut = useCallback(() => {
    if (prefs.accountBusy) {
      return;
    }
    void (async () => {
      const allowed = await handleBeforeLogout();
      if (!allowed) {
        return;
      }
      prefs.setAccountBusy(true);
      setSignOutError(null);
      try {
        await authApi.logout();
        resetDriveOnboardingOnSignOut();
        setAuthUser(null);
        setAuthView("signed_out");
      } catch (err) {
        setSignOutError(
          err instanceof Error ? err.message : "Couldn't sign out right now. Please try again.",
        );
      } finally {
        prefs.setAccountBusy(false);
      }
    })();
  }, [authApi, handleBeforeLogout, prefs, resetDriveOnboardingOnSignOut]);

  const handleAccountDeleted = useCallback(() => {
    handleClearLocalData();
    resetDriveOnboardingOnSignOut();
    setRedirectingToDrive(false);
    setDesktopSessionError(null);
    setSignOutError(null);
    setWorkspaceReady(false);
    setPendingPostAuthDriveCheck(false);
    setActiveBook(null);
    setMissingBookId(null);
    setTabOverride(undefined);
    prevAuthViewRef.current = "signed_out";
    setAuthUser(null);
    setAuthView("signed_out");
    navigateToRouteState({ kind: "app", tab: "home", bookId: null }, { replace: true });
  }, [handleClearLocalData, resetDriveOnboardingOnSignOut]);

  const showAuthStage = authView !== "ready";
  const showLandingPage =
    showAuthStage &&
    authView === "signed_out" &&
    desktop.bridge === null &&
    !isSignInRoute &&
    isRootAppRoute;

  const appGlobalContextMenuItems = useMemo<ContextMenuItemDef[]>(() => {
    const items: ContextMenuItemDef[] = [
      ...buildNavHistoryMenuItems({ idPrefix: "app" }),
      { kind: "separator", id: "app-nav-separator" },
      {
        kind: "action",
        id: "app-home",
        label: "Home",
        icon: <Home className="size-4" strokeWidth={1.75} />,
        onSelect: handleErrorGoHome,
      },
      ...(!authUser
        ? [
            {
              kind: "action" as const,
              id: "app-signin",
              label: "Sign in",
              icon: <LogIn className="size-4" strokeWidth={1.75} />,
              onSelect: handleGoSignIn,
            },
          ]
        : []),
      {
        kind: "action",
        id: "app-privacy",
        label: "Privacy Policy",
        icon: <Shield className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateToRouteState({ kind: "legal", route: "privacy" }),
      },
      {
        kind: "action",
        id: "app-terms",
        label: "Terms of Service",
        icon: <FileText className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateToRouteState({ kind: "legal", route: "terms" }),
      },
    ];

    if (authUser) {
      items.push(
        { kind: "separator", id: "app-theme-separator" },
        buildThemeMenuItem({
          idPrefix: "app",
          theme: currentTheme,
          disabled: prefs.accountBusy,
          onThemeChange: prefs.changeTheme,
        }),
      );
    }

    return items;
  }, [
    authUser,
    currentTheme,
    handleErrorGoHome,
    handleGoSignIn,
    prefs.accountBusy,
    prefs.changeTheme,
  ]);

  const effectiveGlobalContextMenuItems = useMemo<ContextMenuItemDef[]>(
    () => (workspaceContextMenuItems ? [...workspaceContextMenuItems] : appGlobalContextMenuItems),
    [appGlobalContextMenuItems, workspaceContextMenuItems],
  );

  return (
    <MotionConfig reducedMotion="user">
      <ContextMenuProvider globalItems={effectiveGlobalContextMenuItems}>
        <TooltipProvider>
          <WorkspaceContextMenuRegistrarContext.Provider value={setWorkspaceContextMenuItems}>
            <ErrorBoundary
              variant="standalone"
              title="Lector hit an unexpected error"
              description="Please try again to get back to your library."
              onGoHome={handleErrorGoHome}
            >
              <AppShell>
                <AnimatePresence>
                  {showSplash && (
                    <SplashScreen
                      key="lector-splash"
                      isAppReady={isAppReady}
                      loadingMessage={splashLoadingMessage}
                      onComplete={handleSplashComplete}
                    />
                  )}
                </AnimatePresence>

                {desktopSessionError && (
                  <p
                    role="alert"
                    className="m-0 bg-[var(--destructive-soft)] px-4 py-2 text-center text-[0.8125rem] text-[var(--destructive)]"
                  >
                    {desktopSessionError}
                  </p>
                )}
                {signOutError && (
                  <p
                    role="alert"
                    className="m-0 bg-[var(--destructive-soft)] px-4 py-2 text-center text-[0.8125rem] text-[var(--destructive)]"
                  >
                    {signOutError}
                  </p>
                )}

                {legalRoute === "privacy" ? (
                  <LazyBoundary label="Loading Privacy Policy…" fullViewport>
                    <LazyPrivacyPolicyView onBack={handleLegalBack} />
                  </LazyBoundary>
                ) : legalRoute === "terms" ? (
                  <LazyBoundary label="Loading Terms of Service…" fullViewport>
                    <LazyTermsOfServiceView onBack={handleLegalBack} />
                  </LazyBoundary>
                ) : isDesktopAuthRoute ? (
                  <LazyBoundary label="Loading sign-in…" fullViewport>
                    <LazyDesktopAuthHandoffPage
                      authClient={authApi}
                      authView={authView}
                      user={authUser}
                      autoLoadSession={sessionChecked ? false : resolvedAutoLoadSession}
                      onAuthStateChange={handleAuthStateChange}
                      onCancel={handleErrorGoHome}
                      {...(googleClientId !== undefined ? { googleClientId } : {})}
                    />
                  </LazyBoundary>
                ) : errorRoute !== null ? (
                  <LazyBoundary label="Loading…" fullViewport>
                    <LazyErrorPageView
                      code={errorRoute.code}
                      {...(errorRoute.requestedPath !== undefined
                        ? { requestedPath: errorRoute.requestedPath }
                        : {})}
                      isAuthenticated={authView === "ready"}
                      onGoHome={handleErrorGoHome}
                      onBack={handleLegalBack}
                      onNavigate={handleSelectTab}
                      onRetry={handleErrorRetry}
                      onSignIn={handleGoSignIn}
                      onSignOut={handleSignOut}
                    />
                  </LazyBoundary>
                ) : showLandingPage ? (
                  <LandingPage isRevealed={!showSplash} />
                ) : showAuthStage ? (
                  <div className="lector-split-shell grid h-[var(--app-viewport-h,100dvh)] w-full grid-cols-1 overflow-hidden lg:grid-cols-2">
                    <motion.main
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      className="relative box-border flex h-[var(--app-viewport-h,100dvh)] w-full flex-col overflow-y-auto px-4 py-4 sm:px-10 sm:py-8"
                    >
                      <header className="lector-split-wordmark">
                        <h1>Lector</h1>
                      </header>

                      <div className="flex flex-1 flex-col items-center justify-center py-10 lg:py-8">
                        <AuthPanel
                          key="lector-auth-panel"
                          autoLoadSession={sessionChecked ? false : resolvedAutoLoadSession}
                          onAuthStateChange={handleAuthStateChange}
                          onBeforeLogout={handleBeforeLogout}
                          embedded
                          hideWhenReady
                          {...(googleClientId !== undefined ? { googleClientId } : {})}
                          {...(desktop.bridge
                            ? {
                                desktopSignIn: {
                                  busy: desktop.oauthBusy,
                                  message: desktop.oauthMessage,
                                  warning:
                                    desktop.storageStatus &&
                                    !desktop.storageStatus.persistentAllowed
                                      ? (desktop.storageStatus.warning ??
                                        "Your device can't save your sign-in permanently, so you'll need to sign in again next time you open Lector.")
                                      : null,
                                  onSignIn: desktop.startDesktopSignIn,
                                },
                              }
                            : {})}
                        />
                      </div>
                    </motion.main>
                    <aside className="hidden box-border lg:block lg:h-[var(--app-viewport-h,100dvh)] lg:p-4 lg:pl-0">
                      <ReadingVideoPanel />
                    </aside>
                  </div>
                ) : showDriveConnecting ? (
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label="Finishing Google Drive setup"
                    aria-busy="true"
                    className="flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] px-4 py-4 font-sans text-[var(--foreground)] sm:px-8 sm:py-8 lg:px-[52px]"
                  >
                    <header className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-4">
                      <span className="font-display text-[1.5rem] leading-none tracking-[-0.02em] text-[var(--ns-accent)]">
                        Lector
                      </span>
                    </header>
                    <main className="mx-auto flex w-full max-w-[520px] flex-1 flex-col items-center justify-center py-10 text-center">
                      <div className="flex w-full flex-col items-center gap-6 rounded-[20px] bg-[var(--surface-soft)] px-6 py-10 sm:px-10 sm:py-12">
                        <span
                          aria-hidden="true"
                          className="flex size-12 items-center justify-center rounded-[14px] bg-[var(--background)] text-[var(--ns-accent)]"
                        >
                          <Cloud className="size-6" strokeWidth={1.75} />
                        </span>
                        <div className="flex flex-col gap-2">
                          <h1 className="m-0 font-serif text-[clamp(1.4rem,3vw,1.9rem)] leading-tight font-normal tracking-[-0.02em] text-[var(--foreground)]">
                            Finishing Google Drive setup…
                          </h1>
                          <p className="m-0 max-w-[40ch] text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
                            Completing your connection and getting your Lector home ready.
                          </p>
                        </div>
                        <SplashLoadingBar
                          label="Connecting your account…"
                          color="var(--ns-accent)"
                          trackColor="var(--dot-inactive)"
                          labelColor="var(--muted-foreground)"
                          width={140}
                        />
                      </div>
                    </main>
                  </div>
                ) : showDriveCheck ? (
                  <div
                    role="status"
                    aria-label="Checking Google Drive connection"
                    aria-busy="true"
                    className="flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] px-3 py-4 font-sans text-[var(--foreground)] sm:px-8 sm:py-8 lg:px-[52px]"
                  >
                    <header className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-4">
                      <span className="font-display text-[1.5rem] leading-none tracking-[-0.02em] text-[var(--ns-accent)]">
                        Lector
                      </span>
                    </header>
                    <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center py-10 text-center">
                      <SplashLoadingBar
                        label="Checking Google Drive…"
                        color="var(--ns-accent)"
                        trackColor="var(--dot-inactive)"
                        labelColor="var(--muted-foreground)"
                        width={120}
                      />
                    </main>
                  </div>
                ) : showDriveOnboarding ? (
                  <LazyBoundary label="Loading Google Drive setup…" fullViewport>
                    <LazyDriveOnboardingPage
                      user={authUser}
                      busy={drive.isBusy || drive.isLoading || prefs.accountBusy}
                      connecting={redirectingToDrive}
                      error={driveCallbackError ?? drive.error}
                      unavailable={drive.isConfigured === false}
                      onConnect={() => {
                        setDriveCallbackError(null);
                        setRedirectingToDrive(true);
                        void drive.beginConnect().then(
                          (res) => {
                            if (res) {
                              redirectToUrl(res.authorizationUrl);
                            } else {
                              setRedirectingToDrive(false);
                            }
                          },
                          () => {
                            setRedirectingToDrive(false);
                          },
                        );
                      }}
                      onContinueWithoutDrive={handleContinueWithoutDrive}
                      onSignOut={handleSignOut}
                      onOpenPrivacy={handleOpenPrivacyFromOnboarding}
                    />
                  </LazyBoundary>
                ) : (
                  <AppWorkspace
                    key={authUser?.id ?? "signed-out"}
                    user={authUser}
                    theme={currentTheme}
                    accountBusy={prefs.accountBusy}
                    onThemeChange={prefs.changeTheme}
                    offlineRetentionDays={currentOfflineRetentionDays}
                    offlineRetentionSaving={prefs.offlineRetentionSaving}
                    offlineRetentionError={prefs.offlineRetentionError}
                    onSaveOfflineRetentionDays={prefs.saveOfflineRetentionDays}
                    driveAutoUpload={currentDriveAutoUpload}
                    driveAutoUploadSaving={prefs.driveAutoUploadSaving}
                    driveAutoUploadError={prefs.driveAutoUploadError}
                    onDriveAutoUploadChange={prefs.saveDriveAutoUpload}
                    onSyncUserReadingPreferences={prefs.syncReadingPreferences}
                    onSignOut={handleSignOut}
                    activeTab={activeTab}
                    onSelectTab={handleSelectTab}
                    activeBook={effectiveActiveBook}
                    onOpenBook={handleOpenBook}
                    onCloseBook={handleCloseBook}
                    pendingBookId={pendingBookId}
                    missingBookId={missingBookId}
                    onResolvePendingBook={handleResolvePendingBook}
                    onDismissMissingBook={handleDismissMissingBook}
                    libraryApi={effectiveLibraryApi}
                    annotationsApi={effectiveAnnotationsApi}
                    vocabularyApi={effectiveVocabularyApi}
                    activityApi={effectiveActivityApi}
                    syncApi={syncApi}
                    sync={sync}
                    driveApi={driveApi}
                    drivePickerLoader={drivePickerLoader}
                    drive={drive}
                    driveLoading={
                      resolvedAutoLoadDrive && drive.status === null && drive.error === null
                    }
                    aiApi={aiApi}
                    discoverApi={discoverApi}
                    catalogApi={catalogApi}
                    reviewsApi={reviewsApi}
                    settingsApi={settingsApi}
                    onClearLocalData={handleClearLocalData}
                    onAccountDeleted={handleAccountDeleted}
                    {...(localAiCache !== undefined ? { localAiCache } : {})}
                    accountId={authUser?.id ?? null}
                    fileStore={effectiveFileStore}
                    autoLoadSync={resolvedAutoLoadSync}
                    autoLoadDrive={resolvedAutoLoadDrive}
                    autoLoadAi={resolvedAutoLoadAi}
                    autoLoadPhase7={resolvedAutoLoadPhase7}
                    autoLoadLibrary={resolvedAutoLoadLibrary}
                    autoLoadAnnotations={resolvedAutoLoadAnnotations}
                    autoLoadVocabulary={resolvedAutoLoadVocabulary}
                    autoLoadActivity={resolvedAutoLoadActivity}
                    trackReadingActivity={resolvedTrackReadingActivity}
                    onReadinessChange={handleWorkspaceReadinessChange}
                  />
                )}

                <LogoutWarningDialog
                  open={logoutWarningOpen}
                  pendingCount={sync.pendingCount}
                  onCancel={handleCancelLogout}
                  onConfirm={handleConfirmLogout}
                />
                <PwaBanners isSignedIn={authView === "ready" && authUser !== null} />
              </AppShell>
            </ErrorBoundary>
          </WorkspaceContextMenuRegistrarContext.Provider>
        </TooltipProvider>
      </ContextMenuProvider>
    </MotionConfig>
  );
}
