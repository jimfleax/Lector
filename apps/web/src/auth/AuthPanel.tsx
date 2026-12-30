import type { ThemePreference, UserProfile } from "@lector/contracts";
import { FileText, Loader2, RefreshCw, Shield } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../AppLink.js";
import { type ContextMenuItemDef, useContextMenu } from "../components/ui/context-menu.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { getWebEnv } from "../env.js";
import { navigateToRouteState } from "../router.js";
import { type AuthApiClient, AuthApiError, createAuthApiClient } from "./api-client.js";

export const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";

export type AuthStatus = "loading" | "signed_out" | "authenticated";
export type AuthView = "loading" | "signed_out" | "ready";

export interface AuthViewState {
  readonly status: AuthStatus;
  readonly user: UserProfile | null;
}

export interface DesktopSignInConfig {
  readonly busy: boolean;
  readonly message?: string | null | undefined;
  readonly warning?: string | null | undefined;
  readonly onSignIn: () => void;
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

export interface PromptMomentNotification {
  isNotDisplayed(): boolean;
  isSkippedMoment(): boolean;
  isDismissedMoment(): boolean;
  getNotDisplayedReason?(): string;
  getSkippedReason?(): string;
  getDismissedReason?(): string;
}

export interface GoogleButtonOptions {
  readonly type: "standard" | "icon";
  readonly theme: "outline" | "filled_blue" | "filled_black";
  readonly size: "large" | "medium" | "small";
  readonly text: "signin_with" | "signup_with" | "continue_with" | "signin";
  readonly shape?: "rectangular" | "pill" | "circle" | "square";
}

export const GOOGLE_SIGN_IN_BUTTON_OPTIONS: GoogleButtonOptions = {
  type: "standard",
  theme: "outline",
  size: "large",
  text: "signin_with",
  shape: "pill",
};

export interface GoogleAccountsIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    nonce?: string;
  }): void;
  renderButton?(parent: HTMLElement, options: GoogleButtonOptions): void;
  prompt(momentListener?: (notification: PromptMomentNotification) => void): void;
}

export function shouldResetPromptBusy(notification: PromptMomentNotification): boolean {
  return (
    notification.isNotDisplayed() ||
    notification.isSkippedMoment() ||
    notification.isDismissedMoment()
  );
}

export function promptGoogleSignIn(
  idApi: GoogleAccountsIdApi,
  onUnavailable: (message: string) => void,
): void {
  idApi.prompt((notification) => {
    if (shouldResetPromptBusy(notification)) {
      onUnavailable(
        "Google Sign-In could not be displayed. Please try again or allow pop-ups and sign-in prompts in your browser.",
      );
    }
  });
}

interface WindowWithGoogle extends Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsIdApi;
    };
  };
}

let gisLoadPromise: Promise<void> | undefined;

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

export function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Google Sign-In is only available in the browser."));
  }
  const win = window as WindowWithGoogle;
  if (win.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gisLoadPromise !== undefined) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing !== null) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          gisLoadPromise = undefined;
          reject(new Error("Failed to load Google Sign-In script."));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => {
        gisLoadPromise = undefined;
        reject(new Error("Failed to load Google Sign-In script."));
      },
      { once: true },
    );
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

const SERIF_FONT = 'var(--font-display, "EB Garamond", Georgia, "Times New Roman", serif)';
const SANS_FONT =
  'var(--font-sans, "Geist Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';

const standaloneCardClass = "lector-auth-card box-border w-full max-w-[392px] rounded-[16px] p-5 sm:rounded-[20px] sm:p-7";
const embeddedClass = "box-border flex w-full flex-col items-center";

const noteStyle = {
  fontFamily: SANS_FONT,
  fontSize: "0.78125rem",
  color: "var(--footnote, rgba(24, 34, 53, 0.78))",
  lineHeight: 1.55,
  margin: "0.75rem 0 0",
};

const secondaryButtonStyle = {
  appearance: "none" as const,
  border: "1px solid rgba(24, 34, 53, 0.16)",
  borderRadius: 9999,
  backgroundColor: "#ffffff",
  color: "#182235",
  padding: "0.625rem 1.25rem",
  fontFamily: SANS_FONT,
  fontSize: "0.875rem",
  fontWeight: 500,
  cursor: "pointer",
  transition: "background-color 150ms ease, border-color 150ms ease",
};

