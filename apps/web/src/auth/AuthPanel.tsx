import type { ThemePreference, UserProfile } from "@lector/contracts";
import { FileText, RefreshCw, Shield } from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { getWebEnv } from "../env.js";
import { navigateToRouteState } from "../router.js";
import { AuthReadyView } from "./AuthReadyView.js";
import {
  AuthGoogleButton,
  type AuthGoogleButtonProps,
  AuthSignedOutView,
  type DesktopSignInConfig,
} from "./AuthSignedOutView.js";
import { type AuthApiClient, AuthApiError, createAuthApiClient } from "./api-client.js";
import {
  GIS_SCRIPT_SRC,
  GOOGLE_SIGN_IN_BUTTON_OPTIONS,
  type GoogleAccountsIdApi,
  type GoogleButtonOptions,
  type PromptMomentNotification,
  type WindowWithGoogle,
  loadGoogleIdentityScript,
  promptGoogleSignIn,
  shouldResetPromptBusy,
} from "./gis-client.js";

export {
  AuthGoogleButton,
  GIS_SCRIPT_SRC,
  GOOGLE_SIGN_IN_BUTTON_OPTIONS,
  loadGoogleIdentityScript,
  promptGoogleSignIn,
  shouldResetPromptBusy,
  type AuthGoogleButtonProps,
  type DesktopSignInConfig,
  type GoogleAccountsIdApi,
  type GoogleButtonOptions,
  type PromptMomentNotification,
};

export type AuthStatus = "loading" | "signed_out" | "authenticated";
export type AuthView = "loading" | "signed_out" | "ready";

export interface AuthViewState {
  readonly status: AuthStatus;
  readonly user: UserProfile | null;
}

export interface AuthPanelProps {
  readonly client?: AuthApiClient;
  readonly googleClientId?: string;
  readonly autoLoadSession?: boolean;
  readonly initialUser?: UserProfile | null;
  readonly onAuthStateChange?: (view: AuthView, user: UserProfile | null) => void;
  readonly onBeforeLogout?: () => Promise<boolean> | boolean;
  /** When true, omits the outer card chrome so AuthPanel sits inside an existing card container. */
  readonly embedded?: boolean;
  /** When true, hides the signed-out privacy/Drive footnote so a parent layout can place it outside the card. */
  readonly hideFootnote?: boolean;
  /** When true, renders nothing while authenticated so account actions can live in the workspace shell. */
  readonly hideWhenReady?: boolean;
  /** When provided (Electron desktop), replaces the web GIS script flow with system-browser OAuth PKCE. */
  readonly desktopSignIn?: DesktopSignInConfig;
}

export function deriveAuthView(state: AuthViewState): AuthView {
  if (state.status === "loading") {
    return "loading";
  }
  if (state.status === "signed_out" || state.user === null) {
    return "signed_out";
  }
  return "ready";
}

export function isGoogleSignInConfigured(googleClientId: string | undefined): boolean {
  return typeof googleClientId === "string" && googleClientId.trim().length > 0;
}

export function toSafeErrorMessage(error: unknown): string {
  if (error instanceof AuthApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Our security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "You were signed out. Please sign in again.";
      case "INVALID_ID_TOKEN":
        return "We couldn't verify your Google sign-in. Please try again.";
      case "ACCOUNT_UNAVAILABLE":
        return "This account isn't available right now. Please try again later.";
      case "CONFIG_UNAVAILABLE":
        return "Sign-in isn't set up yet. Please try again later.";
      case "VALIDATION_ERROR":
        return "Please check what you entered and try again.";
      default:
        return "Couldn't finish that right now. Please try again.";
    }
  }
  return "Something went wrong. Please try again.";
}

const standaloneCardClass =
  "lector-auth-card box-border w-full max-w-[392px] rounded-[16px] p-5 sm:rounded-[20px] sm:p-7";
const embeddedClass = "box-border flex w-full flex-col items-center";