const errorBoxStyle = {
  marginTop: "1rem",
  padding: "0.65rem 0.9rem",
  borderRadius: 16,
  border: "1px solid rgba(239, 68, 68, 0.25)",
  backgroundColor: "rgba(254, 242, 242, 0.92)",
  color: "#991b1b",
  fontFamily: SANS_FONT,
  fontSize: "0.8125rem",
  lineHeight: 1.45,
  textAlign: "left" as const,
};

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z"
      />
    </svg>
  );
}

export interface AuthGoogleButtonProps {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

export function AuthGoogleButton({ busy, disabled, onClick }: AuthGoogleButtonProps) {
  return (
    <button
      type="button"
      className="lector-auth-google-btn inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border px-4 py-2.5 text-[0.9rem] font-medium tracking-[0.005em] appearance-none box-border disabled:cursor-wait disabled:opacity-90"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-live={busy ? "polite" : undefined}
    >
      {busy ? (
        <>
          <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden="true" />
          <span>Signing in…</span>
        </>
      ) : (
        <>
          <GoogleMark />
          <span>Sign in with Google</span>
        </>
      )}
    </button>
  );
}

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
  const { openContextMenu } = useContextMenu();

  const refreshFromServer = useCallback(async () => {
    setStatus("loading");
    setErrorMessage(null);
    try {
      const session = await apiClient.getSession();
      if (session.authenticated) {
        setUser(session.user);
        setStatus("authenticated");
      } else {
        setUser(null);
        setStatus("signed_out");
      }
    } catch (error) {
      setUser(null);
      setStatus("signed_out");
      setErrorMessage(toSafeErrorMessage(error));
    }
  }, [apiClient]);

  useEffect(() => {
    if (!autoLoadSession) {
      return;
    }
    void refreshFromServer();
  }, [autoLoadSession, refreshFromServer]);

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
          setUser(session.user);
          setStatus("authenticated");
          setErrorMessage(null);
        } catch (error) {
          setErrorMessage(toSafeErrorMessage(error));
        } finally {
          setBusy(false);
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
      setErrorMessage("Google Sign-In isn't available in this preview yet.");
      return;
    }

    setBusy(true);
    try {
      await loadGoogleIdentityScript();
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
        return;
      }

      promptGoogleSignIn(idApi, (message) => {
        setErrorMessage(message);
        setBusy(false);
      });
    } catch {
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
        setUser(updated);
      } catch (error) {
        setErrorMessage(toSafeErrorMessage(error));
      } finally {
        setBusy(false);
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
      setUser(null);
      setStatus("signed_out");
    } catch (error) {
      setErrorMessage(toSafeErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }, [apiClient, onBeforeLogout]);

  useEffect(() => {
    onAuthStateChange?.(view, user);
  }, [onAuthStateChange, user, view]);

  const containerClass = embedded ? embeddedClass : standaloneCardClass;

  const handleAuthContextMenu = (event: React.MouseEvent) => {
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
    const innerContent = desktopSignIn ? (
      <>
        <AuthGoogleButton
          busy={desktopSignIn.busy}
          disabled={desktopSignIn.busy}
          onClick={desktopSignIn.onSignIn}
        />

        {desktopSignIn.warning && (
          <p className="mt-3 mb-0 text-center text-[0.75rem] leading-relaxed" style={noteStyle}>
            {desktopSignIn.warning}
          </p>
        )}

        {desktopSignIn.message && (
          <p
            role="alert"
            className="mt-3 mb-0 rounded-[12px] border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-2.5 text-center text-[0.8125rem] leading-snug text-[var(--destructive)]"
          >
            {desktopSignIn.message}
          </p>
        )}
      </>
    ) : (
      <>
        {configured && (
          <div
            ref={googleButtonRef}
            data-testid="google-signin-button-container"
            className={busy ? "hidden" : "flex w-full justify-center"}
            style={{ minHeight: !busy && gisButtonRendered && !gisFallbackVisible ? 44 : 0 }}
          />
        )}

        {(!configured || !gisButtonRendered || gisFallbackVisible || busy) && (
          <AuthGoogleButton
            busy={busy}
            disabled={busy || !configured}
            onClick={() => void handleGoogleSignIn()}
          />
        )}

        {!configured && (
          <p className="mt-3 mb-0 text-center text-[0.75rem] leading-relaxed" style={noteStyle}>
            Google Sign-In isn't available in this preview yet.
          </p>
        )}

        {!hideFootnote && (
          <p
            className="mx-auto mt-10 mb-0 max-w-[32ch] text-center text-[0.75rem] leading-relaxed"
            style={{
              fontFamily: SANS_FONT,
              color: "var(--footnote, #64748b)",
            }}
          >
            By signing in, you agree to our{" "}
            <AppLink
              to={{ kind: "legal", route: "terms" }}
              className="underline underline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#395fa2]"
              style={{ color: "var(--muted-foreground, #526074)" }}
            >
              Terms of Service
            </AppLink>{" "}
            and{" "}
            <AppLink
              to={{ kind: "legal", route: "privacy" }}
              className="underline underline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#395fa2]"
              style={{ color: "var(--muted-foreground, #526074)" }}
            >
              Privacy Policy
            </AppLink>
            .
          </p>
        )}

        <AnimatePresence>
          {errorMessage !== null && (
            <motion.div
              key="auth-signed-out-error"
              role="alert"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full box-border select-text"
              style={errorBoxStyle}
            >
              {errorMessage}
            </motion.div>
          )}
        </AnimatePresence>
      </>
    );

    return (
      <section
        aria-label="Sign in to Lector"
        onContextMenu={handleAuthContextMenu}
        className={`${containerClass} flex flex-col items-center text-center`}
      >
        <h2
          className="m-0 font-normal leading-[1.08] tracking-[-0.02em]"
          style={{
            fontFamily: SERIF_FONT,
            fontSize: "clamp(1.75rem, 3.6vw, 3.25rem)",
            color: "var(--foreground, #182235)",
          }}
        >
          Read without distraction
        </h2>
        <p
          className="mx-auto mt-2.5 mb-7 max-w-[36ch] text-[0.9rem] leading-relaxed sm:mt-3 sm:mb-11 sm:text-[0.9375rem]"
          style={{
            fontFamily: SANS_FONT,
            color: "var(--muted-foreground, #526074)",
          }}
        >
          Your library, notes, and progress in one quiet place.
        </p>

        <div className="box-border flex w-full max-w-[340px] flex-col items-center">
          {innerContent}
        </div>
      </section>
    );
  }

  if (hideWhenReady) {
    return null;
  }

  const displayName = user?.displayName ?? "Reader";
  const currentTheme: ThemePreference = user?.preferences.theme ?? "system";

  return (
    <section
      aria-label="Account settings"
      className="box-border w-full max-w-[520px] rounded-[16px] border p-4 sm:rounded-[20px] sm:p-6"
      style={{
        borderColor: "rgba(57, 95, 162, 0.16)",
        backgroundColor: "#ffffff",
        color: "var(--card-foreground, #182235)",
        fontFamily: SANS_FONT,
      }}
    >
      <h2 className="m-0 mb-1 text-[1.15rem] font-medium">Welcome, {displayName}</h2>
      <p className="m-0 mb-4 text-[0.875rem]" style={{ color: "var(--muted-foreground, #4b5a73)" }}>
        Your Lector account is ready.
      </p>

      <div className="mb-4">
        <label
          htmlFor="lector-theme-preference"
          className="mb-1.5 block text-[0.85rem] font-medium"
        >
          Appearance
        </label>
        <Select
          value={currentTheme}
          disabled={busy}
          onValueChange={(value) => void handleThemeChange(value as ThemePreference)}
        >
          <SelectTrigger id="lector-theme-preference" className="w-[10rem]">
            <SelectValue>
              {currentTheme === "light" ? "Light" : currentTheme === "dark" ? "Dark" : "System"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="system">System</SelectItem>
            <SelectItem value="light">Light</SelectItem>
            <SelectItem value="dark">Dark</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <p style={noteStyle}>
        Google Drive connection is optional and can be skipped — you can add it later.
      </p>

      <div className="mt-4">
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={busy}
          style={secondaryButtonStyle}
        >
          Sign out
        </button>
      </div>

      <AnimatePresence>
        {errorMessage !== null && (
          <motion.div
            key="auth-ready-error"
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="select-text"
            style={errorBoxStyle}
          >
            {errorMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