export function AuthPanel({
  client,
  googleClientId,
  autoLoadSession = false,
  initialUser = null,
  onAuthStateChange,
  onBeforeLogout,
  embedded = false,
  hideFootnote = false,
  hideWhenReady = false,
  desktopSignIn,
}: AuthPanelProps) {
  const apiClient = useMemo(
    () => client ?? createAuthApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [client],
  );

  const [status, setStatus] = useState<AuthStatus>(() => {
    if (initialUser !== null) {
      return "authenticated";
    }
    return autoLoadSession ? "loading" : "signed_out";
  });
  const [user, setUser] = useState<UserProfile | null>(initialUser);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [gisButtonRendered, setGisButtonRendered] = useState(false);
  const [gisFallbackVisible, setGisFallbackVisible] = useState(false);

  const googleButtonRef = useRef<HTMLDivElement | null>(null);
  const initializedClientIdRef = useRef<string | null>(null);
  const handleCredentialRef = useRef<(credential?: string) => void>(() => {});
  const onAuthStateChangeRef = useRef(onAuthStateChange);
  const lastEmittedAuthRef = useRef<{ view: AuthView; user: UserProfile | null } | null>(null);
  const initialFetchRef = useRef<AuthApiClient | null>(null);
  const mountedRef = useRef(true);
  const { openContextMenu } = useContextMenu();

  onAuthStateChangeRef.current = onAuthStateChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshFromServer = useCallback(async () => {
    if (!mountedRef.current) {
      return;
    }
    setStatus("loading");
    setErrorMessage(null);
    try {
      const session = await apiClient.getSession();
      if (!mountedRef.current) {
        return;
      }
      if (session.authenticated) {
        setUser(session.user);
        setStatus("authenticated");
      } else {
        setUser(null);
        setStatus("signed_out");
      }
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setUser(null);
      setStatus("signed_out");
      setErrorMessage(toSafeErrorMessage(error));
    }
  }, [apiClient]);

  useEffect(() => {
    if (!autoLoadSession) {
      return;
    }
    if (initialFetchRef.current === apiClient) {
      return;
    }
    initialFetchRef.current = apiClient;
    void refreshFromServer();
  }, [apiClient, autoLoadSession, refreshFromServer]);

  const handleCredential = useCallback(
    (credential?: string) => {
      if (!credential) {
        setErrorMessage("Google sign-in was canceled. You can try again whenever you're ready.");
        setBusy(false);
        return;
      }
      setBusy(true);
      setErrorMessage(null);
      void (async () => {
        try {
          const session = await apiClient.signInWithGoogle({
            idToken: credential,
            platform: "web",
          });
          if (!mountedRef.current) {
            return;
          }
          setUser(session.user);
          setStatus("authenticated");
          setErrorMessage(null);
        } catch (error) {
          if (!mountedRef.current) {
            return;
          }
          setErrorMessage(toSafeErrorMessage(error));
        } finally {
          if (mountedRef.current) {
            setBusy(false);
          }
        }
      })();
    },
    [apiClient],
  );

  handleCredentialRef.current = handleCredential;

  const ensureGoogleInitialized = useCallback((idApi: GoogleAccountsIdApi, clientId: string) => {
    if (initializedClientIdRef.current === clientId) {
      return;
    }
    idApi.initialize({
      client_id: clientId,
      callback: (response) => {
        handleCredentialRef.current(response.credential);
      },
    });
    initializedClientIdRef.current = clientId;
  }, []);

  const view = deriveAuthView({ status, user });
  const configured = isGoogleSignInConfigured(googleClientId);
  const trimmedClientId = googleClientId?.trim() ?? "";

  useEffect(() => {
    if (desktopSignIn !== undefined || view !== "signed_out" || !configured || !trimmedClientId) {
      setGisButtonRendered(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        await loadGoogleIdentityScript();
        if (cancelled) {
          return;
        }
        const idApi = (window as WindowWithGoogle).google?.accounts?.id;
        if (!idApi) {
          setGisButtonRendered(false);
          setGisFallbackVisible(true);
          setErrorMessage(
            "Couldn't load Google Sign-In. Check your internet connection and try again.",
          );
          setBusy(false);
          return;
        }

        ensureGoogleInitialized(idApi, trimmedClientId);

        const container = googleButtonRef.current;
        if (typeof idApi.renderButton === "function" && container !== null) {
          container.replaceChildren();
          idApi.renderButton(container, GOOGLE_SIGN_IN_BUTTON_OPTIONS);
          setGisButtonRendered(true);
          setGisFallbackVisible(false);
          return;
        }

        setGisButtonRendered(false);
        setGisFallbackVisible(true);
      } catch {
        if (cancelled) {
          return;
        }
        setGisButtonRendered(false);
        setGisFallbackVisible(true);
        setErrorMessage(
          "Couldn't load Google Sign-In. Check your internet connection and try again.",
        );
        setBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [configured, desktopSignIn, ensureGoogleInitialized, trimmedClientId, view]);

  const handleGoogleSignIn = useCallback(async () => {
    setErrorMessage(null);
    if (!trimmedClientId) {
      setErrorMessage("Google Sign-In isn't available right now.");
      return;
    }

    setBusy(true);
    try {
      await loadGoogleIdentityScript();
      if (!mountedRef.current) {
        return;
      }
      const idApi = (window as WindowWithGoogle).google?.accounts?.id;
      if (!idApi) {
        throw new Error("Google Sign-In unavailable");
      }

      ensureGoogleInitialized(idApi, trimmedClientId);

      const container = googleButtonRef.current;
      if (typeof idApi.renderButton === "function" && container !== null) {
        container.replaceChildren();
        idApi.renderButton(container, GOOGLE_SIGN_IN_BUTTON_OPTIONS);
        setGisButtonRendered(true);
        setGisFallbackVisible(false);
        setBusy(false);
        setErrorMessage("Use the Google button above to continue signing in.");
        return;
      }

      promptGoogleSignIn(idApi, (message) => {
        if (!mountedRef.current) {
          return;
        }
        setErrorMessage(message);
        setBusy(false);
      });
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setErrorMessage("Couldn't start Google Sign-In. Please try again.");
      setBusy(false);
    }
  }, [ensureGoogleInitialized, trimmedClientId]);

  const handleThemeChange = useCallback(
    async (theme: ThemePreference) => {
      if (!user) {
        return;
      }
      setErrorMessage(null);
      setBusy(true);
      try {
        const updated = await apiClient.updateMe({
          preferences: {
            ...user.preferences,
            theme,
          },
        });
        if (!mountedRef.current) {
          return;
        }
        setUser(updated);
      } catch (error) {
        if (!mountedRef.current) {
          return;
        }
        setErrorMessage(toSafeErrorMessage(error));
      } finally {
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    },
    [apiClient, user],
  );

  const handleSignOut = useCallback(async () => {
    setErrorMessage(null);
    if (onBeforeLogout) {
      const allowed = await onBeforeLogout();
      if (!allowed) {
        return;
      }
    }
    setBusy(true);
    try {
      await apiClient.logout();
      if (!mountedRef.current) {
        return;
      }
      setUser(null);
      setStatus("signed_out");
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setErrorMessage(toSafeErrorMessage(error));
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [apiClient, onBeforeLogout]);

  useEffect(() => {
    const prev = lastEmittedAuthRef.current;
    if (prev && prev.view === view && prev.user === user) {
      return;
    }
    lastEmittedAuthRef.current = { view, user };
    onAuthStateChangeRef.current?.(view, user);
  }, [user, view]);

  const containerClass = embedded ? embeddedClass : standaloneCardClass;

  const handleAuthContextMenu = (event: React.MouseEvent) => {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const items: ContextMenuItemDef[] = [];
    if (errorMessage !== null) {
      items.push({
        kind: "action",
        id: "auth-retry",
        label: "Retry sign-in",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        disabled: busy,
        onSelect: () => {
          void handleGoogleSignIn();
        },
      });
    }
    items.push(
      {
        kind: "action",
        id: "auth-privacy",
        label: "Privacy Policy",
        icon: <Shield className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateToRouteState({ kind: "legal", route: "privacy" }),
      },
      {
        kind: "action",
        id: "auth-terms",
        label: "Terms of Service",
        icon: <FileText className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateToRouteState({ kind: "legal", route: "terms" }),
      },
      {
        kind: "action",
        id: "auth-reload",
        label: "Reload",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
            window.location.reload();
          }
        },
      },
    );
    openContextMenu(event, { items, label: "Sign in" });
  };

  if (view === "loading") {
    return (
      <section
        aria-label="Account session"
        aria-live="polite"
        className={`flex w-full max-w-[392px] flex-col items-center gap-3.5 text-center ${embedded ? "py-2" : "py-8"}`}
      >
        <p className="m-0 font-display text-[1.125rem] italic tracking-[0.005em] text-[var(--muted-foreground)]">
          Checking your account…
        </p>
        <div
          aria-hidden="true"
          className="relative h-[2px] w-20 overflow-hidden rounded-full bg-[var(--dot-inactive)]"
        >
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: "100%" }}
            transition={{
              duration: 1.35,
              repeat: Number.POSITIVE_INFINITY,
              ease: "easeInOut",
            }}
            className="absolute inset-0 rounded-full bg-[var(--ns-accent)]"
          />
        </div>
      </section>
    );
  }

  if (view === "signed_out") {
    return (
      <AuthSignedOutView
        containerClass={containerClass}
        configured={configured}
        busy={busy}
        gisButtonRendered={gisButtonRendered}
        gisFallbackVisible={gisFallbackVisible}
        hideFootnote={hideFootnote}
        errorMessage={errorMessage}
        googleButtonRef={googleButtonRef}
        desktopSignIn={desktopSignIn}
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onContextMenu={handleAuthContextMenu}
      />
    );
  }

  if (hideWhenReady) {
    return null;
  }

  return (
    <AuthReadyView
      user={user}
      busy={busy}
      errorMessage={errorMessage}
      onThemeChange={(theme) => void handleThemeChange(theme)}
      onSignOut={() => void handleSignOut()}
    />
  );
}
